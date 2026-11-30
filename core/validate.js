// Everything about a change set that code can decide, decided by code: whether its IDs exist, what
// it does to each budget, whether it touches text its owner has protected, what else refers to the
// text it changes, and whether its ops get in each other's way. A model's word is taken for none of it.

import { resolveId } from './workspace.js';
import { applyOps, renameScan } from './splice.js';
import { measureBudgets, walk } from './graph.js';
import { sha1Hex } from './sha1.js';
import { countWords } from './words.js';
import { OPS } from './changeset.js';
import { pathProblem, skillFileProblem, duplicatesOf, withNewSkills, skillOpFor } from './newfile.js';

const hasText = s => typeof s === 'string' && s.trim() !== '';
const WHOLE = new Set(['root', 'skill', 'file', 'script']);
const FENCE = /^\s*```/;
const HEADING = /^#{1,6}\s/;
const inside = n => { const out = []; walk(n, c => out.push(c)); return out; };

/** What a unit looked like when an op was written against it. */
/** A short fingerprint of a node as it is now: what an op's `seen` stamps hold. */
export const printOf = n => sha1Hex(n.kind + '\n' + (n.text != null ? n.text : n.name)).slice(0, 12);

/** 'unbalanced_fence', 'structure_in_text', or null: what is wrong with a piece of new text. */
function textProblem(text, allowHeadings) {
  let open = false, heading = false;
  for (const line of text.split('\n')) {
    if (FENCE.test(line)) open = !open;
    else if (!open && HEADING.test(line)) heading = true;
  }
  if (open) return 'unbalanced_fence';                 // it would swallow everything after it
  return heading && !allowHeadings ? 'structure_in_text' : null;
}

const EVIDENCE_TYPES = ['similar', 'same_meaning', 'superseded', 'broken_ref', 'long', 'over_budget'];
const REMOVAL_GROUNDS = ['similar', 'same_meaning', 'superseded', 'broken_ref'];   // what lets an AI list remove a unit
const squash = s => String(s).replace(/\s+/g, ' ').trim();

/**
 * What is wrong with a piece of evidence, or null: 'ai_no_evidence' when there is none to speak of,
 * 'ai_bad_evidence' when its type is unknown, a unit it names does not exist, or it does not name
 * every unit in `mustName` (the ids an op edits or removes).
 */
export function checkEvidence(ws, evidence, mustName = []) {
  if (!evidence || typeof evidence !== 'object' || !Array.isArray(evidence.units) || !evidence.units.length) return 'ai_no_evidence';
  if (!EVIDENCE_TYPES.includes(evidence.type)) return 'ai_bad_evidence';
  const named = evidence.units.map(id => resolveId(ws, id));
  if (named.some(n => !n)) return 'ai_bad_evidence';
  const ids = new Set(named.map(n => n.id));
  return mustName.every(id => ids.has(id)) ? null : 'ai_bad_evidence';
}

/**
 * A merge must say where every point of the two units went. Returns an issue code or null:
 * each row names one of the two units and quotes words that are in the new text; both units are
 * accounted for, in the table or among the points deliberately dropped.
 */
function coverageProblem(ws, op, target, into) {
  const table = Array.isArray(op.coverage) ? op.coverage : [], dropped = Array.isArray(op.dropped) ? op.dropped : [];
  if (!table.length) return 'missing_coverage';
  const text = squash(op.new_text);
  const seen = new Set();
  for (const r of [...table, ...dropped]) {
    const n = resolveId(ws, r.from);
    if (!n || (n.id !== target.id && n.id !== into.id)) return 'coverage_wrong_unit';
    seen.add(n.id);
  }
  for (const r of table) {
    if (!hasText(r.said) || !hasText(r.now)) return 'missing_coverage';
    if (!text.includes(squash(r.now))) return 'coverage_not_in_text';
  }
  if (dropped.some(r => !hasText(r.said) || !hasText(r.why))) return 'missing_coverage';
  return seen.has(target.id) && seen.has(into.id) ? null : 'missing_coverage';
}

/**
 * Record, on each op, a fingerprint of the units it names as they are now. A set stamped when it was
 * written is void later if those units have changed or if other text has moved into their place.
 */
export function stampChangeSet(ws, cs) {
  return {
    ...cs,
    ops: cs.ops.map(op => {
      const seen = {};
      for (const key of ['target', 'into', 'parent']) {
        const n = resolveId(ws, op[key]);
        if (n) seen[key] = printOf(n);
      }
      return { ...op, seen };
    }),
  };
}

/** IDs of protected nodes of `before` that are missing, no longer protected, or different in `after`. */
export function protectedDrift(before, after) {
  const out = [];
  walk(before.tree, n => {
    if (n.layer !== 'protected' || (n.text == null && n.kind !== 'section')) return;
    const m = after.byId.get(n.id);
    if (!m || m.layer !== 'protected' || m.text !== n.text || m.name !== n.name) out.push(n.id);
  });
  return out;
}

/**
 * Check one change set against a workspace.
 *   decisions  { [opId]: "accept" | "reject" } — when given, only accepted ops count
 *   ownerOk    ids of ops on guarded text that the owner has explicitly approved
 * Returns a Verdict: per-op status, issues and notes ("new_unit", "loosens"), budgets before and after,
 * invalid IDs, ripple, and whether the counted ops may land. A change set with source "ai" is held
 * to more: no add, no protected or guarded text, no change to the description, no loosening, evidence
 * on every op, removal only of what is duplicated, superseded or broken, and no group or file larger.
 */
export function validate(ws, cs, { decisions = null, ownerOk = [] } = {}) {
  const invalid = new Set();
  const lookup = id => {
    const n = resolveId(ws, id);
    if (!n && typeof id === 'string' && id) invalid.add(id);
    return n;
  };

  const claimed = new Set();        // node ids an earlier op edits or removes
  const cut = new Set();            // node ids an earlier op removes
  const positions = new Set();      // node ids an earlier op inserts after
  const changed = new Set();        // node ids whose text changes or goes: what ripple looks at

  const byAi = cs.source === 'ai';       // proposed on Claude's own initiative: it may only shrink or repair
  const ops = cs.ops.map(op => {
    const out = { id: op.id, status: 'ok', issues: [], units: [], notes: [] };
    const stop = (status, code, detail) => { out.status = status; out.issues.push({ code, detail }); return out; };
    const isRename = op.op === 'rename_term';

    // 1. shape
    if (!OPS.includes(op.op)) return stop('void', 'unknown_op', `unknown op "${op.op}"`);
    if (byAi && op.op === 'add') return stop('void', 'ai_add', 'only the owner adds new content');
    if (op.op === 'add_file') {
      // A whole new file: it touches no existing unit, so most of what follows does not apply.
      if (byAi) return stop('void', 'ai_add_file', 'only the owner starts a new file or a new skill');
      if (!hasText(op.new_text)) return stop('void', 'missing_text', 'no text for the new file');
      if (textProblem(op.new_text, true)) return stop('void', 'unbalanced_fence', 'the new file opens a code fence and never closes it');
      const where = pathProblem(ws, cs, op);
      if (where === 'bad_path') return stop('void', where, 'a new file goes at a relative path of at most eight parts, inside a folder, ending in .md, and not as a skill inside a skill');
      if (where === 'exists') return stop('void', where, `${op.path} is already there`);
      if (where === 'no_skill') return stop('void', where, `${op.path} is in no skill: its folder needs a SKILL.md in this set`);
      if (skillFileProblem(op)) return stop('void', 'bad_skill_file', 'a new SKILL.md starts with front matter whose name is its folder\'s name and that has a description');
      if (ws.config.records.includes(op.path.split('/').pop())) return stop('void', 'record_target', 'records are written directly, not through a change set');
      out.notes.push('new_file');
      if (ws.config.guarded.some(p => new RegExp(p).test(op.path)) && !ownerOk.includes(op.id)) {
        out.status = 'held';
        out.issues.push({ code: 'guarded', detail: 'changes here wait for the owner' });
      }
      return out;
    }
    if (['rewrite', 'merge', 'add'].includes(op.op)) {
      if (!hasText(op.new_text)) return stop('void', 'missing_text', 'no new text');
      const problem = textProblem(op.new_text, op.op === 'add');
      if (problem === 'unbalanced_fence') return stop('void', problem, 'the new text opens a code fence and never closes it');
      if (problem) return stop('void', problem, 'the new text holds a heading; a unit cannot be turned into sections');
    }
    if (op.op === 'add' && !hasText(op.why_new)) return stop('void', 'missing_reason', 'an add must say why no existing unit can take the point');
    if (isRename) {
      if (!(hasText(op.from) && hasText(op.to))) return stop('void', 'missing_text', 'a rename needs both terms');
      if (/[\r\n]/.test(op.from + op.to)) return stop('void', 'bad_term', 'a term cannot hold a line break');
    }

    // 2. the nodes it names
    const need = { rewrite: ['target'], retire: ['target'], merge: ['target', 'into'], add: ['parent'], move: ['target', 'parent'], rename_term: [] }[op.op];
    const named = {};
    for (const key of need) {
      named[key] = lookup(op[key]);
      if (!named[key]) return stop('void', 'unknown_id', `${key}: ${op[key] ?? '(none)'}`);
    }
    for (const key of need) {
      if (op.seen && typeof op.seen[key] === 'string' && op.seen[key] !== printOf(named[key])) {
        return stop('void', 'stale_target', `${op[key]} has changed since this op was written`);
      }
    }
    // A rename touches the node that owns each line it would change — the same scan the edit uses.
    const touched = isRename ? [...new Set(renameScan(ws, op.from).map(h => h.node))] : [named.target, named.into].filter(Boolean);
    out.units = touched.map(n => n.id);
    const parent = named.parent || null;
    const unsupported =
      (!isRename && touched.some(n => WHOLE.has(n.kind))) ||
      (parent && (parent.kind === 'root' || parent.kind === 'script' || parent.bkind === 'frontmatter')) ||
      (op.op === 'rewrite' && !named.target.span) || (op.op === 'merge' && !named.into.span) ||
      (['retire', 'merge', 'move'].includes(op.op) && named.target.bkind === 'frontmatter');
    if (unsupported) return stop('void', 'unsupported_target', 'this op cannot act on that node');

    // Everything the op edits, removes or inserts beside: a removed section counts with all it holds.
    const removed = ['retire', 'merge', 'move'].includes(op.op) ? inside(named.target) : [];
    const scope = [...new Set([...touched, ...removed, ...(parent ? [parent] : [])])];

    // 3. records are not edited through ops
    if (scope.some(n => n.layer === 'record')) return stop('void', 'record_target', 'records are written directly, not through a change set');

    // 4. collisions: with itself, then with earlier ops in the set (a rename runs first and never collides)
    const removedIds = removed.map(n => n.id);
    const edits = isRename ? [] : [...new Set([...touched.map(n => n.id), ...removedIds])];
    if ((parent && removedIds.includes(parent.id)) || (op.op === 'merge' && removedIds.includes(named.into.id))) {
      return stop('void', 'conflict', 'this op would place text inside what it removes');
    }
    if (edits.some(id => claimed.has(id)) || removedIds.some(id => positions.has(id)) || (parent && cut.has(parent.id))) {
      return stop('void', 'conflict', 'an earlier op in this set already changes or removes this text');
    }

    // 4b. a merge accounts for every point of both units
    if (op.op === 'merge') {
      const problem = coverageProblem(ws, op, named.target, named.into);
      if (problem) return stop('void', problem, 'the merge does not show where each original point went');
    }

    // 4c. what Claude may propose unasked
    if (byAi) {
      if (scope.some(n => n.layer === 'protected' || n.guarded)) return stop('void', 'ai_protected', 'protected and guarded text is changed only at the owner\'s request');
      if (scope.some(n => n.bkind === 'frontmatter')) return stop('void', 'ai_description', 'the description decides when the skill is used; it changes only at the owner\'s request');
      if (op.loosens === true) return stop('void', 'ai_loosens', 'a requirement is loosened only at the owner\'s request');
      const problem = checkEvidence(ws, op.evidence, isRename ? [] : touched.map(n => n.id));
      if (problem) return stop('void', problem, 'the op must name the units that are its evidence');
      const evidenceIds = op.evidence.units.map(id => resolveId(ws, id).id);
      // A rename's evidence names at least one unit it changes.
      if (isRename && !touched.some(n => evidenceIds.includes(n.id))) return stop('void', 'ai_bad_evidence', 'the evidence names no unit this rename changes');
      // Text is removed only as a duplicate or as superseded — and then something it duplicates
      // or that supersedes it stays — or because it points at something that does not exist.
      if (op.op === 'retire' || op.op === 'merge') {
        const gone = new Set(removedIds);
        const grounds = REMOVAL_GROUNDS.includes(op.evidence.type);
        const remains = op.evidence.type === 'broken_ref' || evidenceIds.some(id => !gone.has(id));
        if (!grounds || !remains) return stop('void', 'ai_bad_evidence', 'a unit is removed only as a duplicate of, or superseded by, a unit that stays');
      }
    }
    if (op.op === 'add') out.notes.push('new_unit');
    if (op.loosens === true) out.notes.push('loosens');

    // 5–6. what the owner has protected or guards
    if (scope.some(n => n.layer === 'protected')) {
      out.status = 'held';
      out.issues.push({ code: 'protected', detail: 'only the owner edits this text' });
    } else if (scope.some(n => n.guarded) && !ownerOk.includes(op.id)) {
      out.status = 'held';
      out.issues.push({ code: 'guarded', detail: 'changes here wait for the owner' });
    }

    // An op the person rejected stands aside: it does not block the ops it would have collided with.
    if (!(decisions && decisions[op.id] === 'reject')) {
      edits.forEach(id => { claimed.add(id); changed.add(id); });
      removedIds.forEach(id => cut.add(id));
      if (parent && !isRename) positions.add(parent.id);
    }
    return out;
  });

  // ids named outside ops
  const mentioned = new Set(changed);
  for (const id of cs.check) { const n = lookup(id); if (n) mentioned.add(n.id); }
  for (const b of cs.blocked) { const n = lookup(b.target); if (n) mentioned.add(n.id); }

  // budgets: apply the counted ops to a scratch copy and count again
  // A file in a new skill folder stands or falls with that folder's SKILL.md.
  cs.ops.forEach((o, i) => {
    if (o.op !== 'add_file' || ops[i].status === 'void') return;
    const skill = skillOpFor(ws, cs, o);
    if (skill && ops[cs.ops.indexOf(skill)].status === 'void') {
      ops[i].status = 'void';
      ops[i].issues = [{ code: 'no_skill', detail: `${skill.path} cannot be made, so ${o.path} would be in no skill` }];
    }
  });
  const counted = ops.filter(o => o.status === 'ok' && (decisions === null || decisions[o.id] === 'accept')).map(o => o.id);
  const reasons = [];
  for (const o of cs.ops) {
    const skill = o.op === 'add_file' && counted.includes(o.id) ? skillOpFor(ws, cs, o) : null;
    if (skill && !counted.includes(skill.id)) reasons.push(`no_skill:${o.id}`);
  }

  // A new file's units that repeat an existing unit wait for the person: drop them, keep them, or
  // have the reply turn them into references.
  const living = cs.ops.filter((o, i) => o.op === 'add_file' && ops[i].status !== 'void');
  if (living.length) {
    const dups = duplicatesOf(ws, cs, living);
    for (const o of living) {
      const kept = new Set(o.keep || []);
      const open = [...(dups.get(o.id) || new Map())].filter(([key]) => !kept.has(key));
      if (!open.length) continue;
      const v = ops[cs.ops.indexOf(o)];
      v.issues.push({ code: 'duplicates', detail: `${open.length} unit(s) of the new file repeat what is there: ${open.map(([, near]) => near[0].id).join(', ')}` });
      if (counted.includes(o.id)) reasons.push(`unconfirmed_duplicates:${o.id}`);
    }
  }

  let afterConfig = ws.config, after = ws.budgets, changedFiles = new Map();
  if (counted.length) {
    try {
      const { files } = applyOps(ws, cs.ops.filter(o => counted.includes(o.id)));
      changedFiles = files;
      const merged = new Map([...ws.files, ...files]);
      afterConfig = withNewSkills(ws.config, ws.files, merged);
      after = measureBudgets(merged, afterConfig);
    } catch (e) {
      reasons.push(`cannot_apply:${e.code || 'error'}`);
    }
  } else reasons.push('nothing_to_land');
  // A new skill brings its own group: it was 0 before.
  const budgets = after.map(a => {
    const b = ws.budgets.find(x => x.key === a.key) || { now: 0 };
    const delta = a.now - b.now;
    const over = a.now > a.cap;
    return { key: a.key, label: a.label, cap: a.cap, before: b.now, after: a.now, delta, over, blocked: over && delta > 0 };
  });
  for (const b of budgets) if (b.blocked) reasons.push(`over_budget:${b.key}`);
  if (byAi) {
    // A group grows only by text moved into it (a promote), and the workspace as a whole never grows.
    const groupOf = new Map(afterConfig.budgets.map(g => [g.key, new RegExp(g.match)]));
    // the words moved into a group from outside it: the most it may grow by
    const wordsOf = n => (typeof n.text === 'string' ? countWords(n.text) : (n.children || []).reduce((sum, c) => sum + wordsOf(c), 0));
    const movedInto = key => cs.ops.filter(o => o.op === 'move' && counted.includes(o.id)).reduce((sum, o) => {
      const from = resolveId(ws, o.target), to = resolveId(ws, o.parent);
      return from && to && groupOf.get(key).test(to.file || '') && !groupOf.get(key).test(from.file || '') ? sum + wordsOf(from) : sum;
    }, 0);
    for (const b of budgets) if (b.delta > 0 && b.delta > movedInto(b.key)) reasons.push(`ai_net_increase:${b.key}`);
    if (budgets.reduce((sum, b) => sum + b.delta, 0) > 0) reasons.push('ai_net_increase:workspace');
    // A file that no group counts may not grow either: the reason names its path.
    const groups = afterConfig.budgets.map(g => new RegExp(g.match));
    for (const [path, text] of changedFiles) {
      if (typeof text !== 'string' || groups.some(re => re.test(path))) continue;
      const before = ws.files.get(path);
      if (countWords(text, ws.config.count) > countWords(typeof before === 'string' ? before : '', ws.config.count)) reasons.push(`ai_net_increase:${path}`);
    }
  }

  // ripple: units that point at changed text and that the change set never mentions
  const ripple = [];
  const holdsChanged = id => { const n = ws.byId.get(id); return n && n.kind === 'section' && inside(n).some(x => x.id !== id && changed.has(x.id)); };
  walk(ws.tree, n => {
    if (!n.refs || n.layer === 'record' || mentioned.has(n.id)) return;
    for (const r of n.refs) {
      if (r.to !== null && (changed.has(r.to) || holdsChanged(r.to))) ripple.push({ unit: n.id, to: r.to, type: r.type });
    }
  });

  return { ops, budgets, invalidIds: [...invalid].sort(), ripple, counted, canLand: reasons.length === 0, reasons };
}
