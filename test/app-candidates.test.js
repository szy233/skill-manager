import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fingerprintOf, fromSignals, fromNoticed, reconcile, shown, tally, sane } from '../app/candidates.js';
import { T } from '../app/text.js';
import { toDocs, fromDocs } from '../app/storage.js';
import { findSignals } from '../core/signals.js';
import { importBundle } from '../core/bundle.js';
import { openWorkspace } from '../core/workspace.js';
import { stampChangeSet } from '../core/validate.js';
import { applyChangeSet, undo } from '../core/apply.js';
import { csOf, aiOf, rw, merge, row, ev } from './helpers/cs.js';

const TODAY = '2026-03-01';
const repetitive = () => importBundle(readFileSync(new URL('../app/example-repetitive.json', import.meta.url), 'utf8'), { today: '2026-01-01' });
const edited = (ws, from, to) => openWorkspace({ ...ws, files: new Map([...ws.files, ['meeting-notes/SKILL.md', ws.files.get('meeting-notes/SKILL.md').replace(from, to)]]) });
const fresh = (ws, day = TODAY) => fromSignals(ws, findSignals(ws), day);
const P = 'meeting-notes.skill/';

test('each similar group, broken reference and long unit becomes one candidate with a sentence a person can read', () => {
  const ws = repetitive();
  const list = fresh(ws);
  assert.deepEqual(list.map(c => c.evidence.type).sort(), ['broken_ref', 'long', 'similar', 'similar', 'similar', 'similar']);
  for (const c of list) {
    assert.deepEqual([c.origin, c.state, c.created], ['checkup', 'open', TODAY]);
    assert.match(c.id, /^c[0-9a-f]{10}$/);
    assert.equal(c.fingerprint, fingerprintOf(ws, c.evidence));
    assert.ok(c.note.length > 6);
  }
  const page = list.find(c => c.evidence.units.includes(P + 'steps#5'));
  assert.match(page.note, /3 条内容.*相同/);
  assert.match(list.find(c => c.evidence.type === 'broken_ref').note, /templates\.md/);
  assert.match(list.find(c => c.evidence.type === 'long').note, /191/);
});

test('the same finding twice is one candidate', () => {
  const ws = repetitive();
  const once = reconcile([], fresh(ws), { ws, today: TODAY });
  const twice = reconcile(once, fresh(ws), { ws, today: '2026-03-02' });
  assert.equal(twice.length, once.length);
  assert.deepEqual(twice.map(c => c.created), once.map(() => TODAY), 'the first sighting keeps its date');
});

test('a dismissed candidate stays dismissed while its units are unchanged, and comes back as new when one changes', () => {
  const ws = repetitive();
  let list = reconcile([], fresh(ws), { ws, today: TODAY });
  const target = list.find(c => c.evidence.units.includes(P + 'steps#7'));
  list = list.map(c => (c.id === target.id ? { ...c, state: 'dismissed' } : c));
  list = reconcile(list, fresh(ws), { ws, today: '2026-06-01' });
  assert.equal(list.find(c => c.id === target.id).state, 'dismissed', 'remembered, also long after 30 days');
  assert.ok(!shown(list).some(c => c.id === target.id));

  const changed = edited(ws, '7. Send the minutes within 24 hours of the meeting.', '7. Send the minutes within 24 hours of the meeting, always.');
  const after = reconcile(list, fresh(changed, '2026-06-01'), { ws: changed, today: '2026-06-01' });
  assert.ok(!after.some(c => c.id === target.id), 'the old finding is gone with the old text');
  const back = after.find(c => c.evidence.units.includes(P + 'steps#7'));
  assert.deepEqual([back && back.state, back && back.created], ['open', '2026-06-01']);
});

// The page hands reconcile what code finds today on every visit, so "gone" has to hold against that.
test('an open candidate nobody acted on stops being shown after 30 days, even though code still finds it', () => {
  const ws = repetitive();
  const list = reconcile([], fresh(ws, '2026-01-01'), { ws, today: '2026-01-01' });
  const day30 = reconcile(list, fresh(ws, '2026-01-31'), { ws, today: '2026-01-31' });
  assert.deepEqual([day30.length, day30.every(c => c.state === 'open' && c.created === '2026-01-01')], [list.length, true]);
  const day31 = reconcile(day30, fresh(ws, '2026-02-01'), { ws, today: '2026-02-01' });
  assert.deepEqual([day31.length, day31.every(c => c.state === 'expired'), shown(day31)], [list.length, true, []]);
  const day150 = reconcile(day31, fresh(ws, '2026-06-01'), { ws, today: '2026-06-01' });
  assert.deepEqual([day150.every(c => c.state === 'expired'), shown(day150)], [true, []], 'it does not come back with a new date');
  // ...until the text it rests on changes: then it is a new finding
  const changed = edited(ws, '7. Send the minutes within 24 hours of the meeting.', '7. Send the minutes within 24 hours of the meeting, always.');
  const after = reconcile(day150, fresh(changed, '2026-06-02'), { ws: changed, today: '2026-06-02' });
  const back = after.find(c => c.evidence.units.includes(P + 'steps#7'));
  assert.deepEqual([back && back.state, back && back.created], ['open', '2026-06-02']);
  // one the person turned down or opened does not expire into anything else
  const acted = list.map((c, i) => (i === 0 ? { ...c, state: 'dismissed' } : i === 1 ? { ...c, state: 'taken' } : c));
  assert.deepEqual(reconcile(acted, fresh(ws, '2026-06-01'), { ws, today: '2026-06-01' }).slice(0, 2).map(c => c.state), ['dismissed', 'taken']);
});

test('saved candidates of the wrong shape are dropped, never thrown on', () => {
  const ws = repetitive();
  const good = reconcile([], fresh(ws), { ws, today: TODAY });
  const junk = [null, 'x', 7, {}, { id: 'c1', state: 'open' }, { ...good[0], evidence: null }, { ...good[0], evidence: { type: 'similar', units: 'all' } },
    { ...good[0], evidence: { type: 'similar', units: [null] } }, { ...good[0], fingerprint: 5 }, { ...good[0], created: 20260101 }, { ...good[0], state: 'whatever' }, { ...good[0], note: { html: '<b>' } }];
  assert.deepEqual(sane(junk), []);
  assert.deepEqual(sane('x'), []);
  assert.deepEqual(sane(undefined), []);
  assert.deepEqual(sane([...junk, ...good]), good);
  assert.deepEqual(reconcile(junk, [], { ws, today: TODAY }), []);
  assert.deepEqual(reconcile([...junk, ...good], fresh(ws), { ws, today: TODAY }), good);
  assert.deepEqual(shown(junk), []);
  assert.deepEqual(shown([...junk, ...good]), shown(good));
});

test('a finding of near-copies asks; only exact copies are said to be mergeable', () => {
  assert.equal(T.candidates.similar(3, 100, false), '这 3 条内容有 100% 相同，可以并成一条。');
  assert.equal(T.candidates.similar(2, 86, false), '这 2 条内容有 86% 相同。它们可能是同一条规则，也可能只差在一个要紧的词上，看看能不能并成一条。');
  assert.equal(T.candidates.similar(2, 86, true), '两个 skill 里这 2 条内容有 86% 相同。它们可能是同一条规则，也可能只差在一个要紧的词上，看看能不能并成一条。');
});

test('a candidate whose unit was retired is gone', () => {
  const ws0 = repetitive();
  const list = reconcile([], fresh(ws0), { ws: ws0, today: TODAY });
  const cs = stampChangeSet(ws0, csOf([{ op: 'retire', target: P + 'after-the-meeting#2' }], 'cs1'));
  const landed = applyChangeSet({ ...ws0, changeSets: [cs] }, 'cs1', { decisions: { op1: 'accept' }, today: TODAY });
  const after = reconcile(list, fresh(landed), { ws: landed, today: TODAY });
  assert.ok(!after.some(c => c.evidence.units.includes(P + 'after-the-meeting#2')));
  assert.equal(after.length, list.length - 1);
});

test('at most three are shown, cross-skill duplicates first', () => {
  const ws = repetitive();
  const list = fresh(ws);
  const cross = { ...list.find(c => c.evidence.type === 'long'), id: 'cx', evidence: { type: 'similar', units: [P + 'steps#1'], crossSkill: true, ratio: 0.81 } };
  const top = shown([...list, cross]);
  assert.equal(top.length, 3);
  assert.equal(top[0].id, 'cx');
  assert.deepEqual(top.slice(1).map(c => c.evidence.type), ['similar', 'similar']);
  assert.ok(top[1].evidence.ratio >= top[2].evidence.ratio);
  assert.deepEqual(shown(list.map(c => ({ ...c, state: 'dismissed' }))), []);
  assert.equal(shown(list.map((c, i) => (i ? c : { ...c, state: 'taken' }))).length, 3);
});

test('an aside with evidence that names no real unit is dropped; at most two asides are taken', () => {
  const ws = repetitive();
  const noticed = [
    { type: 'same_meaning', units: [P + 'steps#4', P + 'edge-cases#5'], note: '两处都在说不记寒暄' },
    { type: 'same_meaning', units: [P + 'nowhere'], note: 'x' },
    { type: 'hunch', units: [P + 'steps#1'], note: 'x' },
    'not an object',
    { type: 'superseded', units: [P + 'steps#6', P + 'after-the-meeting#1'], note: '后来改成发到频道' },
    { type: 'long', units: [P + 'confidential-items'], note: 'third valid one' },
  ];
  const list = fromNoticed(ws, noticed, TODAY);
  assert.deepEqual(list.map(c => [c.origin, c.evidence.type, c.note]), [['aside', 'same_meaning', '两处都在说不记寒暄'], ['aside', 'superseded', '后来改成发到频道']]);
  assert.deepEqual(fromNoticed(ws, 'nonsense', TODAY), []);
  assert.equal(fromNoticed(ws, [{ ...noticed[0], note: 'x'.repeat(5000) }], TODAY)[0].note.length, 300);
});

test('the tally counts proposed and landed ops by source and ignores undone landings', () => {
  const ws0 = repetitive();
  const S5 = P + 'steps#5', F2 = P + 'formatting#2';
  const mine = stampChangeSet(ws0, csOf([rw(P + 'steps#4', '4. Leave out small talk and goodbyes.'), rw(P + 'steps#3', '3. List open questions.')], 'h1'));
  const its = stampChangeSet(ws0, aiOf([{ ...merge(F2, S5, '5. Keep the minutes under one page.', [row(S5, 'one page', 'under one page'), row(F2, 'one page', 'under one page')]), evidence: ev('similar', S5, F2) }], 'a1'));
  let ws = { ...ws0, changeSets: [mine, its] };
  assert.deepEqual(tally(ws), { human: { proposed: 2, landed: 0 }, ai: { proposed: 1, landed: 0 } });
  ws = applyChangeSet(ws, 'h1', { decisions: { op1: 'accept' }, today: TODAY });
  ws = applyChangeSet(ws, 'a1', { decisions: { op1: 'accept' }, today: TODAY });
  assert.deepEqual(tally(ws), { human: { proposed: 2, landed: 1 }, ai: { proposed: 1, landed: 1 } });
  ws = undo(ws, ws.history[1].id, { today: TODAY });
  assert.deepEqual(tally(ws).ai, { proposed: 1, landed: 0 });
});

test('candidates come back from storage; an older save has none', () => {
  const ws = repetitive();
  const candidates = reconcile([], fresh(ws), { ws, today: TODAY }).map((c, i) => (i ? c : { ...c, state: 'dismissed' }));
  const session = { ws, source: 'own', suggestions: [], guideDone: true, threads: [], candidates };
  const docs = new Map([...toDocs(session, { savedAt: 't' })].map(([id, d]) => [id, JSON.parse(JSON.stringify(d))]));
  assert.deepEqual(fromDocs(docs, { today: '2026-01-01' }).candidates, candidates);
  const old = new Map(docs); const meta = { ...old.get('ws.meta') }; delete meta.candidates; old.set('ws.meta', meta);
  assert.deepEqual(fromDocs(old, { today: '2026-01-01' }).candidates, []);
});
