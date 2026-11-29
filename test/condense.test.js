import test from 'node:test';
import assert from 'node:assert/strict';
import { validate, stampChangeSet, checkEvidence } from '../core/validate.js';
import { applyChangeSet, undo } from '../core/apply.js';
import { openWorkspace } from '../core/workspace.js';
import { demo } from './helpers/sessions.js';
import { csOf, aiOf, rw, add, merge, row, ev } from './helpers/cs.js';

const roomy = () => { const ws = demo(); return openWorkspace({ ...ws, config: { ...ws.config, budgets: [{ ...ws.config.budgets[0], cap: 200 }] } }); };
const S2 = 'd.skill/steps#2', S3 = 'd.skill/steps#3';
const MERGED = '2. Keep it short, and take no shortcut.';
const TABLE = [row(S2, 'keep it short', 'Keep it short'), row(S3, 'no shortcuts', 'take no shortcut')];
const one = (ws, cs, i = 0) => { const v = validate(ws, cs); return [v.ops[i].status, v.ops[i].issues.map(x => x.code)]; };

test('an add without a reason is void; with one it is ok and noted as new', () => {
  const ws = roomy();
  assert.deepEqual(one(ws, csOf([{ op: 'add', parent: S3, new_text: '4. More.' }])), ['void', ['missing_reason']]);
  assert.deepEqual(one(ws, csOf([{ op: 'add', parent: S3, new_text: '4. More.', why_new: '   ' }])), ['void', ['missing_reason']]);
  const v = validate(ws, csOf([add(S3, '4. More.')]));
  assert.deepEqual([v.ops[0].status, v.ops[0].notes], ['ok', ['new_unit']]);
});

test('a merge without a table is void', () => {
  const ws = roomy();
  assert.deepEqual(one(ws, csOf([{ op: 'merge', target: S3, into: S2, new_text: MERGED }])), ['void', ['missing_coverage']]);
  assert.deepEqual(one(ws, csOf([merge(S3, S2, MERGED, [])])), ['void', ['missing_coverage']]);
  assert.deepEqual(one(ws, csOf([merge(S3, S2, MERGED, [row(S2, '', 'Keep it short'), row(S3, 'x', 'take no shortcut')])])), ['void', ['missing_coverage']]);
  assert.deepEqual(one(ws, csOf([merge(S3, S2, MERGED, TABLE)])), ['ok', []]);
});

test('a merge whose table quotes words that are not in the new text is void', () => {
  const ws = roomy();
  assert.deepEqual(one(ws, csOf([merge(S3, S2, MERGED, [TABLE[0], row(S3, 'no shortcuts', 'never cut corners')])])), ['void', ['coverage_not_in_text']]);
  const spaced = [row(S2, 'short', 'Keep  it\n short'), TABLE[1]];
  assert.deepEqual(one(ws, csOf([merge(S3, S2, MERGED, spaced)])), ['ok', []], 'whitespace differences do not count');
});

test('a merge whose table leaves one of the two units unmentioned is void; naming it under dropped is enough', () => {
  const ws = roomy();
  assert.deepEqual(one(ws, csOf([merge(S3, S2, MERGED, [TABLE[0]])])), ['void', ['missing_coverage']]);
  const withDropped = merge(S3, S2, '2. Keep it short.', [TABLE[0]], [{ from: S3, said: 'not a shortcut', why: 'covered by the fixed rule' }]);
  assert.deepEqual(one(ws, csOf([withDropped])), ['ok', []]);
  assert.deepEqual(one(ws, csOf([merge(S3, S2, '2. Keep it short.', [TABLE[0]], [{ from: S3, said: 'x', why: '' }])])), ['void', ['missing_coverage']], 'a dropped point needs its reason');
});

test('a row naming a unit outside the merge is void', () => {
  const ws = roomy();
  assert.deepEqual(one(ws, csOf([merge(S3, S2, MERGED, [...TABLE, row('d.skill/steps#1', 'read first', 'Keep it short')])])), ['void', ['coverage_wrong_unit']]);
  assert.deepEqual(one(ws, csOf([merge(S3, S2, MERGED, [...TABLE, row('d.nowhere', 'x', 'Keep it short')])])), ['void', ['coverage_wrong_unit']]);
});

test('wrong types and 500 rows do not throw', () => {
  const ws = roomy();
  const odd = [null, 7, 'text', [], { from: 3, said: {}, now: [] }, { from: S2 }];
  assert.deepEqual(one(ws, csOf([{ op: 'merge', target: S3, into: S2, new_text: MERGED, coverage: odd, dropped: 'no', evidence: 'x', loosens: 'yes' }]))[0], 'void');
  const many = Array.from({ length: 500 }, (_, i) => (i % 2 ? TABLE[0] : TABLE[1]));
  assert.deepEqual(one(ws, csOf([merge(S3, S2, MERGED, many)])), ['ok', []]);
  const kept = csOf([merge(S3, S2, MERGED, many)]).ops[0].coverage;
  assert.ok(kept.length <= 200 && kept.every(r => typeof r.from === 'string' && typeof r.said === 'string' && typeof r.now === 'string'));
  assert.equal(csOf([merge(S3, S2, MERGED, [row(S2, 'x'.repeat(5000), 'Keep it short')])]).ops[0].coverage[0].said.length, 2000);
});

test('loosens is a note, not a block, on a human list', () => {
  const ws = roomy();
  const v = validate(ws, csOf([{ ...rw(S2, '2. Keep it fairly short.'), loosens: true }]));
  assert.deepEqual([v.ops[0].status, v.ops[0].notes], ['ok', ['loosens']]);
  assert.deepEqual(validate(ws, csOf([rw(S2, '2. Brief.')])).ops[0].notes, []);
});

test('an AI list may not add, touch protected or guarded text, loosen, or come without evidence', () => {
  const ws = roomy();
  assert.deepEqual(one(ws, aiOf([{ ...add(S3, '4. More.'), evidence: ev('long', S3) }])), ['void', ['ai_add']]);
  assert.deepEqual(one(ws, aiOf([{ ...rw('d.skill/fixed', '1. Sometimes do X.'), evidence: ev('long', 'd.skill/fixed') }])), ['void', ['ai_protected']]);
  assert.deepEqual(one(ws, aiOf([{ ...rw('d.limits#1', '- Max items: 4.'), evidence: ev('long', 'd.limits#1') }])), ['void', ['ai_protected']]);
  assert.deepEqual(one(ws, aiOf([{ ...rw(S2, '2. Brief.'), evidence: ev('long', S2), loosens: true }])), ['void', ['ai_loosens']]);
  assert.deepEqual(one(ws, aiOf([rw(S2, '2. Brief.')])), ['void', ['ai_no_evidence']]);
  assert.deepEqual(one(ws, aiOf([{ ...rw(S2, '2. Brief.'), evidence: ev('long', S2) }])), ['ok', []]);
  // the same ops from a person are ordinary
  assert.equal(one(ws, csOf([rw('d.skill/fixed', '1. Sometimes do X.')]))[0], 'held');
});

test('AI evidence must name existing units and cover the units the op edits', () => {
  const ws = roomy();
  const with_ = e => aiOf([{ ...rw(S2, '2. Brief.'), evidence: e }]);
  assert.deepEqual(one(ws, with_(ev('hunch', S2))), ['void', ['ai_bad_evidence']]);
  assert.deepEqual(one(ws, with_(ev('similar', S2, 'd.nowhere'))), ['void', ['ai_bad_evidence']]);
  assert.deepEqual(one(ws, with_(ev('similar', S3))), ['void', ['ai_bad_evidence']], 'the edited unit is not in the evidence');
  assert.deepEqual(one(ws, with_({ type: 'similar', units: [] })), ['void', ['ai_no_evidence']]);
  assert.deepEqual(one(ws, with_(ev('similar', S2, S3))), ['ok', []]);
  assert.equal(checkEvidence(ws, ev('similar', S2, S3)), null);
  assert.equal(checkEvidence(ws, ev('similar', 'd.nowhere')), 'ai_bad_evidence');
  assert.equal(checkEvidence(ws, null), 'ai_no_evidence');
  assert.equal(checkEvidence(ws, ev('similar', S3), [S2]), 'ai_bad_evidence');
});

test('an AI list that makes any group larger cannot land, even under the cap', () => {
  const ws = roomy();
  const longer = aiOf([{ ...rw(S2, '2. Keep it short and sweet and tidy.'), evidence: ev('long', S2) }]);
  const v = validate(ws, longer, { decisions: { op1: 'accept' } });
  assert.equal(v.ops[0].status, 'ok');
  assert.ok(v.budgets[0].after <= v.budgets[0].cap && v.budgets[0].delta > 0);
  assert.deepEqual([v.canLand, v.reasons], [false, ['ai_net_increase:skill']]);
  assert.equal(validate(ws, csOf([rw(S2, '2. Keep it short and sweet and tidy.')]), { decisions: { op1: 'accept' } }).canLand, true, 'a person may grow the skill');
});

test('an AI merge with a table and evidence that shrinks the skill lands and undoes byte for byte', () => {
  const ws0 = roomy();
  const cs = stampChangeSet(ws0, aiOf([{ ...merge(S3, S2, MERGED, TABLE), evidence: ev('same_meaning', S2, S3) }]));
  const ws = { ...ws0, changeSets: [cs] };
  const v = validate(ws, cs, { decisions: { op1: 'accept' } });
  assert.deepEqual([v.canLand, v.reasons, v.budgets[0].delta < 0], [true, [], true]);
  const landed = applyChangeSet(ws, 'ai1', { decisions: { op1: 'accept' }, today: '2026-01-02' });
  assert.equal(landed.history[0].source, 'ai');
  assert.ok(landed.files.get('demo/SKILL.md').includes(MERGED));
  assert.deepEqual([...undo(landed, landed.history[0].id, { today: '2026-01-03' }).files], [...ws0.files]);
});
