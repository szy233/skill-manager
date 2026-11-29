import test from 'node:test';
import assert from 'node:assert/strict';
import { findSignals } from '../core/signals.js';
import { openWorkspace } from '../core/workspace.js';
import { readDir } from '../core/node/fs.js';
import { demo } from './helpers/sessions.js';
import { bigWorkspace } from './helpers/big.js';

const skill = (name, body) => [`${name}/SKILL.md`, `---\nname: ${name}\ndescription: d\n---\n# ${name}\n\n${body}\n`];
const open = (...files) => openWorkspace({ files: new Map(files), today: '2026-01-01' });
const groups = ws => findSignals(ws).similar.map(g => g.units);

test('two rules that differ only in numbering, case and punctuation are similar', () => {
  const ws = open(skill('a', '## One\n\n1. Write every action item with one owner and a due date.\n2. Keep sentences short and plain for everyone.\n\n## Two\n\n- write every action item with one owner, and a due date!\n- Dates carry their time zone in every line.'));
  const s = findSignals(ws);
  assert.deepEqual(s.similar.map(g => [g.units, g.crossSkill]), [[['a.skill/one#1', 'a.skill/two#1'], false]]);
  assert.ok(s.similar[0].ratio >= 0.8 && s.similar[0].ratio <= 1);
});

test('Chinese near-duplicates are found; unrelated Chinese text is not', () => {
  const ws = open(skill('z', '## 甲\n\n- 每一条行动项都要写明负责人和截止日期。\n- 会议纪要不超过一页纸的篇幅。\n\n## 乙\n\n- 每条行动项都要写明负责人和截止日期\n- 日期统一写成年月日的格式。'));
  assert.deepEqual(groups(ws), [['z.skill/甲#1', 'z.skill/乙#1']]);
});

test('a unit under six words is never compared', () => {
  const ws = open(skill('s', '## One\n\n- Keep it short.\n- Another rule about something else entirely here.\n\n## Two\n\n- Keep it short.\n- Yet one more unrelated statement to pad this.'));
  assert.deepEqual(groups(ws), []);
});

test('one unit similar to twenty others is reported as one group', () => {
  const rule = i => `- Write every action item with one owner and a due date${i % 2 ? '.' : '!'}`;
  const ws = open(skill('m', Array.from({ length: 21 }, (_, i) => `## Part ${i + 1}\n\n${rule(i)}\n- Filler alpha${i} beta${i} gamma${i} delta${i} epsilon${i} zeta${i} eta${i}.`).join('\n\n')));
  const s = findSignals(ws);
  assert.equal(s.similar.length, 1);
  assert.equal(s.similar[0].units.length, 21);
});

test('the same rule in two skills is a cross-skill group and comes first', () => {
  const ws = open(
    skill('a', '## R\n\n- Numbers are copied exactly, together with their units.\n- Minutes are kept under one page in every case.\n- minutes are kept under one page, in every case'),
    skill('b', '## R\n\n- Numbers are copied exactly together with their units!\n- Something that only skill b has to say here.'));
  const s = findSignals(ws);
  assert.deepEqual(s.similar.map(g => g.crossSkill), [true, false]);
  assert.deepEqual(s.similar[0].units, ['a.skill/r#1', 'b.skill/r#1']);
});

test('records and frontmatter are never signals', () => {
  const ws = demo();                                                  // log.md is a record
  const again = openWorkspace({ ...ws, files: new Map([...ws.files, ['demo/references/log.md', '# Log\n\n- an entry that says the very same thing twice over\n- an entry that says the very same thing twice over\n']]) });
  assert.deepEqual(findSignals(again).similar, []);
  const two = open(skill('a', '- x'), ['b/SKILL.md', '---\nname: b\ndescription: d\n---\n# b\n\n- y\n']);
  assert.deepEqual(findSignals(two).similar, [], 'two skills with the same description are not duplicates of each other');
});

test('a reference to a missing file is a broken reference; an artifact name is not', () => {
  const ws = open(skill('r', '## Steps\n\n1. Read `references/gone.md` before anything else.\n2. Save the result as NOTES.md in the folder.\n3. Read `references/here.md` as well.'), ['r/references/here.md', '# Here\n\n- ok\n']);
  assert.deepEqual(findSignals(ws).brokenRefs, [{ unit: 'r.skill/steps#1', raw: 'gone.md' }]);
});

test('long units and groups near their cap are listed', () => {
  const ws0 = open(skill('l', '## A\n\n' + 'word '.repeat(160).trim() + '.\n\n## B\n\n- short one'));
  assert.deepEqual(findSignals(ws0).long.map(x => x.id), ['l.skill/a']);
  assert.ok(findSignals(ws0).long[0].words > 150);
  assert.deepEqual(findSignals(ws0).budgets, [], 'a fresh skill sits at 91% of its default cap');
  const d = demo();                                                   // cap 27
  const tight = openWorkspace({ ...d, config: { ...d.config, budgets: [{ ...d.config.budgets[0], cap: d.budgets[0].now }] } });
  assert.deepEqual(findSignals(tight).budgets.map(b => [b.key, b.state]), [['skill', 'near']]);
  const over = openWorkspace({ ...d, config: { ...d.config, budgets: [{ ...d.config.budgets[0], cap: d.budgets[0].now - 1 }] } });
  assert.equal(findSignals(over).budgets[0].state, 'over');
});

test('templated rules that differ in their numbers are not duplicates, and 5,000 units take under two seconds', () => {
  const ws = bigWorkspace();
  const t0 = performance.now();
  const s = findSignals(ws);
  const took = performance.now() - t0;
  assert.ok(took < 2000, `${Math.round(took)} ms`);
  assert.ok(s.similar.length < 50, `${s.similar.length} groups`);
});

test('the repetitive example yields at least four similar groups, one broken reference and one long unit', async () => {
  const all = await readDir('examples');
  const ws = openWorkspace({ files: new Map([...all].filter(([p]) => p.startsWith('meeting-notes/'))), today: '2026-01-01' });
  const s = findSignals(ws);
  assert.ok(s.similar.length >= 4, `${s.similar.length} groups`);
  assert.ok(s.similar.some(g => g.units.length >= 3), 'one rule appears three times');
  assert.deepEqual(s.brokenRefs.map(b => b.raw), ['templates.md']);
  assert.equal(s.long.length, 1);
  // two repetitions in different words are there for the model, not for code
  const text = ws.files.get('meeting-notes/SKILL.md');
  assert.ok(text.includes('Leave out small talk.') && text.includes('Leave out the chit-chat'));
  const grouped = new Set(s.similar.flatMap(g => g.units));
  const smallTalk = [...ws.byId.values()].filter(n => typeof n.text === 'string' && /small talk|chit-chat/.test(n.text)).map(n => n.id);
  assert.ok(smallTalk.length === 2 && smallTalk.every(id => !grouped.has(id)));
});

// ---- review fix: the time bar has to hold on text that actually has near-copies ----
test('review fix: 5,000 rule-sized units with real near-copies are compared in under two seconds', async () => {
  const { heavyWorkspace } = await import('./helpers/heavy.js');
  const ws = heavyWorkspace(5000, 30);
  const started = performance.now();
  const s = findSignals(ws);
  const ms = performance.now() - started;
  assert.ok(ms < 2000, `findSignals took ${Math.round(ms)} ms`);
  assert.ok(s.similar.length > 300, `groups: ${s.similar.length}`);
  assert.equal(typeof s.partial, 'boolean');
  assert.ok(s.similar.every(g => g.units.every(id => ws.byId.has(id)) && g.ratio >= 0.8 && g.ratio <= 1));
});

test('review fix: long units do not make the comparison quadratic without bound', async () => {
  const { heavyWorkspace } = await import('./helpers/heavy.js');
  const ws = heavyWorkspace(2000, 120);
  const started = performance.now();
  const s = findSignals(ws);
  const ms = performance.now() - started;
  assert.ok(ms < 2000, `findSignals took ${Math.round(ms)} ms`);
  assert.ok(s.similar.length > 100, `groups: ${s.similar.length}`);
});

test('review fix: when the work allowed runs out, what was found so far is returned and marked partial', async () => {
  const { heavyWorkspace } = await import('./helpers/heavy.js');
  const ws = heavyWorkspace(400, 30);
  const full = findSignals(ws);
  assert.equal(full.partial, false);
  const cut = findSignals(ws, { maxWork: 1 });
  assert.equal(cut.partial, true);
  // exact copies cost nothing, so some groups may still be found; each lies inside a group the full pass reports
  const groupOf = new Map(full.similar.flatMap((g, k) => g.units.map(id => [id, k])));
  assert.ok(cut.similar.every(g => g.units.every(id => groupOf.has(id)) && new Set(g.units.map(id => groupOf.get(id))).size === 1), 'nothing is put together that a full pass would not put together');
  assert.ok(cut.similar.flatMap(g => g.units).length < full.similar.flatMap(g => g.units).length, 'and less is found');
});
