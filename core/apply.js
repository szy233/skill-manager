// Land a change set, and take a landing back. Landing is the only way skill text changes.

import { validate } from './validate.js';
import { applyOps } from './splice.js';
import { openWorkspace } from './workspace.js';

export class LandError extends Error {
  constructor(code, message, verdict = null) { super(message); this.name = 'LandError'; this.code = code; this.verdict = verdict; }
}
export class UndoError extends Error {
  constructor(code, message, paths = []) { super(message); this.name = 'UndoError'; this.code = code; this.paths = paths; }
}

const todayIso = () => new Date().toISOString().slice(0, 10);

/**
 * Apply the accepted ops of one change set and return the new workspace.
 *   decisions      { [opId]: "accept" | "reject" } — an op with no "accept" is not applied
 *   ownerOk        ids of ops on guarded text the owner has approved
 *   allowGoverned  true only in the owner's own flow; a workspace whose config says landing: "export"
 *                  is otherwise never written
 * Throws LandError: unknown_changeset, export_only, cannot_land (with the verdict).
 */
export function applyChangeSet(ws, csId, { decisions, ownerOk = [], allowGoverned = false, today = todayIso(), entryId } = {}) {
  const cs = ws.changeSets.find(c => c.id === csId);
  if (!cs) throw new LandError('unknown_changeset', `no change set ${csId} in this workspace`);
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
  const entry = {
    id: entryId ?? `h${ws.history.length + 1}`, changeSet: cs.id, date: today, source: cs.source,
    applied: ops.map(o => o.id),
    before: Object.fromEntries([...changed.keys()].map(p => [p, ws.files.get(p)])),
    after: Object.fromEntries(changed),
    registryBefore: structuredClone(ws.registry),
    undone: null,
  };
  return openWorkspace({
    files: new Map([...ws.files, ...changed]), config: ws.config, registry, today, pins,
    changeSets: ws.changeSets.map(c => (c.id === csId ? { ...c, status: 'landed' } : c)),
    history: [...ws.history, entry],
    trash: [...ws.trash, ...removed.map(r => ({ sid: r.sid, path: r.path, text: r.text, date: today, by: cs.id }))],
  });
}

/**
 * Take one landing back: its files return to exactly what they were, and so does the registry.
 * Throws UndoError: unknown_entry, already_undone, changed_since (a later landing changed the same file;
 * undo that one first).
 */
export function undo(ws, entryId, { today = todayIso() } = {}) {
  const entry = ws.history.find(h => h.id === entryId);
  if (!entry) throw new UndoError('unknown_entry', `no history entry ${entryId}`);
  if (entry.undone) throw new UndoError('already_undone', `${entryId} was undone on ${entry.undone}`);
  const drifted = Object.keys(entry.after).filter(p => ws.files.get(p) !== entry.after[p]);
  if (drifted.length) throw new UndoError('changed_since', `changed since ${entryId} landed: ${drifted.join(', ')}`, drifted);

  return openWorkspace({
    files: new Map([...ws.files, ...Object.entries(entry.before)]), config: ws.config,
    registry: entry.registryBefore, today,
    changeSets: ws.changeSets.map(c => (c.id === entry.changeSet ? { ...c, status: 'draft' } : c)),
    history: ws.history.map(h => (h.id === entryId ? { ...h, undone: today } : h)),
    trash: ws.trash.filter(t => !(t.by === entry.changeSet && t.date === entry.date)),
  });
}
