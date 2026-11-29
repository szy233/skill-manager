// Land a change set, and take a landing back. Landing is the only way skill text changes.

import { validate, protectedDrift } from './validate.js';
import { applyOps } from './splice.js';
import { openWorkspace } from './workspace.js';
import { withNewSkills } from './newfile.js';

export class LandError extends Error {
  constructor(code, message, verdict = null) { super(message); this.name = 'LandError'; this.code = code; this.verdict = verdict; }
}
export class UndoError extends Error {
  constructor(code, message, paths = []) { super(message); this.name = 'UndoError'; this.code = code; this.paths = paths; }
}

const todayIso = () => new Date().toISOString().slice(0, 10);
const sameEntry = (a, b) => JSON.stringify({ ...a, seen: null }) === JSON.stringify({ ...b, seen: null });

/** The registry entries a landing changed, as they were before it: { [sid]: entry | null (did not exist) }. */
function registryPatch(before, after) {
  const patch = {};
  for (const sid of new Set([...Object.keys(before.nodes), ...Object.keys(after.nodes)])) {
    const b = before.nodes[sid], a = after.nodes[sid];
    if (!b) patch[sid] = null;
    else if (!a || !sameEntry(a, b)) patch[sid] = structuredClone(b);
  }
  return patch;
}

/**
 * Apply the accepted ops of one draft change set and return the new workspace.
 *   decisions      { [opId]: "accept" | "reject" } — an op with no "accept" is not applied
 *   ownerOk        ids of ops on guarded text the owner has approved
 *   allowGoverned  true only in the owner's own flow; a workspace whose config says landing: "export"
 *                  is otherwise never written
 * Throws LandError: unknown_changeset, not_draft, export_only, cannot_land (with the verdict), and —
 * should the checks above ever be wrong — protected_changed or guarded_changed, with nothing landed.
 */
export function applyChangeSet(ws, csId, { decisions, ownerOk = [], allowGoverned = false, today = todayIso(), entryId } = {}) {
  const cs = ws.changeSets.find(c => c.id === csId);
  if (!cs) throw new LandError('unknown_changeset', `no change set ${csId} in this workspace`);
  if (cs.status !== 'draft') throw new LandError('not_draft', `change set ${csId} is ${cs.status}; only a draft can land`);
  if (ws.config.landing === 'export' && !allowGoverned) {
    throw new LandError('export_only', 'this workspace is governed: export the change set and land it in its owner\'s flow');
  }
  const verdict = validate(ws, cs, { decisions: decisions ?? {}, ownerOk });
  if (!verdict.canLand) throw new LandError('cannot_land', `cannot land: ${verdict.reasons.join(', ')}`, verdict);

  const ops = cs.ops.filter(o => verdict.counted.includes(o.id));
  const { files: changed, pins, removed } = applyOps(ws, ops);

  const registry = structuredClone(ws.registry);
  for (const r of removed) {
    for (const sid of [r.sid, ...r.also]) {
      const e = registry.nodes[sid];
      if (!e) continue;                              // a block has no entry of its own
      Object.assign(e, { status: 'retired', retired: today, by: cs.id });
      delete e.orphaned;
    }
  }
  const id = entryId ?? `h${ws.history.length + 1}`;
  const merged = new Map([...ws.files, ...changed]);
  const config = withNewSkills(ws.config, ws.files, merged);     // a new skill gets its own budget
  const next = openWorkspace({
    files: merged, config, registry, today, pins,
    changeSets: ws.changeSets.map(c => (c.id === csId ? { ...c, status: 'landed' } : c)),
    trash: [...ws.trash, ...removed.map(r => ({ sid: r.sid, path: r.path, text: r.text, date: today, by: cs.id, entry: id, after: r.after, parent: r.parent, adjacent: r.adjacent }))],
  });

  // A second, independent look at the result. Neither should ever fire; if one does, nothing lands.
  const drift = protectedDrift(ws, next);
  if (drift.length) throw new LandError('protected_changed', `protected text would change: ${drift.join(', ')}`, verdict);
  const guarded = ws.config.guarded.map(p => new RegExp(p));
  const leaked = ownerOk.length ? [] : [...changed.keys()].filter(p => guarded.some(r => r.test(p)));
  if (leaked.length) throw new LandError('guarded_changed', `guarded files would change without the owner's ok: ${leaked.join(', ')}`, verdict);

  const entry = {
    id, changeSet: cs.id, date: today, source: cs.source, applied: ops.map(o => o.id),
    before: Object.fromEntries([...changed.keys()].map(p => [p, ws.files.has(p) ? ws.files.get(p) : null])),   // null: the landing made it
    after: Object.fromEntries(changed),
    registryPatch: registryPatch(ws.registry, next.registry),
    ...(config !== ws.config ? { configBefore: structuredClone(ws.config) } : {}),
    undone: null,
  };
  return { ...next, history: [...ws.history, entry] };
}

/**
 * Take the newest landing back: its files return to exactly what they were, and so does the registry.
 * Throws UndoError: unknown_entry, already_undone, later_entry (a newer landing is still in place;
 * undo that one first), changed_since (a file was edited outside the tool after this landing).
 */
export function undo(ws, entryId, { today = todayIso() } = {}) {
  const at = ws.history.findIndex(h => h.id === entryId);
  if (at < 0) throw new UndoError('unknown_entry', `no history entry ${entryId}`);
  const entry = ws.history[at];
  if (entry.undone) throw new UndoError('already_undone', `${entryId} was undone on ${entry.undone}`);
  const later = ws.history.slice(at + 1).filter(h => !h.undone).map(h => h.id);
  if (later.length) throw new UndoError('later_entry', `undo ${later.reverse().join(', ')} first: they landed after ${entryId}`);
  const drifted = Object.keys(entry.after).filter(p => ws.files.get(p) !== entry.after[p]);
  if (drifted.length) throw new UndoError('changed_since', `changed since ${entryId} landed: ${drifted.join(', ')}`, drifted);

  const registry = structuredClone(ws.registry);
  for (const [sid, before] of Object.entries(entry.registryPatch)) {
    if (before === null) delete registry.nodes[sid];
    else registry.nodes[sid] = structuredClone(before);
  }
  const files = new Map(ws.files);
  for (const [path, text] of Object.entries(entry.before)) { if (text === null) files.delete(path); else files.set(path, text); }
  return openWorkspace({
    files, config: entry.configBefore || ws.config, registry, today,
    changeSets: ws.changeSets.map(c => (c.id === entry.changeSet ? { ...c, status: 'draft' } : c)),
    history: ws.history.map(h => (h.id === entryId ? { ...h, undone: today } : h)),
    trash: ws.trash.filter(t => t.entry !== entryId),
  });
}
