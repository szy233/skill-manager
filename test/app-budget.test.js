import test from 'node:test';
import assert from 'node:assert/strict';
import { checkCap, withCap } from '../app/budget.js';
import { openWorkspace } from '../core/workspace.js';
import { validate, stampChangeSet } from '../core/validate.js';
import { applyChangeSet, undo } from '../core/apply.js';
import { demoFiles } from './helpers/demo.js';
import { demo } from './helpers/sessions.js';
import { csOf, add } from './helpers/cs.js';

test('a cap is a whole number from 1 to 1,000,000; one below the current size is allowed and said', () => {
  assert.deepEqual(checkCap('900', 796), { ok: true, cap: 900, below: false });
  assert.deepEqual(checkCap(' 1,200 ', 796), { ok: true, cap: 1200, below: false });
  assert.deepEqual(checkCap('700', 796), { ok: true, cap: 700, below: true });
  for (const bad of ['', 'abc', '12.5', '-3', '1e3', '９００']) assert.deepEqual(checkCap(bad, 796), { ok: false, code: 'not_a_number' }, bad);
  assert.deepEqual(checkCap('0', 796), { ok: false, code: 'too_small' });
  assert.deepEqual(checkCap('1000001', 796), { ok: false, code: 'too_large' });
});

test('setting a cap moves only that cap: files, ids, change sets and history stay', () => {
  const ws0 = openWorkspace({ files: demoFiles(), today: '2026-01-01' });               // default config: one group per skill
  const key = ws0.budgets[0].key;
  const cs = stampChangeSet(ws0, csOf([add(ws0.tree.children[0].id + '.skill/steps#3', '4. One more.')], 'c1'));
  const before = { ...ws0, changeSets: [cs] };
  const ws = withCap(before, key, 10);
  assert.deepEqual(ws.budgets, [{ ...ws0.budgets[0], cap: 10 }]);
  assert.deepEqual([...ws.files], [...ws0.files]);
  assert.deepEqual([...ws.byId.keys()], [...ws0.byId.keys()]);
  assert.equal(ws.changeSets, before.changeSets);
  assert.equal(ws0.budgets[0].cap !== 10 && before.budgets[0].cap !== 10, true, 'the workspace given is not touched');
  assert.equal(withCap(before, 'no-such-group', 10), before);
  // the cap is what validate now enforces
  const v = validate(ws, cs, { decisions: { op1: 'accept' } });
  assert.deepEqual([v.canLand, v.reasons], [false, [`over_budget:${key}`]]);
});

test('a cap set by hand survives a landing and its undo', () => {
  const d = demo();
  const ws0 = withCap(d, 'skill', 500);
  const cs = stampChangeSet(ws0, csOf([add('d.skill/steps#3', '4. One more.')], 'c1'));
  const landed = applyChangeSet({ ...ws0, changeSets: [cs] }, 'c1', { decisions: { op1: 'accept' }, today: '2026-01-02' });
  assert.equal(landed.budgets[0].cap, 500);
  assert.equal(undo(landed, landed.history[0].id, { today: '2026-01-03' }).budgets[0].cap, 500);
});

test('with two skills on the default settings, one cap moves and the other group keeps its own', () => {
  const files = new Map();
  for (const [path, text] of demoFiles()) { files.set(path, text); files.set(path.replace(/^demo\//, 'other/'), text.replace('name: demo', 'name: other')); }
  const ws0 = openWorkspace({ files, today: '2026-01-01' });
  assert.equal(ws0.budgets.length, 2);
  const [first, second] = ws0.budgets;
  const ws = withCap(ws0, first.key, 42);
  assert.deepEqual(ws.budgets.map(b => [b.key, b.cap, b.now]), [[first.key, 42, first.now], [second.key, second.cap, second.now]]);
  assert.deepEqual(ws.config.budgets.map(b => b.cap), [42, second.cap]);
});
