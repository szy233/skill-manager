// What the views show, computed from a workspace. No DOM here: every function returns plain data,
// and every name or text in it is the skill's own string, to be set with textContent by the views.

import { isUnit, walk } from '../core/graph.js';
import { T } from './text.js';

export const REF_GROUPS = ['read', 'number', 'constraint', 'handoff', 'artifact', 'mention']
  .map(type => ({ type, out: T.refs[type].out, in: T.refs[type].in }));

const parents = new WeakMap();           // workspace → Map<node id, parent node>
function parentOf(ws) {
  if (!parents.has(ws)) {
    const map = new Map();
    walk(ws.tree, (n, parent) => { if (parent) map.set(n.id, parent); });
    parents.set(ws, map);
  }
  return parents.get(ws);
}
function ancestors(ws, node) {
  const up = parentOf(ws), out = [];
  for (let p = up.get(node.id); p && p.kind !== 'root'; p = up.get(p.id)) out.unshift(p);
  return out;
}
const kindLabel = n => T.kind[n.kind === 'block' ? n.bkind : n.kind] || n.kind;
const wordsBelow = n => { let w = 0; walk(n, c => { if (isUnit(c)) w += c.words || 0; }); return w; };

/** The nodes above `node`, outermost first, as { id, name }. */
export const crumbsOf = (ws, node) => ancestors(ws, node).map(a => ({ id: a.id, name: a.name }));
export { wordsBelow };

/** "<skill> · <nearest section>", or the file's name when no section holds the node. */
export function whereOf(ws, node) {
  const chain = ancestors(ws, node);
  if (!chain.length) return '';
  const skill = chain[0].name;
  const section = [...chain].reverse().find(a => a.kind === 'section');
  const file = chain.find(a => a.kind === 'file' || a.kind === 'script');
  const place = section ? section.name : file ? file.name : '';
  return place ? `${skill} · ${place}` : skill;
}

/** Everything the drawer shows for one node, or null when the id names nothing. */
export function card(ws, id) {
  const n = ws.byId.get(id);
  if (!n || n.kind === 'root') return null;
  const group = (list, direction) => REF_GROUPS
    .map(g => ({ type: g.type, label: g[direction], items: list.filter(x => x.type === g.type).map(x => x.item) }))
    .filter(g => g.items.length);
  const out = (n.refs || []).map(r => {
    const target = r.to === null ? null : ws.byId.get(r.to);
    return { type: r.type, item: target ? { id: target.id, name: target.name, where: whereOf(ws, target) } : { id: null, name: r.raw, where: '' } };
  });
  const incoming = (n.refsIn || []).map(sourceId => {
    const source = ws.byId.get(sourceId);
    const ref = source && (source.refs || []).find(r => r.to === n.id);
    return ref ? { type: ref.type, item: { id: source.id, name: source.name, where: whereOf(ws, source) } } : null;
  }).filter(Boolean);
  return {
    id: n.id, title: n.name, kind: n.kind, kindLabel: kindLabel(n), layer: n.layer, layerLabel: T.layer[n.layer] || n.layer,
    guarded: n.guarded === true, crumbs: ancestors(ws, n).map(a => ({ id: a.id, name: a.name })),
    text: n.text != null && n.text !== '' ? n.text : null, words: isUnit(n) ? n.words : wordsBelow(n),
    out: group(out, 'out'), in: group(incoming, 'in'),
    children: n.children.map(c => ({ id: c.id, name: c.name, kind: c.kind, words: isUnit(c) ? c.words : wordsBelow(c) })),
  };
}

/** Each reference file → the top-level SKILL.md section that first points into it, or its skill. */
export function placeFiles(ws) {
  const placed = new Map();
  for (const skill of ws.tree.children) {
    const fileOf = new Map();                       // any node id inside a file → that file's id
    const files = skill.children.filter(c => c.kind === 'file' || c.kind === 'script');
    for (const f of files) walk(f, c => fileOf.set(c.id, f.id));
    const owner = new Map();
    for (const section of skill.children.filter(c => c.kind === 'section')) {
      walk(section, c => {
        for (const r of c.refs || []) {
          const file = r.to && fileOf.get(r.to);
          if (file && !owner.has(file)) owner.set(file, section.id);
        }
      });
    }
    for (const f of files) placed.set(f.id, owner.get(f.id) || skill.id);
  }
  return placed;
}

/** One skill as the map draws it: reference files moved under their owners, records last. */
export function outline(ws, skillId) {
  const skill = ws.tree.children.find(s => s.id === skillId);
  if (!skill) return null;
  const placed = placeFiles(ws);
  const moved = new Map();                           // owner id → file nodes
  for (const f of skill.children) {
    if (f.kind !== 'file' && f.kind !== 'script') continue;
    const o = placed.get(f.id);
    if (!moved.has(o)) moved.set(o, []);
    moved.get(o).push(f);
  }
  const build = n => {
    const own = n === skill ? n.children.filter(c => c.kind !== 'file' && c.kind !== 'script') : n.children;
    const extra = (moved.get(n.id) || []).slice().sort((a, b) => (a.layer === 'record') - (b.layer === 'record'));
    const children = [...own, ...extra].map(build);
    const self = typeof n.words === 'number' ? n.words : 0;
    return { id: n.id, name: n.name, kind: n.kind, bkind: n.bkind || null, layer: n.layer,
             size: Math.max(1, children.reduce((w, c) => w + c.size, self)), hasText: isUnit(n), children };
  };
  return build(skill);
}

/** One bar per budget group: how full it is. */
export function budgetBars(ws) {
  return ws.budgets.map(b => {
    const ratio = b.cap > 0 ? b.now / b.cap : 0;
    return { key: b.key, label: b.label, now: b.now, cap: b.cap, ratio, state: ratio > 1 ? 'over' : ratio >= 0.95 ? 'near' : 'ok' };
  });
}

/** Case-insensitive search over names, then text. At most 30 hits; under two characters, none. */
export function search(ws, query) {
  const q = String(query || '').trim().toLowerCase();
  if (q.length < 2) return [];
  const byName = [], byText = [];
  walk(ws.tree, n => {
    if (n.kind === 'root') return;
    if ((n.name || '').toLowerCase().includes(q)) byName.push(n);
    else if (isUnit(n) && n.text.toLowerCase().includes(q)) byText.push(n);
  });
  const snippet = n => {
    const text = isUnit(n) && n.text ? n.text : n.name;
    const at = Math.max(0, text.toLowerCase().indexOf(q));
    const start = Math.max(0, at - 40), end = Math.min(text.length, at + q.length + 60);
    return (start > 0 ? '…' : '') + text.slice(start, end).replace(/\s+/g, ' ') + (end < text.length ? '…' : '');
  };
  return [...byName, ...byText].slice(0, 30).map(n => ({ id: n.id, name: n.name, where: whereOf(ws, n), snippet: snippet(n) }));
}

/** The line the top bar shows for each skill, and whether the workspace is export-only. */
export function summary(ws) {
  return {
    skills: ws.tree.children.map(s => {
      let units = 0;
      walk(s, n => { if (isUnit(n)) units++; });
      return { id: s.id, name: s.name, units, words: wordsBelow(s) };
    }),
    governed: ws.config.landing === 'export',
  };
}

/** Every node of an outline by id, with the id of the node it is drawn under. */
export function outlineIndex(tree) {
  const index = new Map();
  (function visit(node, parentId) {
    index.set(node.id, { node, parentId });
    for (const c of node.children) visit(c, node.id);
  })(tree, null);
  return index;
}

/** The skill a node belongs to, or null. */
export function skillOf(ws, id) {
  const n = ws.byId.get(id);
  if (!n || n.kind === 'root') return null;
  return n.kind === 'skill' ? n.id : (ancestors(ws, n)[0] || {}).id || null;
}
