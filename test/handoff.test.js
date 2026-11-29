import test from 'node:test';
import assert from 'node:assert/strict';
import { makeHandoff, readHandoff, attachAnswer, takeAnswer, HANDOFF_FORMAT, ANSWER_FORMAT } from '../core/handoff.js';
import { BundleError, importBundle } from '../core/bundle.js';
import { landedDemo } from './helpers/sessions.js';

const AT = '2026-01-05T00:00:00Z';
const SUGGESTION = { id: 's1', text: 'Make step 1 shorter.\nAnd say why.' };
const TURNS = [{ role: 'user', text: SUGGESTION.text }, { role: 'assistant', text: 'Which part?', secret: 'x' }, { role: 'system', text: 'no' }, { role: 'user', text: 'The first clause.' }];
const REPLY = { say: 'Shortened.', ops: [{ op: 'rewrite', target: 'd.skill/steps#1', new_text: '1. Read the limits.', why: 'shorter' }] };
const handoff = (extra = {}) => makeHandoff(landedDemo(), { id: 'h0a1b2c3d', suggestion: SUGGESTION, turns: TURNS, draftId: 'cs2', now: AT, tool: 'test', ...extra });
const ids = ws => [...ws.byId.keys()];

test('a handoff carries the files, the registry, the suggestion and the turns, and nothing else of the session', () => {
  const ws = landedDemo();
  const b = JSON.parse(handoff());
  assert.deepEqual(b.handoff, { format: HANDOFF_FORMAT, id: 'h0a1b2c3d', made: AT, tool: 'test', suggestion: SUGGESTION,
    turns: [{ role: 'user', text: SUGGESTION.text }, { role: 'assistant', text: 'Which part?' }, { role: 'user', text: 'The first clause.' }], draft: 'cs2' });
  assert.deepEqual([b.history, b.trash, b.changeSets.map(c => c.id)], [[], [], ['cs2']]);
  assert.deepEqual(Object.keys(b.files).sort(), [...ws.files.keys()].sort());
  assert.deepEqual(b.registry, ws.registry);
  // without a draft, no change set travels
  assert.deepEqual(JSON.parse(handoff({ draftId: null })).changeSets, []);
  assert.deepEqual(JSON.parse(handoff({ draftId: 'no-such' })).handoff.draft, null);
});

test('it reopens to the same unit ids, with the handoff beside the workspace', () => {
  const { ws, handoff: h } = readHandoff(handoff(), { today: '2026-01-06' });
  assert.deepEqual(ids(ws), ids(landedDemo()));
  assert.deepEqual([h.id, h.suggestion.text, h.turns.length, h.draft], ['h0a1b2c3d', SUGGESTION.text, 3, 'cs2']);
  assert.equal(importBundle(handoff()).files.size, ws.files.size, 'a handoff is still a bundle');
});

test('a file that is not a handoff is refused with a sentence', () => {
  const plain = JSON.stringify({ ...JSON.parse(handoff()), handoff: undefined });
  for (const [text, why] of [['{', /not JSON/], ['{"a":1}', /not a bundle/], [plain, /no handoff/]]) {
    assert.throws(() => readHandoff(text), e => e instanceof BundleError && why.test(e.message), String(why));
  }
  for (const bad of [{ id: 7 }, { format: 'other', id: 'h1', suggestion: SUGGESTION }, { format: HANDOFF_FORMAT, id: 'h1' }, { format: HANDOFF_FORMAT, id: 'h1', suggestion: { id: 's', text: 5 } }, 'x', null]) {
    const text = JSON.stringify({ ...JSON.parse(handoff()), handoff: bad });
    assert.throws(() => readHandoff(text), e => e instanceof BundleError, JSON.stringify(bad));
  }
});

test('an answer rides in the same file and is read back untouched', () => {
  const answered = attachAnswer(handoff(), REPLY, { now: AT, tool: 'cli' });
  const b = JSON.parse(answered);
  assert.deepEqual(b.answer, { format: ANSWER_FORMAT, handoff: 'h0a1b2c3d', made: AT, tool: 'cli', reply: REPLY });
  assert.deepEqual(b.files, JSON.parse(handoff()).files);
  assert.deepEqual(takeAnswer(answered), { handoffId: 'h0a1b2c3d', reply: REPLY });
  assert.throws(() => attachAnswer(handoff(), 'text', { now: AT }), e => e instanceof BundleError);
  assert.throws(() => attachAnswer(handoff(), [REPLY], { now: AT }), e => e instanceof BundleError);
  assert.throws(() => attachAnswer('{"a":1}', REPLY, { now: AT }), e => e instanceof BundleError);
});

test('takeAnswer reads a bundle with an answer, a bare answer and a pasted reply', () => {
  const bare = JSON.stringify({ format: ANSWER_FORMAT, handoff: 'h0a1b2c3d', made: AT, tool: null, reply: REPLY });
  assert.deepEqual(takeAnswer(bare), { handoffId: 'h0a1b2c3d', reply: REPLY });
  assert.deepEqual(takeAnswer('Here is my answer:\n```json\n' + JSON.stringify(REPLY) + '\n```'), { handoffId: null, reply: REPLY });
  assert.deepEqual(takeAnswer(JSON.stringify(REPLY)), { handoffId: null, reply: REPLY });
});

test('takeAnswer refuses what is not an answer, each with a sentence', () => {
  const noReply = JSON.stringify({ format: ANSWER_FORMAT, handoff: 'h1', reply: 'text' });
  const noHandoff = JSON.stringify({ format: ANSWER_FORMAT, reply: REPLY });
  for (const [text, why] of [[handoff(), /no answer/], [noReply, /no reply/], [noHandoff, /which handoff/], ['just some prose', /no answer/], ['', /no answer/], [7, /not text/], ['{"say":"cut","ops":[', /cut off/]]) {
    assert.throws(() => takeAnswer(text), e => e instanceof BundleError && why.test(e.message), String(why));
  }
  assert.throws(() => takeAnswer('x'.repeat(20_000_001)), e => e instanceof BundleError && /too large/.test(e.message));
  assert.throws(() => takeAnswer(JSON.stringify(REPLY), { maxBytes: 10 }), e => e instanceof BundleError && /too large/.test(e.message));
});

test('nothing in an answer but its handoff and its reply is returned, and the bundle around it is never opened', () => {
  const b = JSON.parse(attachAnswer(handoff(), REPLY, { now: AT }));
  b.answer.source = 'human'; b.answer.status = 'landed'; b.answer.decisions = { op1: 'accept' };
  b.files = { '../../etc/passwd': { text: 'x' } };                       // importBundle would refuse this
  b.config = { guarded: ['(a+)+$'] };
  assert.deepEqual(takeAnswer(JSON.stringify(b)), { handoffId: 'h0a1b2c3d', reply: REPLY });
});
