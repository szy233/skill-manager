import test from 'node:test';
import assert from 'node:assert/strict';
import { skillRelations } from '../core/relations.js';
import { openWorkspace } from '../core/workspace.js';

const skill = (name, body, more = []) => [[`${name}/SKILL.md`, `---\nname: ${name}\ndescription: d\n---\n# ${name}\n\n${body}\n`], ...more];
const open = (...skills) => openWorkspace({ files: new Map(skills.flat()), today: '2026-01-01' });
const roles = r => Object.fromEntries(r.skills.map(s => [s.name, s.role]));
const link = (r, from, to) => r.links.find(l => l.from === from && l.to === to);
const idOf = (ws, name) => ws.tree.children.find(s => s.name === name).id;

test('one skill relied on by two, relying on none, is their base', () => {
  const ws = open(
    skill('basics', '## Rules\n\n1. Date every note at the top.\n2. Quote at most two lines.'),
    skill('alpha', '## Steps\n\n1. Follow `basics` for dates.\n2. Read `../basics/SKILL.md` before you start.\n3. Write the summary.'),
    skill('beta', '## Steps\n\n1. Quote the way `basics` says.\n2. Keep it short.'));
  const r = skillRelations(ws);
  assert.deepEqual(roles(r), { basics: 'base', alpha: 'upper', beta: 'upper' });
  const [b, a, be] = ['basics', 'alpha', 'beta'].map(n => idOf(ws, n));
  assert.equal(link(r, a, b).count, 2);
  assert.equal(link(r, be, b).count, 1);
  assert.equal(link(r, b, a), undefined);
  assert.deepEqual(r.pairs.map(p => [p.kind, p.base]).sort(), [['base', b], ['base', b]]);
  assert.ok(link(r, a, b).refs.every(x => typeof x.unit === 'string' && typeof x.target === 'string'));
  assert.ok(Object.values(link(r, a, b).types).reduce((s, n) => s + n, 0) === 2);
  assert.deepEqual(r.signals, []);
});

test('two skills that rely on each other are partners; one that leans on the other is told where it points back', () => {
  const ws = open(
    skill('loop', '## Steps\n\n1. Hand the draft to `writer`.\n2. Hand the figures to `writer`.\n3. Ask `writer` for the abstract.\n4. Keep going.'),
    skill('writer', '## Steps\n\n1. Ask `loop` for the numbers.\n2. Write plainly.'));
  const r = skillRelations(ws);
  assert.deepEqual(roles(r), { loop: 'partner', writer: 'partner' });
  assert.equal(r.pairs.length, 1);
  assert.equal(r.pairs[0].kind, 'partners');
  const back = r.signals.find(s => s.kind === 'back_reference');
  assert.ok(back, JSON.stringify(r.signals));
  assert.equal(back.base, idOf(ws, 'writer'));
  assert.equal(back.upper, idOf(ws, 'loop'));
  assert.equal(back.count, 1);
  assert.deepEqual(back.units, ['writer.skill/steps#1']);
});

test('refs from one skill gathered on one file of another are a sign that the file could be a base skill', () => {
  const lines = Array.from({ length: 6 }, (_, i) => `${i + 1}. Use the limit in \`../core/references/params.md\` for case ${i + 1}.`).join('\n');
  const ws = open(
    skill('core', '## Steps\n\n1. Read `references/params.md`.', [['core/references/params.md', '# Params\n\n- Limit is 5.\n']]),
    skill('user', `## Steps\n\n${lines}\n7. Ask \`core\` when unsure.`));
  const r = skillRelations(ws);
  const c = r.signals.find(s => s.kind === 'concentrated');
  assert.ok(c, JSON.stringify(r.signals));
  assert.equal(c.file, 'core/references/params.md');
  assert.equal(c.count, 6);
  assert.ok(c.share >= 0.8 && c.share < 1);
});

test('a skill that is a base of one and relies one way on another is reported as a third layer', () => {
  const ws = open(skill('a', '1. Use `b`.'), skill('b', '1. Use `c`.'), skill('c', '1. Plain.'));
  assert.deepEqual(roles(skillRelations(ws)), { a: 'upper', b: 'both', c: 'base' });
});

test('a workspace of one skill has nothing to relate', () => {
  const r = skillRelations(open(skill('solo', '1. One rule.')));
  assert.deepEqual(r, { skills: [{ id: 'solo', name: 'solo', role: 'alone' }], links: [], pairs: [], signals: [] });
});
