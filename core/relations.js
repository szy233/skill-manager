// How the skills of one workspace rely on each other, from the references the kernel resolves.
// Nothing is declared: a skill that only the other points at is its base, two that point at each
// other are partners. Pure.

import { walk } from './graph.js';

const LEAN = 3;            // a mutual pair where one way has this many times the refs of the other leans on one side
const GATHER = { min: 5, share: 0.5 };   // refs from one skill landing mostly on one file of another

/**
 * skillRelations(ws) → { skills: [{ id, name, role }], links: [{ from, to, count, types, refs }], pairs, signals }
 *   role   'base' (relied on, relies on none) · 'upper' (relies, relied on by none) · 'partner' (only mutual)
 *          · 'both' (a base of one skill that relies one way on another: a third layer) · 'alone'
 *   links  every direction with at least one ref; refs [{ unit, target }]
 *   pairs  [{ a, b, kind: 'base', base } | { a, b, kind: 'partners' }]
 *   signals [{ kind: 'back_reference', base, upper, count, units }
 *            | { kind: 'concentrated', from, to, file, count, share }]
 */
export function skillRelations(ws) {
  const skills = ws.tree.children.filter(n => n.kind === 'skill');
  const owner = new Map();
  for (const s of skills) walk(s, n => owner.set(n.id, s.id));
  const byId = new Map();
  for (const s of skills) walk(s, n => byId.set(n.id, n));

  const links = new Map();                       // "from\u0000to" → link
  for (const s of skills) walk(s, n => {
    for (const r of n.refs || []) {
      if (r.to === null) continue;
      const to = owner.get(r.to);
      if (!to || to === s.id) continue;
      const key = s.id + '\u0000' + to;
      if (!links.has(key)) links.set(key, { from: s.id, to, count: 0, types: {}, refs: [] });
      const l = links.get(key);
      l.count++;
      l.types[r.type] = (l.types[r.type] || 0) + 1;
      l.refs.push({ unit: n.id, target: r.to });
    }
  });
  const get = (a, b) => links.get(a + '\u0000' + b);

  const pairs = [], signals = [];
  const reliesOn = new Map(skills.map(s => [s.id, new Set()]));     // one-way only
  const reliedBy = new Map(skills.map(s => [s.id, new Set()]));
  const partners = new Set();
  for (let i = 0; i < skills.length; i++) {
    for (let j = i + 1; j < skills.length; j++) {
      const a = skills[i].id, b = skills[j].id, ab = get(a, b), ba = get(b, a);
      if (ab && ba) {
        pairs.push({ a, b, kind: 'partners' });
        partners.add(a); partners.add(b);
        const [heavy, light] = ab.count >= ba.count ? [ab, ba] : [ba, ab];
        if (heavy.count >= LEAN * light.count) {
          // the heavy side leans on the light side's skill: that skill is the base, and its refs back are the oddity
          signals.push({ kind: 'back_reference', base: light.from, upper: heavy.from, count: light.count, units: [...new Set(light.refs.map(r => r.unit))] });
        }
      } else if (ab || ba) {
        const l = ab || ba;
        pairs.push({ a, b, kind: 'base', base: l.to });
        reliesOn.get(l.from).add(l.to);
        reliedBy.get(l.to).add(l.from);
      }
    }
  }
  for (const l of links.values()) {
    if (l.count < GATHER.min) continue;
    const perFile = new Map();
    for (const r of l.refs) {
      const f = byId.get(r.target)?.file;
      if (f) perFile.set(f, (perFile.get(f) || 0) + 1);
    }
    for (const [file, count] of perFile) {
      if (file.endsWith('/SKILL.md') || count / l.count < GATHER.share) continue;
      signals.push({ kind: 'concentrated', from: l.from, to: l.to, file, count, share: count / l.count });
    }
  }

  const role = id => {
    const up = reliesOn.get(id).size > 0, down = reliedBy.get(id).size > 0;
    if (up && down) return 'both';
    if (down) return 'base';
    if (up) return 'upper';
    return partners.has(id) ? 'partner' : 'alone';
  };
  return {
    skills: skills.map(s => ({ id: s.id, name: s.name, role: role(s.id) })),
    links: [...links.values()],
    pairs,
    signals,
  };
}
