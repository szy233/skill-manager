// Signals: what code alone can see is wrong with a skill's shape — units that say the same thing,
// references to files that are not there, units that have grown long, budgets under pressure.
// No model is involved; these are the evidence a tidy pass starts from.

import { isUnit } from './graph.js';
import { ratio } from './similarity.js';

const LIST_MARKER = /^\s*(?:[-*+]|\d+[.)])\s+/;
const PUNCTUATION = /[\s.,;:!?"'`()[\]{}<>，。；：！？、「」『』（）《》—–-]+/gu;
const RARE_TOKENS = 6;        // a unit is looked up under its rarest tokens
const BUCKET_LIMIT = 40;      // a token shared by more units than this says nothing about any pair
const COMPARED_IN_FULL = 5;   // candidates per unit that get the full comparison
const RATIO_LENGTH = 1200;    // characters of each unit's differing middle that are aligned
const MAX_WORK = 40_000_000;  // character pairs the full comparisons may cost in one pass; past it the result is partial

/**
 * How alike two normalized texts are, 0–1, and what the comparison cost. What they share at the
 * start and at the end is counted without comparing (near-copies differ in the middle), a pair
 * that cannot reach `floor` is given up before the costly part, and only the middles are aligned.
 */
function nearRatio(a, b, floor) {
  if (a === b) return { r: 1, cost: 0 };
  const total = a.length + b.length, short = Math.min(a.length, b.length);
  let head = 0;
  while (head < short && a.charCodeAt(head) === b.charCodeAt(head)) head++;
  let tail = 0;
  while (tail < short - head && a.charCodeAt(a.length - 1 - tail) === b.charCodeAt(b.length - 1 - tail)) tail++;
  // only so much of each middle is aligned; what is cut off counts as different
  const am = a.slice(head, Math.min(a.length - tail, head + RATIO_LENGTH)), bm = b.slice(head, Math.min(b.length - tail, head + RATIO_LENGTH));
  if (!am.length || !bm.length) return { r: (2 * (head + tail)) / total, cost: 0 };
  // an upper bound first: the middles cannot share more characters than they have in common, counted
  const counts = new Map();
  for (let i = 0; i < am.length; i++) counts.set(am[i], (counts.get(am[i]) || 0) + 1);
  let common = 0;
  for (let i = 0; i < bm.length; i++) { const c = counts.get(bm[i]); if (c) { counts.set(bm[i], c - 1); common++; } }
  if ((2 * (head + tail + common)) / total < floor) return { r: 0, cost: am.length + bm.length };
  const inner = ratio(am, bm) * (am.length + bm.length) / 2;      // characters matched in the middles
  return { r: (2 * (head + tail + inner)) / total, cost: am.length * bm.length };
}

/** The text as compared: no list marker, lower case, punctuation and spacing reduced to single spaces. */
const normalize = text => String(text).replace(LIST_MARKER, '').toLowerCase().replace(PUNCTUATION, ' ').trim();
/** Words, and pairs of neighbouring CJK characters (a single character says too little). */
function tokensOf(normal) {
  const out = [];
  for (const run of normal.match(/[一-鿿]+|[^\s一-鿿]+/gu) || []) {
    if (/[一-鿿]/.test(run)) { if (run.length === 1) out.push(run); for (let i = 0; i + 1 < run.length; i++) out.push(run.slice(i, i + 2)); }
    else out.push(run);
  }
  return out;
}

function similarGroups(units, similarAt, maxWork) {
  const df = new Map();
  for (const u of units) for (const t of u.set) df.set(t, (df.get(t) || 0) + 1);
  // candidates: units that share one of their rarest tokens
  const buckets = new Map();
  for (const u of units) {
    const rare = [...u.set].sort((a, b) => df.get(a) - df.get(b) || (a < b ? -1 : 1)).slice(0, RARE_TOKENS);
    for (const t of rare) { if (!buckets.has(t)) buckets.set(t, []); buckets.get(t).push(u); }
  }
  const near = new Map();           // unit index → Map<other index, share of tokens in common>
  const note = (a, b) => {
    if (near.has(a.i) && near.get(a.i).has(b.i)) return;
    let common = 0;
    for (const t of a.set) if (b.set.has(t)) common++;
    const share = common / Math.max(a.set.size, b.set.size);
    if (share < 0.5) return;
    for (const [x, y] of [[a, b], [b, a]]) { if (!near.has(x.i)) near.set(x.i, new Map()); near.get(x.i).set(y.i, share); }
  };
  for (const bucket of buckets.values()) {
    if (bucket.length < 2 || bucket.length > BUCKET_LIMIT) continue;
    for (let i = 0; i < bucket.length; i++) for (let j = i + 1; j < bucket.length; j++) note(bucket[i], bucket[j]);
  }
  // full comparison of the best few per unit; groups by union-find
  const parent = units.map((_, i) => i);
  const find = i => { while (parent[i] !== i) { parent[i] = parent[parent[i]]; i = parent[i]; } return i; };
  const weakest = new Map();        // group root → lowest ratio of the pairs that formed it
  // The best few neighbours of each unit get the full comparison — the likeliest pairs first, so
  // that if the allowance runs out it has been spent where duplicates are.
  const pairs = new Map();
  for (const [i, others] of near) {
    const best = [...others].sort((a, b) => b[1] - a[1] || a[0] - b[0]).slice(0, COMPARED_IN_FULL);
    for (const [j, share] of best) { const lo = Math.min(i, j), hi = Math.max(i, j); pairs.set(`${lo}:${hi}`, [lo, hi, share]); }
  }
  const ordered = [...pairs.values()].sort((a, b) => b[2] - a[2] || a[0] - b[0] || a[1] - b[1]);
  let work = 0, partial = false;
  for (const [i, j] of ordered) {
    if (find(i) === find(j)) continue;                    // already known to belong together
    if (work >= maxWork) { partial = true; break; }       // out of allowance: the rest goes unchecked
    const { r, cost } = nearRatio(units[i].normal, units[j].normal, similarAt);
    work += cost;
    if (r < similarAt) continue;
    const a = find(i), b = find(j), low = Math.min(r, weakest.get(a) ?? 1, weakest.get(b) ?? 1);
    parent[b] = a;
    weakest.set(a, low);
  }
  const members = new Map();
  units.forEach((u, i) => { const root = find(i); if (!members.has(root)) members.set(root, []); members.get(root).push(u); });
  const groups = [];
  for (const [root, list] of members) {
    if (list.length < 2) continue;
    groups.push({ units: list.map(u => u.id), ratio: Math.round((weakest.get(find(root)) ?? 1) * 100) / 100, crossSkill: new Set(list.map(u => u.skill)).size > 1 });
  }
  groups.sort((a, b) => Number(b.crossSkill) - Number(a.crossSkill) || b.ratio - a.ratio || b.units.length - a.units.length);
  return { groups, partial };
}

/**
 * What code can see: { similar, brokenRefs, long, budgets, partial }. `partial` is true when the skill is so
 * large that the allowance for full comparisons (`maxWork`) ran out: some pairs were not checked.
 *   similar     [{ units, ratio, crossSkill }]  groups of units that say nearly the same words; ratio is the
 *               weakest link in the group; cross-skill groups first
 *   brokenRefs  [{ unit, raw }]                 a unit names a file that no skill in the workspace has
 *   long        [{ id, words }]                 units over `longWords`
 *   budgets     [{ key, label, now, cap, state }]  groups at 95% of their cap or over it
 * Records and frontmatter are never compared; a unit under `minWords` words is too short to compare.
 */
export function findSignals(ws, { similarAt = 0.8, minWords = 6, longWords = 150, maxWork = MAX_WORK } = {}) {
  const units = [], long = [], texts = [];
  (function visit(n, skill) {
    const s = n.kind === 'skill' ? n.id : skill;
    if (isUnit(n) && n.layer !== 'record' && n.bkind !== 'frontmatter' && typeof n.text === 'string') {
      texts.push(n);
      if ((n.words || 0) > longWords) long.push({ id: n.id, words: n.words });
      const normal = normalize(n.text);
      const tokens = tokensOf(normal);
      const words = normal.match(/[一-鿿]|[^\s一-鿿]+/gu) || [];
      if (words.length >= minWords) units.push({ i: units.length, id: n.id, skill: s, normal, set: new Set(tokens) });
    }
    for (const c of n.children) visit(c, s);
  })(ws.tree, null);

  const brokenRefs = [];
  for (const name of (ws.refStats && ws.refStats.unresolved) || []) {
    for (const n of texts) if (n.text.includes(name)) brokenRefs.push({ unit: n.id, raw: name });
  }
  const budgets = ws.budgets.filter(b => b.cap > 0 && b.now / b.cap >= 0.95)
    .map(b => ({ key: b.key, label: b.label, now: b.now, cap: b.cap, state: b.now > b.cap ? 'over' : 'near' }));
  const { groups, partial } = similarGroups(units, similarAt, maxWork);
  return { similar: groups, brokenRefs, long, budgets, partial };
}
