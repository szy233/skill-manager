import test from 'node:test';
import assert from 'node:assert/strict';
import { newThread, addUserTurn, addAssistantTurn, carryDecisions, decide, acceptAll, withDraft, withoutDraft, threadStatus } from '../app/threads.js';
import { toDocs, fromDocs } from '../app/storage.js';
import { stampChangeSet, validate } from '../core/validate.js';
import { demo } from './helpers/sessions.js';
import { openWorkspace } from '../core/workspace.js';
import { csOf, rw } from './helpers/cs.js';

const rt = target => ({ op: 'retire', target });
const SUGGESTION = { id: 's1abc', text: '第 2 步写短一点', at: '2026-01-01T00:00:00Z' };

test('a suggestion opens a thread whose first turn is its text', () => {
  const t = newThread(SUGGESTION);
  assert.deepEqual([t.id, t.suggestionId, t.tier, t.state, t.csId], ['ts1abc', 's1abc', 'default', 'open', null]);
  assert.deepEqual(t.turns, [{ role: 'user', text: '第 2 步写短一点', at: '2026-01-01T00:00:00Z' }]);
  assert.deepEqual(t.decisions, {});
  assert.equal(newThread(SUGGESTION, { tier: 'complex' }).tier, 'complex');
});

test('turns are appended without changing the thread passed in', () => {
  const a = newThread(SUGGESTION);
  const b = addAssistantTurn(a, { text: '好的', at: 'T1', csId: 'cs-ts1abc-1', ms: 900, mode: 'full' });
  const c = addUserTurn(b, '范围小一点', 'T2');
  assert.equal(a.turns.length, 1);
  assert.deepEqual(b.turns[1], { role: 'assistant', text: '好的', at: 'T1', csId: 'cs-ts1abc-1', ms: 900, mode: 'full' });
  assert.equal(b.csId, 'cs-ts1abc-1');
  assert.deepEqual(c.turns[2], { role: 'user', text: '范围小一点', at: 'T2' });
  assert.equal(addAssistantTurn(b, { text: '?', at: 'T3', ask: ['几天？'] }).csId, 'cs-ts1abc-1', 'a turn without a draft keeps the current one');
});

test('a revised list keeps decisions for ops that did not change', () => {
  const a = csOf([rw('d.skill/steps#2', 'X'), rt('d.skill/steps#3')]);
  const b = csOf([rt('d.skill/steps#3'), rw('d.skill/steps#2', 'Y')]);
  assert.deepEqual(carryDecisions(a, { op1: 'accept', op2: 'reject' }, b), { op1: 'reject' });
  assert.deepEqual(carryDecisions(null, {}, b), {});
});

test('accept-all takes every ok op and no other', () => {
  const t = decide(decide(newThread(SUGGESTION), 'op3', 'reject'), 'op9', 'accept');
  const verdict = { ops: [{ id: 'op1', status: 'ok' }, { id: 'op2', status: 'void' }, { id: 'op3', status: 'ok' }, { id: 'op4', status: 'held' }] };
  assert.deepEqual(acceptAll(t, verdict).decisions, { op1: 'accept', op3: 'reject', op9: 'accept' });
  assert.deepEqual(decide(t, 'op3', null).decisions, { op9: 'accept' });
});

test("a new draft replaces the thread's old one in the workspace and leaves other change sets alone", () => {
  const ws0 = demo();
  const other = stampChangeSet(ws0, csOf([rw('d.skill/steps#1', '1. Read the limits.')], 'cs-other-1'));
  let t = newThread(SUGGESTION);
  const first = stampChangeSet(ws0, csOf([rw('d.skill/steps#2', '2. Brief.')], 'cs-ts1abc-1'));
  let ws = withDraft(withDraft(ws0, { ...t, csId: null }, other), t, first);
  t = addAssistantTurn(t, { text: 'a', at: 'T', csId: first.id });
  assert.deepEqual(ws.changeSets.map(c => c.id), ['cs-other-1', 'cs-ts1abc-1']);
  const second = stampChangeSet(ws, csOf([rw('d.skill/steps#2', '2. Short.')], 'cs-ts1abc-2'));
  ws = withDraft(ws, t, second);
  assert.deepEqual(ws.changeSets.map(c => c.id), ['cs-other-1', 'cs-ts1abc-2']);
  assert.equal(validate(ws, ws.changeSets[1]).ops[0].status, 'ok');
  assert.deepEqual(withoutDraft(ws, { ...t, csId: 'cs-ts1abc-2' }).changeSets.map(c => c.id), ['cs-other-1']);
  assert.equal(ws0.changeSets.length, 0);
});

test('status follows the thread', () => {
  const ws0 = demo();
  let t = newThread(SUGGESTION);
  assert.equal(threadStatus(t, ws0), 'new');
  t = addAssistantTurn(t, { text: '要等几天？', at: 'T', ask: ['几天？'] });
  assert.equal(threadStatus(t, ws0), 'asking');
  const cs = stampChangeSet(ws0, csOf([rw('d.skill/steps#2', '2. Brief.')], 'cs-ts1abc-1'));
  const ws = withDraft(ws0, t, cs);
  t = addAssistantTurn(t, { text: '改好了', at: 'T', csId: cs.id });
  assert.equal(threadStatus(t, ws), 'draft');
  assert.equal(threadStatus({ ...t, state: 'landed' }, ws), 'landed');
  assert.equal(threadStatus({ ...t, state: 'exported' }, ws), 'exported');
  assert.equal(threadStatus({ ...t, state: 'dropped' }, ws), 'dropped');
  assert.equal(threadStatus(t, ws0), 'new', 'a draft that is no longer in the workspace is not a draft');
});

test('threads come back from storage; an older save has none', () => {
  const ws0 = demo();
  let t = newThread(SUGGESTION);
  const cs = stampChangeSet(ws0, csOf([rw('d.skill/steps#2', '2. Brief.')], 'cs-ts1abc-1'));
  const ws = withDraft(ws0, t, cs);
  t = decide(addAssistantTurn(t, { text: '改好了', at: 'T', csId: cs.id, ask: [] }), 'op1', 'accept');
  const session = { ws, source: 'own', suggestions: [SUGGESTION], guideDone: true, threads: [t] };
  const docs = new Map([...toDocs(session, { savedAt: 't' })].map(([id, d]) => [id, JSON.parse(JSON.stringify(d))]));
  assert.ok([...docs.keys()].some(k => k.startsWith('ws.t.ts1abc.')));
  const back = fromDocs(docs, { today: '2026-01-01' });
  assert.deepEqual(back.threads, [t]);
  assert.equal(back.ws.changeSets[0].ops[0].seen.target, cs.ops[0].seen.target);

  const old = new Map(docs);
  const meta = { ...old.get('ws.meta') }; delete meta.threads; old.set('ws.meta', meta);
  assert.deepEqual(fromDocs(old, { today: '2026-01-01' }).threads, []);
});

test('a thread with 40 turns of 2,000 characters is stored in parts and read back identical', () => {
  let t = newThread(SUGGESTION);
  for (let i = 0; i < 40; i++) t = i % 2 ? addUserTurn(t, '问'.repeat(2000), 'T' + i) : addAssistantTurn(t, { text: '答'.repeat(2000), at: 'T' + i });
  const session = { ws: demo(), source: 'own', suggestions: [SUGGESTION], guideDone: false, threads: [t] };
  const docs = toDocs(session, { savedAt: 't' });
  assert.ok([...docs.keys()].filter(k => k.startsWith('ws.t.')).length > 1);
  for (const d of docs.values()) assert.ok(new TextEncoder().encode(JSON.stringify(d)).length <= 200 * 1024);
  assert.deepEqual(fromDocs(docs, { today: '2026-01-01' }).threads, [t]);
});

test('a decision is not carried to an op whose unit has changed since it was made', () => {
  const ws0 = demo();
  const before = stampChangeSet(ws0, csOf([rw('d.skill/steps#2', '2. Brief.')], 'a1'));
  const changed = openWorkspace({ ...ws0, files: new Map([...ws0.files, ['demo/SKILL.md', ws0.files.get('demo/SKILL.md').replace('2. Keep it short.', '2. Keep it very short.')]]) });
  const after = stampChangeSet(changed, csOf([rw('d.skill/steps#2', '2. Brief.')], 'a2'));
  assert.notEqual(before.ops[0].seen.target, after.ops[0].seen.target);
  assert.deepEqual(carryDecisions(before, { op1: 'accept' }, after), {});
  const same = stampChangeSet(ws0, csOf([rw('d.skill/steps#2', '2. Brief.')], 'a3'));
  assert.deepEqual(carryDecisions(before, { op1: 'accept' }, same), { op1: 'accept' });
});

test('a list that was exported reads as exported until a new list replaces it', () => {
  const ws0 = demo();
  let t = newThread(SUGGESTION);
  const cs = stampChangeSet(ws0, csOf([rw('d.skill/steps#2', '2. Brief.')], 'cs-ts1abc-1'));
  const ws = withDraft(ws0, t, cs);
  t = { ...addAssistantTurn(t, { text: 'x', at: 'T', csId: cs.id }), exported: cs.id };
  assert.equal(threadStatus(t, ws), 'exported');
  const next = stampChangeSet(ws, csOf([rw('d.skill/steps#2', '2. Short.')], 'cs-ts1abc-2'));
  assert.equal(threadStatus(addAssistantTurn(t, { text: 'y', at: 'T', csId: next.id }), withDraft(ws, t, next)), 'draft');
});

test('a thread remembers what kind it is; older threads are suggestions', () => {
  assert.equal(newThread(SUGGESTION).kind, 'suggestion');
  const c = newThread(SUGGESTION, { kind: 'candidate', evidence: { type: 'similar', units: ['a', 'b'] } });
  assert.deepEqual([c.kind, c.evidence], ['candidate', { type: 'similar', units: ['a', 'b'] }]);
  assert.equal(newThread(SUGGESTION, { kind: 'tidy' }).kind, 'tidy');
  assert.equal(newThread(SUGGESTION, { kind: 'nonsense' }).kind, 'suggestion');
});

test('forgetting a suggestion drops it, its conversation and its draft; landed history stays', async () => {
  const { forgetSuggestion } = await import('../app/threads.js');
  const ws0 = demo();
  const other = { id: 's2xyz', text: '另一条', at: '2026-01-02T00:00:00Z' };
  let t = addAssistantTurn(newThread(SUGGESTION), { text: '好的', at: 'T1', csId: 'cs-ts1abc-1', ms: 1, mode: 'full' });
  const draft = stampChangeSet(ws0, { ...csOf([rt('d.skill/steps#3')]), id: 'cs-ts1abc-1' });
  const ws = { ...withDraft(ws0, t, draft), history: [{ id: 'h1', suggestion: '早先落地的', before: {}, after: {} }] };
  const session = { ws, suggestions: [SUGGESTION, other], threads: [t, newThread(other)], threadId: t.id };
  const next = forgetSuggestion(session, 's1abc');
  assert.deepEqual(next.suggestions, [other]);
  assert.deepEqual(next.threads.map(x => x.suggestionId), ['s2xyz']);
  assert.equal(next.ws.changeSets.some(c => c.id === 'cs-ts1abc-1'), false, 'its draft goes');
  assert.deepEqual(next.ws.history, ws.history, 'what landed, and its undo, stay');
  assert.equal(next.threadId, null, 'the open conversation closes');
  assert.equal(forgetSuggestion(session, 'nope'), session, 'an unknown id changes nothing');
  // the record of a landed suggestion can go: its draft is no longer a draft
  const landed = { ...session, ws: { ...ws, changeSets: ws.changeSets.map(c => ({ ...c, status: 'applied' })) }, threadId: null };
  const after = forgetSuggestion(landed, 's1abc');
  assert.equal(after.ws.changeSets.length, landed.ws.changeSets.length, 'a landed change set is part of the history, not of the record');
  assert.equal(after.threadId, null);
  // and it stays gone through storage
  const back = fromDocs(new Map([...toDocs({ ws: next.ws, source: 'own', suggestions: next.suggestions, guideDone: true, threads: next.threads })].map(([id, d]) => [id, JSON.parse(JSON.stringify(d))])), { today: '2026-01-05' });
  assert.deepEqual(back.suggestions.map(s => s.id), ['s2xyz']);
  assert.deepEqual(back.threads.map(x => x.suggestionId), ['s2xyz']);
});
