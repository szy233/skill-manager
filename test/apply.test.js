import test from 'node:test';
import assert from 'node:assert/strict';
import { applyChangeSet, undo, LandError, UndoError } from '../core/apply.js';
import { openWorkspace } from '../core/workspace.js';
import { demoFiles, demoConfig } from './helpers/demo.js';
import { csOf, rw } from './helpers/cs.js';

const S = 'demo/SKILL.md', L = 'demo/references/limits.md';
const CS1 = () => csOf([rw('d.skill/steps#2', '2. Brief.'), { op: 'add', why_new: 'nothing existing covers it', parent: 'd.skill/steps#1', new_text: '2. New second.' },
                        { op: 'retire', target: 'd.skill/steps#3' }, rw('d.limits#1', '- Max items: 9.')], 'cs1');
const start = () => openWorkspace({ files: demoFiles(), config: demoConfig(), today: '2026-01-01', changeSets: [CS1()] });
const all = { op1: 'accept', op2: 'accept', op3: 'accept', op4: 'accept' };
const land = (ws, extra = {}) => applyChangeSet(ws, 'cs1', { decisions: all, today: '2026-01-02', entryId: 'h1', ...extra });
const sansSeen = reg => ({ ...reg, nodes: Object.fromEntries(Object.entries(reg.nodes).map(([k, v]) => [k, { ...v, seen: null }])) });

test('nothing lands without explicit decisions', () => {
  assert.throws(() => applyChangeSet(start(), 'cs1', { today: '2026-01-02', entryId: 'h1' }), e => e instanceof LandError && e.code === 'cannot_land' && e.verdict.reasons[0] === 'nothing_to_land');
  assert.throws(() => applyChangeSet(start(), 'nope', { decisions: all, today: 't', entryId: 'h' }), e => e.code === 'unknown_changeset');
});

test('landing applies the accepted ops and keeps every ID on its unit', () => {
  const before = start();
  const landed = land(before);
  assert.equal(landed.byId.get('d.skill/steps#2').text, '2. Brief.');
  assert.equal(landed.byId.get('d.skill/steps#1').text, '1. Read `references/limits.md` first.');
  assert.ok(landed.files.get(S).endsWith('first.\n2. New second.\n2. Brief.\n'));
  assert.equal(landed.registry.nodes['d.skill/steps#3'].status, 'retired');
  assert.deepEqual([landed.registry.nodes['d.skill/steps#3'].retired, landed.registry.nodes['d.skill/steps#3'].by], ['2026-01-02', 'cs1']);
  assert.deepEqual(landed.bindReport.orphaned, []);
  assert.equal(landed.bindReport.new.length, 1);
  assert.deepEqual(landed.trash, [{ sid: 'd.skill/steps#3', path: S, text: '3. Third step, not a shortcut.', date: '2026-01-02', by: 'cs1', entry: 'h1', after: 'd.skill/steps#2', parent: 'd.skill/steps', adjacent: true }]);
  assert.equal(landed.files.get(L), before.files.get(L));
  assert.deepEqual(landed.history.map(h => [h.id, h.changeSet, h.date, h.source, h.applied, h.undone]), [['h1', 'cs1', '2026-01-02', 'human', ['op1', 'op2', 'op3'], null]]);
  assert.equal(landed.changeSets[0].status, 'landed');
  assert.deepEqual(landed.budgets[0].now, 20);
  assert.equal(before.files.get(S), demoFiles().get(S));
  assert.equal(before.changeSets[0].status, 'draft');
});

test('a guarded op lands only with the owner\'s ok', () => {
  assert.ok(land(start(), { ownerOk: ['op4'] }).files.get(L).includes('- Max items: 9.'));
});

test('a set that breaks a budget does not land', () => {
  const ws = openWorkspace({ files: demoFiles(), config: demoConfig(), today: '2026-01-01', changeSets: [csOf([rw('d.skill/steps#2', '2. Keep it short and also add five more words.')], 'cs1')] });
  assert.throws(() => applyChangeSet(ws, 'cs1', { decisions: { op1: 'accept' }, today: 't', entryId: 'h' }), e => e.code === 'cannot_land' && e.verdict.reasons[0] === 'over_budget:skill');
});

test('undo restores every file byte for byte, and the registry', () => {
  const before = start();
  const back = undo(land(before), 'h1', { today: '2026-01-03' });
  for (const [p, t] of before.files) assert.equal(back.files.get(p), t);
  assert.deepEqual(sansSeen(back.registry), sansSeen(before.registry));
  assert.deepEqual([...back.byId.keys()], [...before.byId.keys()]);
  assert.deepEqual([back.trash, back.changeSets[0].status, back.history[0].undone], [[], 'draft', '2026-01-03']);
  assert.throws(() => undo(back, 'h1', { today: '2026-01-03' }), e => e instanceof UndoError && e.code === 'already_undone');
  assert.throws(() => undo(back, 'h9', { today: '2026-01-03' }), e => e.code === 'unknown_entry');
});

test('undo is newest first, and refuses a file edited outside the tool', () => {
  const landed = land(start());
  const later = applyChangeSet({ ...landed, changeSets: [...landed.changeSets, csOf([rw('d.skill/steps#1', '1. Read the limits.')], 'cs2')] }, 'cs2',
                               { decisions: { op1: 'accept' }, today: '2026-01-04', entryId: 'h2' });
  assert.throws(() => undo(later, 'h1', { today: '2026-01-05' }), e => e.code === 'later_entry');
  const handEdited = openWorkspace({ ...landed, files: new Map(landed.files).set(S, landed.files.get(S) + '\nAn edit made outside the tool.\n'), today: '2026-01-04' });
  assert.throws(() => undo(handEdited, 'h1', { today: '2026-01-05' }), e => e.code === 'changed_since' && e.paths[0] === S);
  const peeled = undo(undo(later, 'h2', { today: '2026-01-05' }), 'h1', { today: '2026-01-05' });
  assert.equal(peeled.files.get(S), demoFiles().get(S));
});

test('a governed workspace is export-only unless the caller is the owner\'s own flow', () => {
  const gov = openWorkspace({ ...start(), config: { ...demoConfig(), landing: 'export' }, today: '2026-01-01' });
  assert.throws(() => land(gov), e => e.code === 'export_only');
  assert.equal(land(gov, { allowGoverned: true }).changeSets[0].status, 'landed');
});

test('retiring a section retires every ID inside it and trashes the section once', () => {
  const ws = openWorkspace({ files: demoFiles(), config: demoConfig(), today: '2026-01-01', changeSets: [csOf([{ op: 'retire', target: 'd.skill/steps' }], 'cs1')] });
  const landed = applyChangeSet(ws, 'cs1', { decisions: { op1: 'accept' }, today: '2026-01-02', entryId: 'h1' });
  for (const sid of ['d.skill/steps', 'd.skill/steps#1', 'd.skill/steps#2', 'd.skill/steps#3']) assert.equal(landed.registry.nodes[sid].status, 'retired', sid);
  assert.deepEqual(landed.trash.map(t => t.sid), ['d.skill/steps']);
  assert.deepEqual(landed.bindReport.orphaned, []);
  assert.equal(landed.byId.get('d.limits#2').refs, undefined);
});

test('CRLF survives landing and undo', () => {
  const c0 = openWorkspace({ files: new Map([['c/SKILL.md', '# C\r\n\r\n- one\r\n- two']]), today: 't', changeSets: [csOf([rw('c.skill#2', '- deux')], 'cs1')] });
  const c1 = applyChangeSet(c0, 'cs1', { decisions: { op1: 'accept' }, today: 't', entryId: 'h' });
  assert.equal(c1.files.get('c/SKILL.md'), '# C\r\n\r\n- one\r\n- deux');
  assert.equal(undo(c1, 'h', { today: 't' }).files.get('c/SKILL.md'), '# C\r\n\r\n- one\r\n- two');
});
