import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { handoffText, withHandoff, handoffState, canHandOff, handoffFilename, turnsOf } from '../app/handoff.js';
import { newThread, addUserTurn, addAssistantTurn } from '../app/threads.js';
import { toDocs, fromDocs } from '../app/storage.js';
import { importBundle } from '../core/bundle.js';
import { instructions } from '../app/prompt.js';
import { bigWorkspace } from './helpers/big.js';

const example = () => importBundle(readFileSync(new URL('../app/example.json', import.meta.url), 'utf8'), { today: '2026-01-01' });
const SUGGESTION = { id: 's1', text: '把第 5 步和第 6 步合成一步', at: '2026-01-01T00:00:00Z' };
const thread = () => newThread(SUGGESTION);

test('with the skill the text is two lines; without it, it carries the rules, the reply format and the skill itself', () => {
  const ws = example(), t = thread();
  const short = handoffText({ withSkill: true, ws, thread: t });
  assert.ok(short.split('\n').filter(Boolean).length <= 2 && short.includes('skill-manager') && short.length < 200, short);
  const long = handoffText({ withSkill: false, ws, thread: t });
  const page = instructions(ws, 'full', 'suggestion');
  assert.ok(long.includes(page.slice(page.indexOf('Edits are ops on single units.'), page.indexOf('Everything between <skills>')).trim()));
  assert.ok(long.includes('[reading-notes.skill/steps#5]') && long.includes(ws.byId.get('reading-notes.skill/steps#5').text));
  assert.ok(long.includes(SUGGESTION.text));
  assert.match(long.split('\n')[0], /[一-鿿]/, 'it opens in the person\'s language');
  assert.match(long, /only (with )?(a |one )?JSON object/i);
  // a follow-up carries the conversation
  const later = addUserTurn(addAssistantTurn(t, { text: '哪一步保留编号？', at: 'x', ask: ['哪一步保留编号？'] }), '保留第 5 步', 'y');
  assert.ok(handoffText({ withSkill: false, ws, thread: later }).includes('保留第 5 步'));
});

test('a skill too large to paste has no text without the skill', () => {
  assert.equal(handoffText({ withSkill: false, ws: bigWorkspace(), thread: thread() }), null);
  assert.ok(handoffText({ withSkill: true, ws: bigWorkspace(), thread: thread() }));
});

test('only an open suggestion thread can be handed off', () => {
  const t = thread();
  assert.equal(canHandOff(t), true);
  for (const other of [{ ...t, kind: 'tidy' }, { ...t, kind: 'candidate' }, { ...t, restores: 'h1:x#1' }, { ...t, state: 'landed' }, { ...t, state: 'dropped' }, null]) assert.equal(canHandOff(other), false);
});

test('a thread remembers its handoffs, also across a save', () => {
  const ws = example();
  let t = thread();
  assert.equal(handoffState(t), null);
  t = withHandoff(t, { id: 'h0a1b2c3d', at: '2026-01-02T00:00:00Z' });
  t = withHandoff(t, { id: 'h11112222', at: '2026-01-03T00:00:00Z' });
  assert.deepEqual(handoffState(t), { id: 'h11112222', at: '2026-01-03T00:00:00Z', answered: false, count: 2 });
  const session = { ws, source: 'own', suggestions: [SUGGESTION], guideDone: true, threads: [t], candidates: [] };
  const back = fromDocs(toDocs(session, { savedAt: '2026-01-04T00:00:00Z' }), { today: '2026-01-04' });
  assert.deepEqual(handoffState(back.threads[0]), { id: 'h11112222', at: '2026-01-03T00:00:00Z', answered: false, count: 2 });
  // a thread saved before handoffs existed, or with a damaged list, has none
  assert.equal(handoffState({ ...t, handoffs: undefined }), null);
  assert.equal(handoffState({ ...t, handoffs: [null, { id: 5 }, 'x'] }), null);
});

test('the file is named after the skill and the handoff, and the turns that travel are the words only', () => {
  const ws = example();
  assert.equal(handoffFilename(ws, 'h0a1b2c3d'), 'reading-notes-0a1b.handoff.json');
  const t = { ...addAssistantTurn(thread(), { text: '改好了', at: 'x', csId: 'cs1', ms: 5 }), turns: [...addAssistantTurn(thread(), { text: '改好了', at: 'x', csId: 'cs1', ms: 5 }).turns, { role: 'assistant', error: 'failed', at: 'y' }, { role: 'assistant', text: '', at: 'z' }] };
  assert.deepEqual(turnsOf(t), [{ role: 'user', text: SUGGESTION.text }, { role: 'assistant', text: '改好了' }]);
});

// ---- taking an answer back ----
test('an answer goes to the thread whose handoff it names; a pasted reply to the thread the person is in', async () => {
  const { takeFor, withAnswer } = await import('../app/handoff.js');
  const a = withHandoff({ ...thread(), id: 'ta' }, { id: 'haaaaaaaa', at: 'T1' });
  const b = withHandoff(withHandoff({ ...thread(), id: 'tb' }, { id: 'hbbbbbbb1', at: 'T2' }), { id: 'hbbbbbbb2', at: 'T3' });
  const plain = { ...thread(), id: 'tc' };
  const threads = [a, b, plain];
  const reply = { say: 'x', ops: [] };
  assert.deepEqual(takeFor(threads, { handoffId: 'haaaaaaaa', reply }, 'tb'), { thread: a, handoffId: 'haaaaaaaa' });
  assert.deepEqual(takeFor(threads, { handoffId: 'hbbbbbbb1', reply }, null), { problem: 'superseded' }, 'the thread was handed off again: the answer to the earlier handoff was written for a conversation that has moved on');
  assert.deepEqual(takeFor(threads, { handoffId: 'hbbbbbbb2', reply }, null), { thread: b, handoffId: 'hbbbbbbb2' });
  assert.deepEqual(takeFor(threads, { handoffId: null, reply }, 'tb'), { thread: b, handoffId: 'hbbbbbbb2' }, 'a pasted reply answers the latest handoff');
  assert.deepEqual(takeFor(threads, { handoffId: 'hzzzzzzzz', reply }, 'ta'), { problem: 'unknown_handoff' });
  assert.deepEqual(takeFor(threads, { handoffId: null, reply }, 'tc'), { problem: 'no_open_handoff' });
  assert.deepEqual(takeFor(threads, { handoffId: null, reply }, null), { problem: 'no_open_handoff' });
  for (const state of ['landed', 'dropped', 'exported']) assert.deepEqual(takeFor([{ ...a, state }], { handoffId: 'haaaaaaaa', reply }, 'ta'), { problem: 'thread_closed' }, state);
  const taken = withAnswer(a, 'haaaaaaaa', 'T9');
  assert.deepEqual(handoffState(taken), { id: 'haaaaaaaa', at: 'T1', answered: true, count: 1 });
  assert.deepEqual(takeFor([taken], { handoffId: 'haaaaaaaa', reply }, 'ta'), { problem: 'already_taken' });
  assert.deepEqual(takeFor([taken], { handoffId: null, reply }, 'ta'), { problem: 'no_open_handoff' });
  // threads Claude started, and restores, never take one
  assert.deepEqual(takeFor([{ ...a, kind: 'tidy' }], { handoffId: 'haaaaaaaa', reply }, 'ta'), { problem: 'unknown_handoff' });
  assert.deepEqual(takeFor([{ ...a, restores: 'h1:x' }], { handoffId: 'haaaaaaaa', reply }, 'ta'), { problem: 'unknown_handoff' });
});

test('only the latest handoff keeps its prints, so a thread does not grow with every handoff', async () => {
  let t = withHandoff(thread(), { id: 'h1', at: 'T1', prints: { a: 'x' } });
  t = withHandoff(t, { id: 'h2', at: 'T2', prints: { a: 'y' } });
  assert.deepEqual(t.handoffs, [{ id: 'h1', at: 'T1' }, { id: 'h2', at: 'T2', prints: { a: 'y' } }]);
});

test('review: every problem takeFor can name has a sentence in the page', async () => {
  const { T } = await import('../app/text.js');
  for (const k of ['unknown_handoff', 'thread_closed', 'already_taken', 'no_open_handoff', 'superseded']) assert.ok(typeof T.handoff.problems[k] === 'string' && T.handoff.problems[k].length > 8, k);
});
