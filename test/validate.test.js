import test from 'node:test';
import assert from 'node:assert/strict';
import { validate } from '../core/validate.js';
import { openWorkspace } from '../core/workspace.js';
import { demoFiles, demoConfig } from './helpers/demo.js';
import { csOf, rw } from './helpers/cs.js';

const ws = openWorkspace({ files: demoFiles(), config: demoConfig(), today: '2026-01-01' });
const v = (ops, extra = {}, opts) => validate(ws, csOf(ops, 'cs1', extra), opts);
const first = x => [x.ops[0].status, x.ops[0].issues.map(i => i.code)];
const LONG = '2. Keep it short and also add five more words.';

test('an invented ID voids the op and is listed, wherever it appears', () => {
  const x = v([rw('d.skill/nope', 'x')], { check: ['d.skill/ghost', 'd.skill/steps#1@text'], blocked: [{ target: 'd.limits#9', why: 'w' }] });
  assert.deepEqual(first(x), ['void', ['unknown_id']]);
  assert.deepEqual(x.invalidIds, ['d.limits#9', 'd.skill/ghost', 'd.skill/nope']);
  assert.deepEqual([x.canLand, x.reasons], [false, ['nothing_to_land']]);
});

test('protected text is held, whoever asks', () => {
  assert.deepEqual(first(v([rw('d.skill/fixed', '1. Sometimes do X.')])), ['held', ['protected']]);
  assert.deepEqual(first(validate(ws, csOf([rw('d.skill/fixed', '1. Sometimes do X.')]), { ownerOk: ['op1'] })), ['held', ['protected']]);
  assert.deepEqual(first(v([{ op: 'add', why_new: 'nothing existing covers it', parent: 'd.skill/fixed', new_text: '2. Also never do Z.' }])), ['held', ['protected']]);
  assert.deepEqual(first(v([{ op: 'rename_term', from: 'X', to: 'Y' }])), ['held', ['protected']]);
});

test('guarded files wait for the owner', () => {
  assert.deepEqual(first(v([rw('d.limits#1', '- Max items: 9.')])), ['held', ['guarded']]);
  const ok = validate(ws, csOf([rw('d.limits#1', '- Max items: 9.')]), { ownerOk: ['op1'] });
  assert.deepEqual([ok.ops[0].status, ok.counted, ok.canLand], ['ok', ['op1'], true]);
  assert.deepEqual(first(v([{ op: 'add', why_new: 'nothing existing covers it', parent: 'd.limits#2', new_text: '- Max depth: 3.' }])), ['held', ['guarded']]);
});

test('records, unknown ops, missing text and whole-file targets are void', () => {
  assert.deepEqual(first(v([rw('d.log#1', '- changed')])), ['void', ['record_target']]);
  assert.deepEqual(first(v([{ op: 'add', why_new: 'nothing existing covers it', parent: 'd.log#1', new_text: '- more' }])), ['void', ['record_target']]);
  assert.deepEqual(first(v([{ op: 'explode', target: 'd.skill/steps#2' }])), ['void', ['unknown_op']]);
  assert.deepEqual(first(v([{ op: 'rewrite', target: 'd.skill/steps#2' }])), ['void', ['missing_text']]);
  assert.deepEqual(first(v([{ op: 'rewrite', target: 'd.skill/steps#2', new_text: '  \n ' }])), ['void', ['missing_text']]);
  assert.deepEqual(first(v([{ op: 'rename_term', from: 'short' }])), ['void', ['missing_text']]);
  assert.deepEqual(first(v([{ op: 'retire', target: 'd.limits' }])), ['void', ['unsupported_target']]);
  assert.deepEqual(first(v([rw('d.skill/steps', 'a whole section')])), ['void', ['unsupported_target']]);
  assert.deepEqual(first(v([{ op: 'retire', target: 'd.skill#description' }])), ['void', ['unsupported_target']]);
  assert.deepEqual(first(v([{ op: 'retire' }])), ['void', ['unknown_id']]);
});

test('a budget pushed over its cap blocks landing unless the set pays for itself', () => {
  let x = v([rw('d.skill/steps#2', LONG)]);
  assert.deepEqual(x.budgets, [{ key: 'skill', label: 'SKILL.md', cap: 27, before: 25, after: 31, delta: 6, over: true, blocked: true }]);
  assert.deepEqual([x.canLand, x.reasons], [false, ['over_budget:skill']]);
  x = v([rw('d.skill/steps#2', LONG), { op: 'retire', target: 'd.skill/steps#3' }]);
  assert.deepEqual([x.budgets[0].after, x.budgets[0].blocked, x.canLand, x.reasons], [25, false, true, []]);
});

test('a group already over its cap may shrink but not grow', () => {
  const tight = openWorkspace({ files: demoFiles(), config: { ...demoConfig(), budgets: [{ key: 'skill', label: 'SKILL.md', match: '^demo/SKILL\\.md$', cap: 20 }] }, today: '2026-01-01' });
  const shrink = validate(tight, csOf([{ op: 'retire', target: 'd.skill/steps#3' }]));
  assert.deepEqual([shrink.budgets[0].after, shrink.budgets[0].over, shrink.budgets[0].blocked, shrink.canLand], [19, false, false, true]);
  const stillOver = validate(tight, csOf([rw('d.skill/steps#3', '3. Third step.')]));
  assert.deepEqual([stillOver.budgets[0].after, stillOver.budgets[0].over, stillOver.budgets[0].blocked, stillOver.canLand], [22, true, false, true]);
  const grow = validate(tight, csOf([rw('d.skill/steps#2', LONG)]));
  assert.deepEqual([grow.budgets[0].blocked, grow.canLand], [true, false]);
});

test('only accepted ops count once decisions are given', () => {
  let x = validate(ws, csOf([rw('d.skill/steps#2', LONG)]), { decisions: { op1: 'reject' } });
  assert.deepEqual([x.counted, x.budgets[0].delta, x.canLand, x.reasons], [[], 0, false, ['nothing_to_land']]);
  x = validate(ws, csOf([rw('d.skill/steps#2', LONG), { op: 'retire', target: 'd.skill/steps#3' }]), { decisions: { op2: 'accept' } });
  assert.deepEqual([x.counted, x.budgets[0].delta], [['op2'], -6]);
  x = validate(ws, csOf([rw('d.skill/steps#2', LONG)]), { decisions: {} });
  assert.deepEqual(x.counted, []);
});

test('ripple lists units that point at what changed and were not mentioned', () => {
  let x = v([rw('d.skill/steps#2', '2. Keep it brief.')]);
  assert.deepEqual(x.ripple, [{ unit: 'd.limits#2', to: 'd.skill/steps#2', type: 'constraint' }]);
  assert.deepEqual(v([rw('d.skill/steps#2', '2. Keep it brief.')], { check: ['d.limits#2'] }).ripple, []);
  x = v([rw('d.limits#1', '- Max items: 9.')]);
  assert.deepEqual(x.ripple, []);
});

test('ops that collide: the later one is void', () => {
  let x = v([rw('d.skill/steps#2', 'a'), rw('d.skill/steps#2', 'b'), { op: 'retire', target: 'd.skill/steps#3' }, { op: 'add', why_new: 'nothing existing covers it', parent: 'd.skill/steps#3', new_text: '4. x' }]);
  assert.deepEqual(x.ops.map(o => o.status), ['ok', 'void', 'ok', 'void']);
  assert.deepEqual([x.ops[1].issues[0].code, x.ops[3].issues[0].code], ['conflict', 'conflict']);
  x = v([{ op: 'retire', target: 'd.skill/steps' }, rw('d.skill/steps#1', 'a'), { op: 'add', why_new: 'nothing existing covers it', parent: 'd.skill/steps#2', new_text: 'b' }]);
  assert.deepEqual(x.ops.map(o => [o.status, o.issues.map(i => i.code)]), [['ok', []], ['void', ['conflict']], ['void', ['conflict']]]);
  x = v([rw('d.skill/steps#1', 'a'), { op: 'retire', target: 'd.skill/steps' }]);
  assert.deepEqual(x.ops.map(o => o.status), ['ok', 'void']);
  x = v([{ op: 'merge', target: 'd.skill/steps#3', into: 'd.skill/steps#2', new_text: '2. Both.', coverage: [{ from: 'd.skill/steps#2', said: 'short', now: 'Both' }, { from: 'd.skill/steps#3', said: 'third', now: 'Both' }] }, { op: 'move', target: 'd.skill/steps#3', parent: 'd.skill/steps#1' }]);
  assert.deepEqual(x.ops.map(o => o.status), ['ok', 'void']);
});

test('a rename does not collide with a rewrite of a unit that holds the term', () => {
  const x = v([{ op: 'rename_term', from: 'short', to: 'brief' }, rw('d.skill/steps#2', '2. Keep it brief, always.')]);
  assert.deepEqual(x.ops.map(o => o.status), ['ok', 'ok']);
  assert.deepEqual(x.ops[0].units, ['d.skill/steps#2']);
});

test('validate never throws on a change set it can make no sense of', () => {
  const x = v([{ op: 'move', target: 'd.skill/steps#1' }, { op: 'merge', target: 'd.skill/steps#1' }, {}]);
  assert.deepEqual(x.ops.map(o => o.status), ['void', 'void', 'void']);
  assert.equal(x.canLand, false);
});
