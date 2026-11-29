import test from 'node:test';
import assert from 'node:assert/strict';
import { newSid, emptyRegistry } from '../core/anchors.js';
import { openWorkspace, resolveId } from '../core/workspace.js';
import { demoFiles, demoConfig } from './helpers/demo.js';

const S = 'demo/SKILL.md';
const open = (extra = {}) => openWorkspace({ files: demoFiles(), config: demoConfig(), today: '2026-01-01', ...extra });
const edit = (ws, path, from, to, extra = {}) => {
  assert.ok(ws.files.get(path).includes(from), 'edit source not found');
  return openWorkspace({ ...ws, files: new Map(ws.files).set(path, ws.files.get(path).replace(from, to)), today: '2026-01-02', ...extra });
};
const lineOf = (text, needle) => text.split('\n').findIndex(l => l.startsWith(needle)) + 1;

test('newSid cuts each slug to three words and never returns a taken ID', () => {
  assert.equal(newSid('x:doc/rules#1', new Set()), 'x.doc/rules#1');
  assert.equal(newSid('loop:skill/the-loop-in-detail-here/s0-5-entry-probes#3', new Set()), 'loop.skill/the-loop-in/s0-5-entry#3');
  assert.equal(newSid('x:doc', new Set(['x.doc'])), 'x.doc~2');
  assert.equal(newSid('loop', new Set()), 'loop');
  assert.equal(newSid('my-very-long-skill-name:skill/steps#1', new Set()), 'my-very-long-skill-name.skill/steps#1');
});

test('a fresh workspace gets stable IDs in one style', () => {
  const a = open();
  assert.ok(a.byId.has('d') && a.byId.has('d.skill/steps#2') && a.byId.has('d.limits#1'));
  assert.ok(a.byId.has('d.skill#description') && a.byId.has('d.skill#1'));
  assert.equal(a.bindReport.new.length, Object.keys(a.registry.nodes).length);
  assert.deepEqual(a.byId.get('d.limits#2').refs.map(r => r.to), ['d.skill/steps#2']);
  assert.deepEqual(a.byId.get('d.skill/steps#2').refsIn, ['d.limits#2']);
  assert.deepEqual(a.budgets, [{ key: 'skill', label: 'SKILL.md', cap: 27, now: 25 }]);
  assert.equal(a.registry.nodes['d.skill/steps#2'].status, 'live');
});

test('resolveId accepts the @text alias and nothing invented', () => {
  const a = open();
  assert.equal(resolveId(a, 'd.skill/steps#2@text').id, 'd.skill/steps#2');
  assert.equal(resolveId(a, 'd.skill/nope'), null);
  assert.equal(resolveId(a, undefined), null);
});

test('reopening unchanged files changes no ID', () => {
  const a = open();
  const again = openWorkspace({ ...a, today: '2026-01-02' });
  assert.deepEqual([...again.byId.keys()], [...a.byId.keys()]);
  assert.deepEqual(again.bindReport.new, []);
  assert.equal(again.bindReport.untouched.length, Object.keys(a.registry.nodes).length);
});

test('text edited in place keeps its ID', () => {
  const b = edit(open(), S, '2. Keep it short.', '2. Keep it brief.');
  assert.deepEqual(b.bindReport.edited, ['d.skill/steps#2']);
  assert.equal(b.byId.get('d.skill/steps#2').text, '2. Keep it brief.');
});

test('a deleted rule becomes an orphan and its ID is not handed on', () => {
  const c = edit(open(), S, '2. Keep it short.\n', '');
  assert.equal(c.registry.nodes['d.skill/steps#2'].status, 'orphan');
  assert.equal(c.registry.nodes['d.skill/steps#2'].orphaned, '2026-01-02');
  assert.deepEqual(c.bindReport.orphaned, ['d.skill/steps#2']);
  assert.equal(c.byId.get('d.skill/steps#3').text, '3. Third step, not a shortcut.');
  assert.equal(c.byId.has('d.skill/steps#2'), false);
  // a new rule written into the orphan's old slot gets a new ID, not the orphan's
  const c2 = edit(c, S, '1. Read `references/limits.md` first.\n', '1. Read `references/limits.md` first.\n2. Completely unrelated addition here.\n');
  assert.equal(c2.byId.get('d.skill/steps#2~2').text, '2. Completely unrelated addition here.');
  assert.equal(c2.byId.has('d.skill/steps#2'), false);
  assert.equal(c2.registry.nodes['d.skill/steps#2'].status, 'orphan');
  // putting the deleted rule back revives its ID
  const c3 = edit(c, S, '1. Read `references/limits.md` first.\n', '1. Read `references/limits.md` first.\n2. Keep it short.\n');
  assert.deepEqual(c3.bindReport.revived, ['d.skill/steps#2']);
  assert.equal(c3.byId.get('d.skill/steps#2').text, '2. Keep it short.');
});

test('renumbered and moved below a new paragraph: similarity keeps the ID, the paragraph does not take it', () => {
  const d = edit(open(), S, '2. Keep it short.\n3. Third step, not a shortcut.\n',
                 '\nA paragraph.\n\n3. Third step, not a shortcut.\n4. Keep it short.\n');
  assert.deepEqual(d.bindReport.rewritten, ['d.skill/steps#2']);
  assert.equal(d.byId.get('d.skill/steps#2').text, '4. Keep it short.');
  assert.equal(d.byId.get('d.skill/steps#2~b').text, 'A paragraph.');
});

test('a pin wins over every heuristic', () => {
  const a = open();
  const text = a.files.get(S).replace('2. Keep it short.', '2. Zebra.\n3. Totally different words now.');
  const e = openWorkspace({ ...a, files: new Map(a.files).set(S, text), today: '2026-01-02',
                            pins: [{ sid: 'd.skill/steps#2', path: S, line: lineOf(text, '3. Totally') }] });
  assert.equal(e.byId.get('d.skill/steps#2').text, '3. Totally different words now.');
  assert.equal(e.byId.get('d.skill/steps#3').text, '3. Third step, not a shortcut.');
});

test('retired entries take no part in binding', () => {
  const a = open();
  const registry = structuredClone(a.registry);
  Object.assign(registry.nodes['d.skill/steps#2'], { status: 'retired', retired: '2026-01-02', by: 'cs1' });
  const r = edit({ ...a, registry }, S, '2. Keep it short.\n', '');
  assert.equal(r.registry.nodes['d.skill/steps#2'].status, 'retired');
  assert.deepEqual(r.bindReport.orphaned, []);
});

test('openWorkspace does not mutate what it is given', () => {
  const a = open();
  const before = JSON.stringify(a.registry);
  edit(a, S, '2. Keep it short.\n', '');
  assert.equal(JSON.stringify(a.registry), before);
  assert.deepEqual(emptyRegistry(), { version: 1, nodes: {} });
});

test('binding 300 moved-and-edited units out of 700 stays fast and keeps every ID', () => {
  const words = ['amber', 'birch', 'cobalt', 'delta', 'ember', 'fjord', 'garnet', 'harbor', 'indigo', 'juniper', 'kelp', 'lumen', 'mango', 'nectar', 'onyx', 'pewter'];
  const item = i => `- Rule ${i}: ${[0, 1, 2, 3, 4, 5].map(k => words[(i * 7 + k * 3 + (i >> 3)) % words.length]).join(' ')} when case ${i * 13} applies.`;
  const all = Array.from({ length: 700 }, (_, i) => item(i));
  const files = new Map([['big/SKILL.md', '# Big\n\nIntro.\n'], ['big/references/rules.md', '# Rules\n\n' + all.join('\n') + '\n']]);
  const first = openWorkspace({ files, today: '2026-01-01' });
  const moved = all.slice(200, 500).map(l => l + ' always');
  const next = new Map(files)
    .set('big/references/rules.md', '# Rules\n\n' + [...all.slice(0, 200), ...all.slice(500)].join('\n') + '\n')
    .set('big/references/more.md', '# More\n\n' + moved.join('\n') + '\n');
  const t0 = Date.now();
  const second = openWorkspace({ ...first, files: next, today: '2026-01-02' });
  const ms = Date.now() - t0;
  assert.equal(second.bindReport.rewritten.length, 300);
  assert.equal(second.byId.get('big.rules#201').text, moved[0]);
  assert.ok(ms < 3000, `took ${ms} ms`);
});
