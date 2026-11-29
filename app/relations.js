// 「skill 之间」: one bubble per skill, a line for every pair that refers to each other, and what
// code noticed between them. The view model is pure; renderRelations draws it. Every name in it is
// the skill's own string, set with textContent.

import { skillRelations } from '../core/relations.js';
import { REF_GROUPS, whereOf, wordsBelow } from './viewmodel.js';
import { h, fill } from './dom.js';
import { T } from './text.js';

const typeLabel = type => (REF_GROUPS.find(g => g.type === type) || { out: type }).out;
const breakdown = types => Object.entries(types).sort((a, b) => b[1] - a[1]).map(([t, n]) => `${typeLabel(t)} ${n}`).join(' · ');

/**
 * relationsView(ws) → { empty, bubbles: [{ id, name, role, roleLabel, words, row }], lines: [{ key, from, to, fromName, toName,
 *   count, both, label }], notes: [string], details(from, to) → [{ unit, unitWhere, target, targetWhere }] }
 * `row` places a bubble: 0 for skills that rely on others (and partners), 1 for a middle layer, 2 for bases.
 */
export function relationsView(ws) {
  const r = skillRelations(ws);
  const skillNode = id => ws.tree.children.find(s => s.id === id);
  const name = id => (skillNode(id) || { name: id }).name;
  const ROW = { upper: 0, partner: 0, alone: 0, both: 1, base: 2 };
  const bubbles = r.skills.map(s => ({ ...s, roleLabel: T.relations.role[s.role], words: wordsBelow(skillNode(s.id)), row: ROW[s.role] }));
  const get = (a, b) => r.links.find(l => l.from === a && l.to === b);
  const lines = r.pairs.map(p => {
    if (p.kind === 'base') {
      const l = get(p.a, p.b) || get(p.b, p.a);
      return { key: `${l.from}\u0000${l.to}`, from: l.from, to: l.to, fromName: name(l.from), toName: name(l.to), count: l.count, both: false,
               label: `${l.count} 处 · ${breakdown(l.types)}` };
    }
    const ab = get(p.a, p.b), ba = get(p.b, p.a);
    return { key: `${p.a}\u0000${p.b}`, from: p.a, to: p.b, fromName: name(p.a), toName: name(p.b), count: ab.count + ba.count, both: true,
             label: `${name(p.a)} → ${name(p.b)} ${ab.count} 处 · ${name(p.b)} → ${name(p.a)} ${ba.count} 处` };
  });
  const notes = [];
  for (const s of r.skills.filter(x => x.role === 'both')) notes.push(T.relations.notes.both(name(s.id)));
  for (const g of r.signals) {
    if (g.kind === 'back_reference') notes.push(T.relations.notes.back(name(g.base), name(g.upper), g.count));
    else notes.push(T.relations.notes.gathered(name(g.from), name(g.to), (get(g.from, g.to) || { count: g.count }).count, g.count, g.file));
  }
  const labelOf = n => [whereOf(ws, n), n.name].filter(Boolean).join(' · ');
  const details = (from, to) => {
    const refs = [...(get(from, to) || { refs: [] }).refs, ...(lines.some(l => l.both && l.from === from && l.to === to) ? (get(to, from) || { refs: [] }).refs : [])];
    return refs.map(x => {
      const unit = ws.byId.get(x.unit), target = ws.byId.get(x.target);
      return { unit: x.unit, unitWhere: unit ? labelOf(unit) : x.unit, target: x.target, targetWhere: target ? labelOf(target) : x.target };
    });
  };
  return { empty: bubbles.length < 2, bubbles, lines, notes, details };
}

const NS = 'http://www.w3.org/2000/svg';
const svgEl = (tag, attrs = {}, text) => {
  const e = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, String(v));
  if (text !== undefined) e.textContent = text;
  return e;
};

/** Draw the view into `root`. `chosen` is the key of the line whose references are listed. */
export function renderRelations(root, view, { chosen = null, onLine, onUnit }) {
  if (view.empty) { fill(root, h('p', { class: 'relations-empty' }, T.relations.empty)); return; }
  const W = 640, rows = [...new Set(view.bubbles.map(b => b.row))].sort();
  const H = 90 + (rows.length - 1) * 150 + 70;
  const maxWords = Math.max(1, ...view.bubbles.map(b => b.words));
  const at = new Map();
  for (const [i, row] of rows.entries()) {
    const here = view.bubbles.filter(b => b.row === row);
    here.forEach((b, k) => at.set(b.id, { x: (W * (k + 1)) / (here.length + 1), y: 80 + i * 150, r: 26 + 22 * Math.sqrt(b.words / maxWords) }));
  }
  const svg = svgEl('svg', { viewBox: `0 0 ${W} ${H}`, class: 'relations-map', role: 'img', 'aria-label': T.relations.aria });
  const defs = svgEl('defs');
  defs.append(svgEl('marker', { id: 'rel-arrow', viewBox: '0 0 10 10', refX: 9, refY: 5, markerWidth: 7, markerHeight: 7, orient: 'auto-start-reverse' }));
  defs.firstChild.append(svgEl('path', { d: 'M0,0 L10,5 L0,10 z', class: 'rel-arrow' }));
  svg.append(defs);
  for (const l of view.lines) {
    const a = at.get(l.from), b = at.get(l.to);
    const dx = b.x - a.x, dy = b.y - a.y, len = Math.hypot(dx, dy) || 1;
    const x1 = a.x + (dx / len) * (a.r + 4), y1 = a.y + (dy / len) * (a.r + 4), x2 = b.x - (dx / len) * (b.r + 6), y2 = b.y - (dy / len) * (b.r + 6);
    const g = svgEl('g', { class: 'rel-line' + (l.key === chosen ? ' chosen' : ''), 'data-key': l.key });
    g.append(svgEl('line', { x1, y1, x2, y2, class: 'rel-stroke', 'marker-end': 'url(#rel-arrow)', ...(l.both ? { 'marker-start': 'url(#rel-arrow)' } : {}),
                             'stroke-width': 1.5 + Math.min(4, Math.log2(1 + l.count)) }));
    g.append(svgEl('line', { x1, y1, x2, y2, class: 'rel-hit' }));
    g.append(svgEl('text', { x: (x1 + x2) / 2, y: (y1 + y2) / 2 - 6, class: 'rel-count', 'text-anchor': 'middle' }, `${l.count}`));
    g.addEventListener('click', () => onLine(l.key));
    svg.append(g);
  }
  for (const b of view.bubbles) {
    const p = at.get(b.id);
    const g = svgEl('g', { class: `rel-bubble role-${b.role}` });
    g.append(svgEl('circle', { cx: p.x, cy: p.y, r: p.r }));
    g.append(svgEl('text', { x: p.x, y: p.y - 2, 'text-anchor': 'middle', class: 'rel-name' }, b.name));
    g.append(svgEl('text', { x: p.x, y: p.y + 14, 'text-anchor': 'middle', class: 'rel-role' }, b.roleLabel));
    svg.append(g);
  }
  const chosenLine = view.lines.find(l => l.key === chosen) || null;
  fill(root,
    h('div', { class: 'relations-figure' }, svg),
    h('div', { class: 'relations-side' },
      h('p', { class: 'relations-how' }, T.relations.how),
      h('ul', { class: 'relations-lines' }, view.lines.map(l => h('li', {},
        h('button', { type: 'button', class: 'rel-pick' + (l.key === chosen ? ' chosen' : ''), 'aria-pressed': String(l.key === chosen), onclick: () => onLine(l.key) },
          h('span', { class: 'rel-pair' }, l.both ? `${l.fromName} ⇄ ${l.toName}` : `${l.fromName} → ${l.toName}`),
          h('span', { class: 'rel-label' }, l.label))))),
      view.lines.length ? null : h('p', { class: 'relations-empty' }, T.relations.none),
      view.notes.length ? h('ul', { class: 'relations-notes', 'aria-label': T.relations.notesTitle }, view.notes.map(n => h('li', {}, n))) : null,
      chosenLine ? h('div', { class: 'relations-detail' },
        h('h3', {}, T.relations.detailTitle(chosenLine.fromName, chosenLine.toName, chosenLine.both)),
        h('ul', {}, view.details(chosenLine.from, chosenLine.to).map(d => h('li', {},
          h('button', { type: 'button', class: 'rel-unit', onclick: () => onUnit(d.unit) }, d.unitWhere),
          h('span', { class: 'rel-arrow-text' }, ' → '),
          h('button', { type: 'button', class: 'rel-unit', onclick: () => onUnit(d.target) }, d.targetWhere))))) : null));
}
