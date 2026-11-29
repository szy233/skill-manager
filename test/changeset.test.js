import test from 'node:test';
import assert from 'node:assert/strict';
import { parseModelReply, normalizeChangeSet, reviveChangeSet, ReplyError } from '../core/changeset.js';
import { meta } from './helpers/cs.js';

test('parseModelReply finds the JSON object inside fences or prose', () => {
  assert.deepEqual(parseModelReply('```json\n{"ops": []}\n```'), { ops: [] });
  assert.deepEqual(parseModelReply('Sure! {"ops": [], "note": "a } in a string"} Hope it helps.'), { ops: [], note: 'a } in a string' });
  assert.deepEqual(parseModelReply('{"a": {"b": "\\"}"}}'), { a: { b: '"}' } });
});

test('parseModelReply throws ReplyError when there is no usable object', () => {
  assert.throws(() => parseModelReply('no json here'), ReplyError);
  assert.throws(() => parseModelReply('{"ops": [ unfinished'), ReplyError);
  assert.throws(() => parseModelReply(''), ReplyError);
  assert.throws(() => parseModelReply(null), ReplyError);
});

test('normalizeChangeSet never throws and coerces wrong types', () => {
  const cs = normalizeChangeSet({ ops: 'none', check: null, blocked: [{ target: 'x' }, 'junk'], handoff: 'yes', for_memory: [{ text: 'likes tea' }, 7] }, meta());
  assert.deepEqual([cs.ops, cs.check, cs.blocked, cs.status, cs.format], [[], [], [{ target: 'x', why: '' }], 'draft', 'skill-bubble/changeset@1']);
  assert.deepEqual(cs.for_memory, [{ text: 'likes tea', why: '' }]);
  assert.deepEqual([cs.id, cs.source, cs.suggestion, cs.created, cs.handoff, cs.understanding, cs.remaining], ['cs1', 'human', 'a suggestion', '2026-01-01T00:00:00Z', false, '', []]);
  for (const junk of [null, undefined, 'text', 42, []]) assert.deepEqual(normalizeChangeSet(junk, meta()).ops, []);
});

test('ops keep only known fields and get ids in order', () => {
  assert.deepEqual(normalizeChangeSet({ ops: [{ op: 'retire', target: 'a', junk: 1 }, 'x', null, { op: 'rewrite', target: 'b', new_text: 't', why: 'w', loosens: true }] }, meta()).ops,
                   [{ id: 'op1', op: 'retire', target: 'a', why: '' }, { id: 'op2', op: 'rewrite', target: 'b', new_text: 't', why: 'w', loosens: true }]);
});

test('reviving a stored change set keeps its op ids and status', () => {
  const once = normalizeChangeSet({ ops: [{ op: 'retire', target: 'a' }] }, meta());
  once.status = 'landed';
  assert.deepEqual(reviveChangeSet(once), once);
  assert.deepEqual(reviveChangeSet({ ops: 'x', status: 'landed' }).status, 'draft');
});
