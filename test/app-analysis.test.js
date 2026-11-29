import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runTurn, ERROR_CODES } from '../app/analysis.js';
import { newThread, addUserTurn, decide, draftOf, threadStatus } from '../app/threads.js';
import { importBundle } from '../core/bundle.js';
import { validate } from '../core/validate.js';
import { fakeSample } from './helpers/fake-sample.js';
import { bigWorkspace } from './helpers/big.js';
import { MERGE_5_6, ASK_HOW_MANY, LIMIT_150, INVENTED_ID, MERGE_AND_LIMIT, asText } from './helpers/replies.js';

const example = () => importBundle(readFileSync(new URL('../app/example.json', import.meta.url), 'utf8'), { today: '2026-01-01' });
const S = { id: 's1', text: '把第 5 步和第 6 步合成一步', at: 'T0' };
let clock = 0;
const now = () => `2026-01-01T00:00:${String(++clock).padStart(2, '0')}Z`;
const turn = (sample, ws, thread, extra = {}) => runTurn({ sample, ws, thread, now, ...extra });

test('a good reply becomes a stamped draft in the workspace', async () => {
  const ws0 = example(), sample = fakeSample([{ text: asText(MERGE_5_6) }]);
  const progress = [];
  const r = await turn(sample, ws0, newThread(S), { onProgress: p => progress.push(p.chars) });
  assert.equal(r.outcome, 'draft');
  assert.equal(r.base, ws0);
  assert.equal(ws0.changeSets.length, 0, 'the workspace given is not touched');
  const cs = draftOf(r.thread, r.ws);
  assert.deepEqual([cs.id, cs.status, cs.source, cs.suggestion, cs.ops.length], ['cs-ts1-1', 'draft', 'human', S.text, 1]);
  assert.ok(cs.ops[0].seen.target && cs.ops[0].seen.into, 'stamped');
  assert.equal(validate(r.ws, cs).ops[0].status, 'ok');
  const last = r.thread.turns.at(-1);
  assert.deepEqual([last.role, last.text, last.csId, last.mode], ['assistant', MERGE_5_6.say, 'cs-ts1-1', 'full']);
  assert.ok(typeof last.ms === 'number' && progress.length === 1);
  assert.deepEqual([sample.seen.length, sample.seen[0].opts.modelTier, sample.seen[0].opts.cache, sample.seen[0].opts.tools], [1, 'default', false, undefined]);
  assert.equal(threadStatus(r.thread, r.ws), 'draft');
});

test('prose and a code fence around the JSON do not matter', async () => {
  const text = '好的，下面是改动：\n```json\n' + asText(MERGE_5_6) + '\n```\n希望有帮助 {不是 JSON}';
  const r = await turn(fakeSample([{ text }]), example(), newThread(S));
  assert.equal(r.outcome, 'draft');
});

test('a reply that is not JSON gets one repair round, then is reported', async () => {
  const fixed = fakeSample([{ text: '抱歉，我想了想……' }, { text: asText(MERGE_5_6) }]);
  const ok = await turn(fixed, example(), newThread(S));
  assert.equal(ok.outcome, 'draft');
  assert.equal(fixed.seen.length, 2);
  const again = fixed.seen[1].input;
  assert.deepEqual(again.slice(-2).map(m => m.role), ['assistant', 'user']);
  assert.match(again.at(-1).content, /ONE JSON object/);

  const ws = example(), broken = fakeSample([{ text: 'no' }, { text: 'still no' }, { text: asText(MERGE_5_6) }]);
  const bad = await turn(broken, ws, newThread(S));
  assert.deepEqual([bad.outcome, bad.thread.turns.at(-1).error, broken.seen.length], ['error', 'bad_reply', 2]);
  assert.equal(bad.ws, ws);
});

test('a question without ops keeps the earlier draft', async () => {
  const first = await turn(fakeSample([{ text: asText(MERGE_5_6) }]), example(), newThread(S));
  const asked = await turn(fakeSample([{ text: asText(ASK_HOW_MANY) }]), first.ws, addUserTurn(first.thread, '顺便把上限改成 150 词', 'T'));
  assert.equal(asked.outcome, 'asking');
  assert.equal(asked.ws, first.ws);
  assert.equal(asked.thread.csId, 'cs-ts1-1');
  assert.deepEqual(asked.thread.turns.at(-1).ask, ASK_HOW_MANY.ask);
  const fresh = await turn(fakeSample([{ text: asText(ASK_HOW_MANY) }]), example(), newThread(S));
  assert.equal(threadStatus(fresh.thread, fresh.ws), 'asking');
});

test('invented ids arrive as void ops, not as an error', async () => {
  const r = await turn(fakeSample([{ text: asText(INVENTED_ID) }]), example(), newThread(S));
  assert.equal(r.outcome, 'draft');
  const v = validate(r.ws, draftOf(r.thread, r.ws));
  assert.deepEqual([v.ops.map(o => o.status), v.invalidIds], [['ok', 'void'], ['reading-notes.skill/purpose']]);
});

test('wrong types, 300 ops and a 200 KB new_text do not throw', async () => {
  const many = { say: 7, ask: 'x', ops: Array.from({ length: 300 }, (_, i) => ({ op: 'rewrite', target: 'reading-notes.skill/steps#1', new_text: 'v' + i })), check: 'nope', blocked: [3], for_memory: {} };
  const r = await turn(fakeSample([{ text: asText(many) }]), example(), newThread(S));
  assert.equal(r.outcome, 'draft');
  assert.equal(draftOf(r.thread, r.ws).ops.length, 60);
  assert.deepEqual(r.thread.turns.at(-1).dropped, { extra: 240, long: 0 });
  assert.deepEqual([r.thread.turns.at(-1).text, r.thread.turns.at(-1).ask], ['', []]);

  const huge = { ops: [{ op: 'rewrite', target: 'reading-notes.skill/steps#1', new_text: 'x '.repeat(100000) }, MERGE_5_6.ops[0]], say: 's'.repeat(9000), ask: Array(9).fill('q'.repeat(5000)) };
  const h = await turn(fakeSample([{ text: asText(huge) }]), example(), newThread(S));
  assert.equal(draftOf(h.thread, h.ws).ops.length, 1);
  assert.deepEqual(h.thread.turns.at(-1).dropped, { extra: 0, long: 1 });
  assert.ok(h.thread.turns.at(-1).text.length <= 2000 && h.thread.turns.at(-1).ask.length === 5 && h.thread.turns.at(-1).ask[0].length <= 2000);

  for (const text of ['[]', 'null', '"text"', '{"ops": "all of them"}', '{}']) {
    const odd = await turn(fakeSample([{ text }, { text }]), example(), newThread(S));
    assert.ok(['nothing', 'error'].includes(odd.outcome), text);
  }
});

test('each platform error becomes its own turn and leaves the workspace alone', async () => {
  const cases = { not_granted: 'not_granted', rate_limited: 'rate_limited', refused: 'refused', prompt_too_large: 'too_large', session_expired: 'session_expired', sampling_disabled: 'no_sample', something_new: 'failed' };
  for (const [code, expected] of Object.entries(cases)) {
    const ws = example();
    const r = await turn(fakeSample([{ error: { code, message: 'x', text: asText(MERGE_5_6) } }]), ws, newThread(S));
    assert.deepEqual([r.outcome, r.thread.turns.at(-1).error, r.ws === ws], ['error', expected, true], code);
    assert.ok(ERROR_CODES.includes(expected));
  }
  const none = await turn(null, example(), newThread(S));
  assert.equal(none.thread.turns.at(-1).error, 'no_sample');
  const thrown = await turn(async () => { throw new TypeError('boom'); }, example(), newThread(S));
  assert.equal(thrown.thread.turns.at(-1).error, 'failed');
});

test('stop cancels and keeps the question', async () => {
  const stop = new AbortController();
  const pending = turn(fakeSample([{ hang: true }]), example(), newThread(S), { signal: stop.signal });
  stop.abort();
  const r = await pending;
  assert.deepEqual([r.outcome, r.thread.turns.at(-1).error, r.thread.turns[0].text], ['error', 'cancelled', S.text]);
});

test('a second turn sends the first draft and its checks', async () => {
  const first = await turn(fakeSample([{ text: asText(INVENTED_ID) }]), example(), newThread(S));
  const sample = fakeSample([{ text: asText(MERGE_5_6) }]);
  const thread = decide(addUserTurn(first.thread, '第二处不要', 'T'), 'op1', 'accept');
  const second = await turn(sample, first.ws, thread);
  const sent = sample.seen[0].input;
  assert.deepEqual(sent.map(m => m.role), ['user', 'assistant', 'user']);
  assert.match(sent[2].content, /CURRENT CHANGE LIST/);
  assert.match(sent[2].content, /void: unknown_id/);
  assert.match(sent[2].content, /op1: accepted/);
  assert.equal(second.thread.csId, 'cs-ts1-2');
  assert.deepEqual(second.ws.changeSets.map(c => c.id), ['cs-ts1-2'], 'the first draft is gone');
});

test('unchanged ops keep their decisions across a revision', async () => {
  const first = await turn(fakeSample([{ text: asText(INVENTED_ID) }]), example(), newThread(S));
  const revised = { ...INVENTED_ID, ops: [MERGE_5_6.ops[0], INVENTED_ID.ops[0]] };
  const second = await turn(fakeSample([{ text: asText(revised) }]), first.ws, decide(addUserTurn(first.thread, '再加一处合并', 'T'), 'op1', 'accept'));
  assert.deepEqual(second.thread.decisions, { op2: 'accept' });
});

test('catalogue mode offers the two tools and counts lookups', async () => {
  const ws = bigWorkspace();
  const reply = { say: 'ok', ops: [{ op: 'rewrite', target: 'big.skill/section-3#2', why: 'w', new_text: '2. Rule 3.2, shorter.' }] };
  const sample = fakeSample([{ calls: [{ name: 'search', input: { query: 'Rule 3.2' } }, { name: 'read_unit', input: { id: 'big.skill/section-3#2' } }], text: asText(reply) }]);
  const r = await turn(sample, ws, newThread({ id: 's2', text: 'shorten rule 3.2', at: 'T' }));
  assert.equal(r.outcome, 'draft');
  assert.equal(r.thread.turns.at(-1).mode, 'catalogue');
  assert.deepEqual(sample.seen[0].opts.tools.map(t => t.name), ['read_unit', 'search']);
  assert.ok(Array.isArray(sample.toolResults[0]) && /Rule 3\.2 says/.test(sample.toolResults[1]));
  assert.equal(validate(r.ws, draftOf(r.thread, r.ws)).ops[0].status, 'ok');
});

test('a suggestion too long to send is refused before any call', async () => {
  const sample = fakeSample([{ text: asText(MERGE_5_6) }]);
  const r = await turn(sample, example(), newThread({ ...S, text: 'x'.repeat(300000) }));
  assert.deepEqual([r.thread.turns.at(-1).error, sample.seen.length], ['too_large', 0]);
});

test('a cut-off or slightly broken reply is repaired, not taken for its first inner object', async () => {
  const whole = asText(MERGE_AND_LIMIT);
  for (const broken of [whole.slice(0, whole.indexOf('"check"')), whole.replace(/\}$/, ',}')]) {
    const sample = fakeSample([{ text: broken }, { text: whole }]);
    const r = await turn(sample, example(), newThread(S));
    assert.deepEqual([sample.seen.length, r.outcome, draftOf(r.thread, r.ws).ops.length], [2, 'draft', 2]);
  }
  const twice = await turn(fakeSample([{ text: whole.slice(0, 200) }, { text: whole.slice(0, 200) }]), example(), newThread(S));
  assert.deepEqual([twice.outcome, twice.thread.turns.at(-1).error], ['error', 'bad_reply']);
});

test('a reply the platform cut short says so and is not parsed', async () => {
  const sample = async () => ({ text: asText(MERGE_5_6).slice(0, 120), truncated: true });
  const r = await turn(sample, example(), newThread(S));
  assert.deepEqual([r.outcome, r.thread.turns.at(-1).error], ['error', 'truncated']);
  assert.ok(ERROR_CODES.includes('truncated'));
});

test('a reply with ops and no words still leaves something to send next time', async () => {
  const first = await turn(fakeSample([{ text: asText({ ops: MERGE_5_6.ops }) }]), example(), newThread(S));
  assert.equal(first.thread.turns.at(-1).text, '');
  const sample = fakeSample([{ text: asText(MERGE_5_6) }]);
  await turn(sample, first.ws, addUserTurn(first.thread, '好', 'T'));
  for (const m of sample.seen[0].input) assert.ok(m.content.trim().length > 0, m.role);
});

test('stop works even when the platform does not reject at abort, and a late reply is not applied', async () => {
  const late = async () => { await new Promise(r => setTimeout(r, 150)); return { text: asText(MERGE_5_6), truncated: false }; };
  const stop = new AbortController();
  const ws = example();
  const t0 = Date.now();
  const pending = turn(late, ws, newThread(S), { signal: stop.signal });
  setTimeout(() => stop.abort(), 20);
  const r = await pending;
  assert.ok(Date.now() - t0 < 120, 'returns at the stop, not when the reply comes');
  assert.deepEqual([r.outcome, r.thread.turns.at(-1).error, r.ws === ws], ['error', 'cancelled', true]);
});

// ---- P4
import { TIDY, WITH_ASIDES } from './helpers/replies.js';
import { findSignals } from '../core/signals.js';
const repetitive = () => importBundle(readFileSync(new URL('../app/example-repetitive.json', import.meta.url), 'utf8'), { today: '2026-01-01' });

test('a tidy turn yields an AI change set; its add is void and its evidence is checked', async () => {
  const ws = repetitive();
  const thread = newThread({ id: 'tidy1', text: '整理这个 skill', at: 'T0' }, { kind: 'tidy' });
  const sample = fakeSample([{ text: asText(TIDY) }]);
  const r = await runTurn({ sample, ws, thread, now, signals: findSignals(ws) });
  assert.equal(r.outcome, 'draft');
  const cs = draftOf(r.thread, r.ws);
  assert.equal(cs.source, 'ai');
  const v = validate(r.ws, cs);
  assert.deepEqual(v.ops.map(o => [o.status, o.issues.map(x => x.code)]), [['ok', []], ['ok', []], ['ok', []], ['void', ['ai_add']]]);
  assert.match(sample.seen[0].input[0].content, /SIGNALS FROM THE PAGE/);
  assert.deepEqual(r.noticed, []);
  const none = await runTurn({ sample: fakeSample([{ text: asText(TIDY) }]), ws, thread, now });
  assert.equal(none.thread.turns.at(-1).error, 'failed', 'a tidy turn without signals is a caller bug, reported as a failed turn');
});

test('noticed entries are returned beside the turn, cut to two, and never become ops', async () => {
  const ws = repetitive();
  const r = await turn(fakeSample([{ text: asText(WITH_ASIDES) }]), ws, newThread({ id: 's9', text: '把第 4 步写短', at: 'T0' }));
  assert.equal(draftOf(r.thread, r.ws).ops.length, 1);
  assert.equal(draftOf(r.thread, r.ws).source, 'human');
  assert.equal(r.noticed.length, 2);
  assert.deepEqual(r.noticed.map(n => n.type), ['same_meaning', 'superseded']);
  const odd = await turn(fakeSample([{ text: asText({ ...WITH_ASIDES, noticed: 'lots' }) }]), ws, newThread({ id: 's9', text: 'x', at: 'T0' }));
  assert.deepEqual(odd.noticed, []);
});

test('review fix: a restore thread is the page\'s own draft and is never sent to Claude', async () => {
  const ws = example(), sample = fakeSample([{ text: asText(MERGE_5_6) }]);
  const thread = { ...newThread({ id: 's9', text: '从回收站恢复：8. Save the note', at: '2026-01-01T00:00:00Z' }), restores: 'h1:reading-notes.skill/steps#8', csId: 'cs-ts9-back' };
  const out = await runTurn({ sample, ws, thread: addUserTurn(thread, '再想想', '2026-01-01T00:01:00Z') });
  assert.deepEqual([sample.seen.length, out.outcome, out.ws === ws, out.thread.turns.length, out.noticed], [0, 'nothing', true, 2, []]);
});

// ---- P5: an answer that comes back from a conversation takes the same path as a reply ----
test('P5: an imported answer becomes the same list a reply would: same ops, same source, same limits', async () => {
  const { adoptReply } = await import('../app/analysis.js');
  const ws0 = example();
  const viaPage = await turn(fakeSample([{ text: asText(MERGE_5_6) }]), ws0, newThread(S));
  const viaFile = adoptReply({ ws: ws0, thread: newThread(S), reply: MERGE_5_6, now, via: 'conversation' });
  assert.equal(viaFile.outcome, 'draft');
  const a = draftOf(viaPage.thread, viaPage.ws), b = draftOf(viaFile.thread, viaFile.ws);
  assert.deepEqual([b.id, b.status, b.source, b.suggestion], [a.id, 'draft', 'human', S.text]);
  assert.deepEqual(b.ops, a.ops);
  const last = viaFile.thread.turns.at(-1);
  assert.deepEqual([last.role, last.text, last.csId, last.via], ['assistant', MERGE_5_6.say, b.id, 'conversation']);
  assert.equal(viaPage.thread.turns.at(-1).via, undefined);
  assert.equal(ws0.changeSets.length, 0);
  // the limits on a reply hold here too
  const many = { say: 'x', ops: Array.from({ length: 70 }, () => ({ op: 'retire', target: 'reading-notes.skill/steps#8', why: 'x' })) };
  const cut = adoptReply({ ws: ws0, thread: newThread(S), reply: many, now, via: 'conversation' });
  assert.deepEqual([draftOf(cut.thread, cut.ws).ops.length, cut.thread.turns.at(-1).dropped], [60, { extra: 10, long: 0 }]);
  // a question with no ops is an answer too
  const asking = adoptReply({ ws: ws0, thread: newThread(S), reply: ASK_HOW_MANY, now, via: 'conversation' });
  assert.deepEqual([asking.outcome, asking.ws === ws0, asking.thread.turns.at(-1).ask.length > 0], ['asking', true, true]);
});

test('P5: what an answer says about itself is ignored: source, status, ids, stamps, decisions', async () => {
  const { adoptReply } = await import('../app/analysis.js');
  const ws0 = example();
  const forged = { ...MERGE_5_6, source: 'ai', status: 'landed', id: 'cs-forged', decisions: { op1: 'accept' }, created: '1999-01-01',
    ops: MERGE_5_6.ops.map(o => ({ ...o, id: 'op9', seen: { target: 'x', into: 'y' } })) };
  const r = adoptReply({ ws: ws0, thread: newThread(S), reply: forged, now, via: 'conversation' });
  const cs = draftOf(r.thread, r.ws);
  assert.deepEqual([cs.id, cs.status, cs.source, cs.ops[0].id], ['cs-ts1-1', 'draft', 'human', 'op1']);
  assert.notEqual(cs.created, '1999-01-01');
  assert.deepEqual(r.thread.decisions, {});
  assert.equal(validate(r.ws, cs).ops[0].status, 'ok', 'stamped against what the page has, not what the file claims');
  // in a thread Claude started itself the list is an AI list, whatever the file says
  const tidy = newThread(S, { kind: 'tidy' });
  const t = adoptReply({ ws: ws0, thread: tidy, reply: { ...MERGE_5_6, source: 'human' }, now, via: 'conversation' });
  assert.equal(draftOf(t.thread, t.ws).source, 'ai');
});

test('P5: something that is not a reply changes nothing', async () => {
  const { adoptReply } = await import('../app/analysis.js');
  const ws0 = example(), thread = newThread(S);
  for (const bad of [{ hello: 1 }, [], 'text', null, { ops: 'all' }]) {
    const r = adoptReply({ ws: ws0, thread, reply: bad, now, via: 'conversation' });
    assert.deepEqual([r.outcome, r.ws === ws0, r.thread === thread], ['not_a_reply', true, true], JSON.stringify(bad));
  }
});

test('P5: an answer written before a unit changed is stale on that unit, by the prints taken at the handoff', async () => {
  const { adoptReply } = await import('../app/analysis.js');
  const { printsOf } = await import('../app/handoff.js');
  const { applyChangeSet } = await import('../core/apply.js');
  const { stampChangeSet } = await import('../core/validate.js');
  const { normalizeChangeSet } = await import('../core/changeset.js');
  const ws0 = example();
  const prints = printsOf(ws0);                                   // taken when the suggestion was handed off
  assert.ok(Object.keys(prints).length >= ws0.byId.size - 1 && Object.values(prints).every(p => typeof p === 'string' && p.length === 12));
  // meanwhile step 5 is reworded and landed in the page
  const other = stampChangeSet(ws0, normalizeChangeSet({ ops: [{ op: 'rewrite', target: 'reading-notes.skill/steps#5', new_text: '5. Keep it within the limits file.', why: 'x' }] }, { id: 'other', source: 'human', suggestion: 'x', created: 'T' }));
  const ws1 = applyChangeSet({ ...ws0, changeSets: [other] }, 'other', { decisions: { op1: 'accept' }, today: '2026-01-02' });
  const late = adoptReply({ ws: ws1, thread: newThread(S), reply: MERGE_5_6, now, via: 'conversation', prints });
  const v = validate(late.ws, draftOf(late.thread, late.ws));
  assert.deepEqual([v.ops[0].status, v.ops[0].issues.map(i => i.code)], ['void', ['stale_target']]);
  // without the prints (a thread from before P5) it is judged against the text as it is now
  const blind = adoptReply({ ws: ws1, thread: newThread(S), reply: MERGE_5_6, now, via: 'conversation' });
  assert.notDeepEqual(validate(blind.ws, draftOf(blind.thread, blind.ws)).ops[0].issues.map(i => i.code), ['stale_target']);
  // prints of the wrong shape are no prints
  const odd = adoptReply({ ws: ws0, thread: newThread(S), reply: MERGE_5_6, now, via: 'conversation', prints: { 'reading-notes.skill/steps#5': 7, x: null } });
  assert.equal(validate(odd.ws, draftOf(odd.thread, odd.ws)).ops[0].status, 'ok');
});
