// What the change list and the map show for one change set. Pure.
// Status, budgets, ripple and whether anything may land come from the kernel's validate(); nothing
// here trusts what the model said about its own ops.

import { validate } from '../core/validate.js';
import { resolveId } from '../core/workspace.js';
import { countWords } from '../core/words.js';
import { renameScan } from '../core/splice.js';
import { isUnit, walk } from '../core/graph.js';
import { crumbsOf, whereOf, wordsBelow } from './viewmodel.js';
import { T } from './text.js';
import { newFileUnits } from '../core/newfile.js';
import { bodyOf } from '../core/words.js';

const textOf = n => {
  if (n.text != null && n.text !== '') return n.text;
  const parts = []; walk(n, c => { if (c !== n && isUnit(c) && c.text) parts.push(c.text); });
  return parts.join('\n');
};
const sizeOf = n => (isUnit(n) ? n.words || 0 : wordsBelow(n));
const place = (ws, n) => [...crumbsOf(ws, n), ...(n.kind === 'section' ? [{ id: n.id, name: n.name }] : [])];
const named = (ws, n) => ({ id: n.id, name: n.name, where: whereOf(ws, n) });
const messageFor = issue => (T.review.issue[issue.code] || T.review.issue.other)(issue.detail);
/**
 * An id that carried a stamp existed when the op was written. If it no longer resolves, another
 * landing removed the unit: the op is stale, not invented.
 */
const goneSince = (ws, op) => ['target', 'into', 'parent'].filter(k => op.seen && typeof op.seen[k] === 'string' && typeof op[k] === 'string' && !resolveId(ws, op[k])).map(k => op[k]);
const isStale = (ws, op, found) => found.issues.some(x => x.code === 'stale_target') || (found.issues.some(x => x.code === 'unknown_id') && goneSince(ws, op).length > 0);

function cardFor(ws, op, found, decisions, cs) {
  const node = key => resolveId(ws, op[key]);
  const before = n => ({ id: n.id, title: n.name, text: textOf(n) });
  const card = {
    id: op.id, op: op.op, kindLabel: T.ops[op.op] || op.op, where: [], why: op.why || '',
    before: [], after: typeof op.new_text === 'string' && ['rewrite', 'merge', 'add'].includes(op.op) ? op.new_text : null,
    delta: null, status: found.status,
    message: !found.issues.length ? '' : isStale(ws, op, found) ? T.review.issue.stale_target() : messageFor(found.issues[0]),
    decision: found.status === 'ok' ? decisions[op.id] || null : null, units: found.units,
    notes: found.notes || [], whyNew: op.op === 'add' && typeof op.why_new === 'string' ? op.why_new : '',
    coverage: [], dropped: [],
  };
  // the merge's own account of where each point went: shown as the model wrote it, for the person to check
  const titleOf = id => { const n = resolveId(ws, id); return n ? n.name : String(id); };
  if (op.op === 'merge') {
    card.coverage = (Array.isArray(op.coverage) ? op.coverage : []).map(r => ({ fromTitle: titleOf(r.from), said: r.said, now: r.now }));
    card.dropped = (Array.isArray(op.dropped) ? op.dropped : []).map(r => ({ fromTitle: titleOf(r.from), said: r.said, why: r.why }));
  }
  const dead = found.status === 'void';
  const words = text => countWords(text, ws.config.count);
  const target = node('target'), into = node('into'), parent = node('parent');
  if (op.op === 'rewrite' && target) { card.where = place(ws, target); card.before = [before(target)]; if (!dead) card.delta = words(op.new_text) - sizeOf(target); }
  else if (op.op === 'merge' && target && into) { card.where = place(ws, into); card.before = [before(target), before(into)]; if (!dead) card.delta = words(op.new_text) - sizeOf(target) - sizeOf(into); }
  else if (op.op === 'add' && parent) { card.where = place(ws, parent); if (!dead) card.delta = words(op.new_text); }
  else if (op.op === 'retire' && target) { card.where = place(ws, target); card.before = [before(target)]; if (!dead) card.delta = -sizeOf(target); }
  else if (op.op === 'move' && target) { card.where = place(ws, target); card.before = [before(target)]; if (parent) card.to = place(ws, parent); if (!dead) card.delta = 0; }
  else if (op.op === 'add_file') {
    // A whole new file: shown unit by unit, each with the existing units it repeats.
    card.where = [{ id: null, name: String(op.path || '') }];
    const label = n => [whereOf(ws, n), n.name].filter(Boolean).join(' · ');
    if (!dead) {
      card.delta = words(bodyOf(String(op.new_text)));
      card.newFile = {
        path: op.path,
        units: newFileUnits(ws, op, cs).map(u => ({ key: u.key, name: u.name, text: u.text, words: u.words, fixed: u.fixed, kept: u.kept,
          near: u.near.map(x => { const n = ws.byId.get(x.id); return { id: x.id, where: n ? label(n) : x.id, ratio: Math.round(x.ratio * 100) }; }) })),
        routes: (op.routes || []).map(r => { const n = r.unit ? resolveId(ws, r.unit) : null; return { what: r.what, wayLabel: T.changes.way[r.way], unitId: n ? n.id : null, unitWhere: n ? label(n) : (r.unit || '') }; }),
      };
    }
  }
  else if (op.op === 'rename_term' && typeof op.from === 'string' && op.from && !/[\r\n]/.test(op.from)) {
    const hits = [...new Set(renameScan(ws, op.from).map(h => h.node))];
    card.rename = { from: op.from, to: typeof op.to === 'string' ? op.to : '', hits: hits.map(n => ({ id: n.id, where: whereOf(ws, n) })) };
  }
  return card;
}

/** Everything the 改动 zone shows for `cs`, given the person's decisions so far. */
export function review(ws, cs, decisions = {}) {
  const base = validate(ws, cs);                       // what each op is, whatever was decided
  const live = validate(ws, cs, { decisions });        // what the accepted ops add up to
  const blockers = live.reasons.map(reason => {
    if (reason === 'nothing_to_land') return T.review.nothingAccepted;
    if (reason.startsWith('over_budget:')) {
      const b = live.budgets.find(x => x.key === reason.slice('over_budget:'.length));
      return T.review.overBudget(b ? b.label : reason, b ? b.after - b.cap : 0);
    }
    if (reason.startsWith('ai_net_increase:')) {
      const key = reason.slice('ai_net_increase:'.length);                 // a group's key, or the path of a file no group counts
      const b = live.budgets.find(x => x.key === key);
      return T.review.aiGrows(b ? b.label : key);
    }
    if (reason.startsWith('unconfirmed_duplicates:')) return T.review.duplicates;
    if (reason.startsWith('no_skill:')) return T.review.noSkill;
    return T.review.cannotApply;
  });
  const seen = new Set();
  const ripple = live.ripple.map(r => ws.byId.get(r.unit)).filter(n => n && !seen.has(n.id) && seen.add(n.id)).map(n => named(ws, n));
  // groups a person's list pushes over the cap: the page can ask Claude for cuts that offset them
  const overs = cs.source === 'ai' ? [] : live.budgets.filter(b => b.blocked).map(b => ({ key: b.key, label: b.label, over: b.after - b.cap }));
  return {
    source: cs.source === 'ai' ? 'ai' : 'human', overs,
    understanding: cs.understanding,
    ops: cs.ops.map((op, i) => cardFor(ws, op, base.ops[i], decisions, cs)),
    budgets: live.budgets.map(b => {
      const ratio = b.cap > 0 ? b.after / b.cap : 0;
      return { label: b.label, before: b.before, after: b.after, cap: b.cap, delta: b.delta, blocked: b.blocked, state: ratio > 1 ? 'over' : ratio >= 0.95 ? 'near' : 'ok' };
    }),
    ripple,
    invalid: base.invalidIds.filter(id => !cs.ops.some(op => goneSince(ws, op).includes(id))),
    check: cs.check.map(id => resolveId(ws, id)).filter(Boolean).map(n => named(ws, n)),
    blocked: cs.blocked.map(b => { const n = resolveId(ws, b.target); return n ? { id: n.id, where: whereOf(ws, n) || n.name, why: b.why } : { id: null, where: b.target, why: b.why }; }),
    remaining: cs.remaining,
    memory: cs.for_memory.map(m => ({ text: m.text, why: m.why })),
    handoff: cs.handoff, confidence: cs.confidence,
    stale: cs.ops.filter((op, i) => isStale(ws, op, base.ops[i])).length,
    accepted: live.counted.length, canLand: live.canLand, blockers,
  };
}

/**
 * Which bubbles a change set touches: Map<nodeId, { kind, ops, rejected }>.
 * An add marks the unit or section it goes after; "check" marks what should be re-read (named by the
 * model, or found by code as pointing at changed text). Void ops mark nothing.
 */
export function impact(ws, cs, decisions = {}) {
  const base = validate(ws, cs);
  const marks = new Map();
  const mark = (node, kind, opId) => {
    if (!node || node.kind === 'root') return;
    const m = marks.get(node.id) || { kind, ops: [], rejected: true };
    if (!m.ops.includes(opId)) m.ops.push(opId);
    m.rejected = m.rejected && decisions[opId] === 'reject';
    marks.set(node.id, m);
  };
  cs.ops.forEach((op, i) => {
    if (base.ops[i].status === 'void') return;
    const node = key => resolveId(ws, op[key]);
    if (op.op === 'rewrite') mark(node('target'), 'rewrite', op.id);
    else if (op.op === 'merge') { mark(node('target'), 'merge', op.id); mark(node('into'), 'merge', op.id); }
    else if (op.op === 'add') mark(node('parent'), 'add', op.id);
    else if (op.op === 'retire') mark(node('target'), 'retire', op.id);
    else if (op.op === 'move') mark(node('target'), 'move', op.id);
    else if (op.op === 'rename_term') for (const n of new Set(renameScan(ws, op.from).map(h => h.node))) mark(n, 'rename', op.id);
  });
  const also = [...cs.check.map(id => resolveId(ws, id)), ...validate(ws, cs, { decisions }).ripple.map(r => ws.byId.get(r.unit))];
  for (const n of also) if (n && !marks.has(n.id)) marks.set(n.id, { kind: 'check', ops: [], rejected: false });
  return marks;
}
