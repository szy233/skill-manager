// Everything about a change set that code can decide, decided by code: whether its IDs exist, what
// it does to each budget, whether it touches text its owner has protected, what else refers to the
// text it changes, and whether its ops get in each other's way. A model's word is taken for none of it.

import { resolveId } from './workspace.js';
import { applyOps, termPattern } from './splice.js';
import { measureBudgets, walk, isUnit } from './graph.js';
import { OPS } from './changeset.js';

const hasText = s => typeof s === 'string' && s.trim() !== '';
const WHOLE = new Set(['root', 'skill', 'file', 'script']);

/**
 * Check one change set against a workspace.
 *   decisions  { [opId]: "accept" | "reject" } — when given, only accepted ops count
 *   ownerOk    ids of ops on guarded text that the owner has explicitly approved
 * Returns a Verdict: per-op status and issues, budgets before and after, invalid IDs, ripple, and
 * whether the counted ops may land.
 */
export function validate(ws, cs, { decisions = null, ownerOk = [] } = {}) {
  const invalid = new Set();
  const lookup = id => {
    const n = resolveId(ws, id);
    if (!n && typeof id === 'string' && id) invalid.add(id);
    return n;
  };
  const inside = n => { const ids = []; walk(n, c => ids.push(c.id)); return ids; };

  const claimed = new Set();        // node ids an earlier op edits or removes
  const cut = new Set();            // node ids an earlier op removes
  const positions = new Set();      // node ids an earlier op inserts after
  const rippleSources = new Set();

  const ops = cs.ops.map(op => {
    const out = { id: op.id, status: 'ok', issues: [], units: [] };
    const stop = (status, code, detail) => { out.status = status; out.issues.push({ code, detail }); return out; };

    // 1. shape
    if (!OPS.includes(op.op)) return stop('void', 'unknown_op', `unknown op "${op.op}"`);
    if (['rewrite', 'merge', 'add'].includes(op.op) && !hasText(op.new_text)) return stop('void', 'missing_text', 'no new text');
    if (op.op === 'rename_term' && !(hasText(op.from) && hasText(op.to))) return stop('void', 'missing_text', 'a rename needs both terms');

    // 2. the nodes it names
    const need = { rewrite: ['target'], retire: ['target'], merge: ['target', 'into'], add: ['parent'], move: ['target', 'parent'], rename_term: [] }[op.op];
    const named = {};
    for (const key of need) {
      named[key] = lookup(op[key]);
      if (!named[key]) return stop('void', 'unknown_id', `${key}: ${op[key] ?? '(none)'}`);
    }
    const touched = [];
    if (op.op === 'rename_term') {
      const re = termPattern(op.from);
      const has = s => { re.lastIndex = 0; return typeof s === 'string' && re.test(s); };
      walk(ws.tree, n => {
        if (n.layer === 'record' || n.kind === 'root' || n.kind === 'script') return;
        if ((isUnit(n) && has(n.text)) || (n.kind === 'section' && has(n.name))) touched.push(n);
      });
    } else {
      if (named.target) touched.push(named.target);
      if (named.into) touched.push(named.into);
    }
    out.units = touched.map(n => n.id);
    const parent = named.parent || null;
    const unsupported =
      touched.some(n => WHOLE.has(n.kind)) ||
      (parent && (parent.kind === 'root' || parent.kind === 'script' || parent.bkind === 'frontmatter')) ||
      (op.op === 'rewrite' && !named.target.span) || (op.op === 'merge' && !named.into.span) ||
      (['retire', 'merge', 'move'].includes(op.op) && named.target.bkind === 'frontmatter');
    if (unsupported) return stop('void', 'unsupported_target', 'this op cannot act on that node');

    // 3. records are not edited through ops
    const scope = parent ? [...touched, parent] : touched;
    if (scope.some(n => n.layer === 'record')) return stop('void', 'record_target', 'records are written directly, not through a change set');

    // 4. collisions with earlier ops in the same set (a rename runs first and never collides)
    const isRename = op.op === 'rename_term';
    const removes = ['retire', 'merge', 'move'].includes(op.op) ? inside(named.target) : [];
    const edits = isRename ? [] : [...touched.map(n => n.id), ...removes];
    if (edits.some(id => claimed.has(id)) || removes.some(id => positions.has(id)) || (parent && cut.has(parent.id))) {
      return stop('void', 'conflict', 'an earlier op in this set already changes or removes this text');
    }

    // 5–6. what the owner has protected or guards
    if (scope.some(n => n.layer === 'protected')) {
      out.status = 'held';
      out.issues.push({ code: 'protected', detail: 'only the owner edits this text' });
    } else if (scope.some(n => n.guarded) && !ownerOk.includes(op.id)) {
      out.status = 'held';
      out.issues.push({ code: 'guarded', detail: 'changes here wait for the owner' });
    }

    edits.forEach(id => { claimed.add(id); rippleSources.add(id); });
    removes.forEach(id => cut.add(id));
    if (parent && !isRename) positions.add(parent.id);
    return out;
  });

  // ids named outside ops
  const mentioned = new Set(rippleSources);
  for (const id of cs.check) { const n = lookup(id); if (n) mentioned.add(n.id); }
  for (const b of cs.blocked) { const n = lookup(b.target); if (n) mentioned.add(n.id); }

  // budgets: apply the counted ops to a scratch copy and count again
  const counted = ops.filter(o => o.status === 'ok' && (decisions === null || decisions[o.id] === 'accept')).map(o => o.id);
  const reasons = [];
  let after = ws.budgets;
  if (counted.length) {
    try {
      const { files } = applyOps(ws, cs.ops.filter(o => counted.includes(o.id)));
      after = measureBudgets(new Map([...ws.files, ...files]), ws.config);
    } catch (e) {
      reasons.push(`cannot_apply:${e.code || 'error'}`);
    }
  } else reasons.push('nothing_to_land');
  const budgets = ws.budgets.map((b, i) => {
    const delta = after[i].now - b.now;
    const over = after[i].now > b.cap;
    return { key: b.key, label: b.label, cap: b.cap, before: b.now, after: after[i].now, delta, over, blocked: over && delta > 0 };
  });
  for (const b of budgets) if (b.blocked) reasons.push(`over_budget:${b.key}`);

  // ripple: units that point at changed text and that the change set never mentions
  const ripple = [];
  const holdsChanged = id => { const n = ws.byId.get(id); return n && n.kind === 'section' && inside(n).some(x => x !== id && rippleSources.has(x)); };
  walk(ws.tree, n => {
    if (!n.refs || n.layer === 'record' || mentioned.has(n.id)) return;
    for (const r of n.refs) {
      if (r.to !== null && (rippleSources.has(r.to) || holdsChanged(r.to))) ripple.push({ unit: n.id, to: r.to, type: r.type });
    }
  });

  return { ops, budgets, invalidIds: [...invalid].sort(), ripple, counted, canLand: reasons.length === 0, reasons };
}
