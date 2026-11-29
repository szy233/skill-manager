import test from 'node:test';
import assert from 'node:assert/strict';
import { restoreDraft, trashList } from '../app/trash.js';
import { validate, stampChangeSet } from '../core/validate.js';
import { applyChangeSet, undo } from '../core/apply.js';
import { openWorkspace } from '../core/workspace.js';
import { demo, landedDemo } from './helpers/sessions.js';
import { demoFiles, demoConfig } from './helpers/demo.js';
import { csOf } from './helpers/cs.js';

const S = 'demo/SKILL.md';
const AT = '2026-01-05T00:00:00Z';
const retire = (...targets) => csOf(targets.map(target => ({ op: 'retire', target })), 'cs1');
const land = (ws, cs, n) => applyChangeSet({ ...ws, changeSets: [...ws.changeSets, cs] }, cs.id,
  { decisions: Object.fromEntries(cs.ops.map(o => [o.id, 'accept'])), today: '2026-01-0' + n, entryId: 'h' + n });
const restore = (ws, item, id = 'back1') => stampChangeSet(ws, restoreDraft(ws, item, { id, now: AT }));

test('a removed unit comes back after the unit that preceded it', () => {
  const ws = landedDemo();                                   // step 2 was reworded and step 3 retired, in one landing
  const cs = restoreDraft(ws, ws.trash[0], { id: 'back1', now: AT });
  assert.deepEqual([cs.id, cs.source, cs.status, cs.created, cs.suggestion], ['back1', 'human', 'draft', AT, '从回收站恢复：3. Third step, not a shortcut.']);
  assert.deepEqual(cs.ops.map(o => [o.op, o.parent, o.new_text, o.why_new]), [['add', 'd.skill/steps#2', '3. Third step, not a shortcut.', '从回收站恢复']]);
  assert.equal(cs.ops[0].why, '2026-01-02 落地时被删掉。放回原处：「2. Brief.」之后。');
  // the same place, but something stood between them: the card must not claim the original place
  assert.equal(restoreDraft(ws, { ...ws.trash[0], adjacent: false }, { id: 'b', now: AT }).ops[0].why,
    '2026-01-02 落地时被删掉。原来的位置已经无法还原，放在「2. Brief.」之后；位置不对的话，落地后再提一条建议挪动它。');
  assert.equal(restoreDraft(ws, { ...ws.trash[0], adjacent: undefined }, { id: 'b', now: AT }).ops[0].why.includes('无法还原'), true, 'saved before the place was recorded');
  const stamped = stampChangeSet(ws, cs);
  assert.deepEqual(validate(ws, stamped).ops.map(o => o.status), ['ok']);
  const back = land(ws, stamped, 6);
  assert.equal(back.files.get(S).endsWith('2. Brief.\n3. Third step, not a shortcut.\n'), true);
  assert.equal(undo(back, 'h6', { today: '2026-01-07' }).files.get(S), ws.files.get(S));
});

test('when the unit before it is gone too, it comes back at the end of its section', () => {
  const ws = land(demo(), retire('d.skill/steps#2', 'd.skill/steps#3'), 2);
  const third = ws.trash.find(t => t.sid === 'd.skill/steps#3');
  assert.deepEqual([third.after, third.parent], ['d.skill/steps#2', 'd.skill/steps']);
  const cs = restore(ws, third);
  assert.equal(cs.ops[0].parent, 'd.skill/steps');
  assert.equal(cs.ops[0].why, '2026-01-02 落地时被删掉。原来的位置已经无法还原，放在「Steps」的末尾；位置不对的话，落地后再提一条建议挪动它。');
  assert.deepEqual(validate(ws, cs).ops.map(o => o.status), ['ok']);
  assert.equal(land(ws, cs, 3).files.get(S).endsWith('1. Read `references/limits.md` first.\n3. Third step, not a shortcut.\n'), true);
});

test('when its section is gone, or nothing says where it was, it comes back at the top level of its file', () => {
  const ws = land(demo(), retire('d.skill/steps'), 2);
  const old = { sid: 'd.skill/steps#3', path: S, text: '3. Third step, not a shortcut.', date: '2026-01-02', by: 'cs0', entry: 'h0' };   // saved before P4: no place recorded
  for (const item of [old, { ...old, after: 'd.skill/steps#2', parent: 'd.skill/steps' }]) {
    const cs = restore(ws, item);
    assert.equal(cs.ops[0].parent, 'd');
    assert.deepEqual(validate(ws, cs).ops.map(o => o.status), ['ok']);
  }
  assert.equal(land(ws, restore(ws, old), 3).files.get(S).includes('Intro.\n\n3. Third step, not a shortcut.\n'), true);
});

test('a removed section comes back whole, under what held it', () => {
  const ws = land(demo(), retire('d.skill/steps'), 2);
  const item = ws.trash[0];
  assert.deepEqual([item.sid, item.after, item.parent], ['d.skill/steps', 'd.skill/fixed', 'd']);
  const cs = restore(ws, item);
  assert.deepEqual([cs.ops[0].parent, cs.ops[0].new_text.startsWith('## Steps\n')], ['d', true]);    // never inside the section that came before it
  assert.match(cs.ops[0].why, /原来的位置已经无法还原，放在「demo」里现有小节之前/);
  assert.equal(restoreDraft(demo(), { ...item, after: 'd.skill/steps#1', parent: 'd' }, { id: 'b', now: AT }).ops[0].parent, 'd');   // nor after a unit inside another section
  assert.deepEqual(validate(ws, cs).ops.map(o => o.status), ['ok']);
  const back = land(ws, cs, 3);
  assert.equal(back.files.get(S).includes('## Steps\n\n1. Read `references/limits.md` first.\n2. Keep it short.\n3. Third step, not a shortcut.\n'), true);
  assert.equal([...back.byId.values()].filter(n => n.file === S && n.kind === 'rule').length, 3);
  assert.equal(back.files.get(S).includes('## Fixed\n\n1. Never do X.\n'), true);
});

test('a unit never comes back after a unit that now lives in another file, and not at all when its file is gone', () => {
  const ws = landedDemo();
  const item = { ...ws.trash[0], after: 'd.limits#1' };
  assert.equal(restoreDraft(ws, item, { id: 'b', now: AT }).ops[0].parent, 'd.skill/steps');
  const files = demoFiles(); files.delete('demo/references/log.md');
  const without = openWorkspace({ files, config: demoConfig(), today: '2026-01-01' });
  assert.equal(restoreDraft(without, { sid: 'd.log#1', path: 'demo/references/log.md', text: '- entry one', date: '2026-01-01', by: 'x', entry: 'h9' }, { id: 'b', now: AT }), null);
});

test('the trash lists what was removed, newest first, with the suggestion that removed it', () => {
  const ws = landedDemo();
  assert.deepEqual(trashList(ws), [{ key: 'h1:d.skill/steps#3', sid: 'd.skill/steps#3', path: S, text: '3. Third step, not a shortcut.', date: '2026-01-02', suggestion: 'a suggestion', canRestore: true }]);
  assert.deepEqual(trashList(undo(ws, 'h1', { today: '2026-01-03' })), []);
  assert.deepEqual(trashList(ws, { restored: ['h1:d.skill/steps#3'] }), []);                       // brought back already
  const odd = { ...ws, trash: [null, 'x', { sid: 5, path: S, text: 'a' }, { sid: 'a#1', path: S, text: '' }, { sid: 'a#2', path: S }, ...ws.trash] };   // a bundle can carry anything
  assert.deepEqual(trashList(odd).map(t => t.key), ['h1:d.skill/steps#3']);
  assert.equal(restoreDraft(ws, { sid: 'a#1', path: S, text: 7 }, { id: 'b', now: AT }), null);
  assert.equal(restoreDraft(ws, { ...ws.trash[0], after: { id: 1 }, parent: ['x'] }, { id: 'b', now: AT }).ops[0].parent, 'd');
  const gone = { ...ws, trash: [...ws.trash, { sid: 'x#1', path: 'demo/nowhere.md', text: 'lost', date: '2026-01-04', by: 'cs9', entry: 'h9' }] };
  assert.deepEqual(trashList(gone).map(t => [t.key, t.suggestion, t.canRestore]), [['h9:x#1', '', false], ['h1:d.skill/steps#3', 'a suggestion', true]]);
});

test('review fix: a piece counts as brought back only while the landed list still holds its add', async () => {
  const { restoredKeys } = await import('../app/trash.js');
  const ws = landedDemo(), item = ws.trash[0], key = 'h1:d.skill/steps#3';
  const cs = stampChangeSet(ws, restoreDraft(ws, item, { id: 'cs-t1-back', now: AT }));
  const withDraft = { ...ws, changeSets: [...ws.changeSets, cs] };
  const thread = { id: 't1', restores: key, csId: 'cs-t1-back', state: 'open' };
  assert.deepEqual(restoredKeys(withDraft, [thread]), [], 'a draft restores nothing yet');
  const landed = applyChangeSet(withDraft, 'cs-t1-back', { decisions: { op1: 'accept' }, today: '2026-01-06', entryId: 'h6' });
  assert.deepEqual(restoredKeys(landed, [{ ...thread, state: 'landed' }]), [key]);
  assert.deepEqual(trashList(landed, { restored: restoredKeys(landed, [{ ...thread, state: 'landed' }]) }), []);
  // a thread that claims the piece but whose landed list added something else has restored nothing
  const other = { ...landed, changeSets: landed.changeSets.map(c => (c.id === 'cs-t1-back' ? { ...c, ops: [{ ...c.ops[0], new_text: '3. Something else entirely.' }] } : c)) };
  assert.deepEqual(restoredKeys(other, [{ ...thread, state: 'landed' }]), []);
  assert.deepEqual(restoredKeys(landed, [{ ...thread, state: 'landed', csId: 'cs-nowhere' }, { state: 'landed' }, null]), []);
  assert.deepEqual(restoredKeys(undo(landed, 'h6', { today: '2026-01-07' }), [{ ...thread, state: 'open' }]), []);
});
