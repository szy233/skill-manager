import test from 'node:test';
import assert from 'node:assert/strict';
import { review, impact } from '../app/review.js';
import { stampChangeSet } from '../core/validate.js';
import { applyChangeSet } from '../core/apply.js';
import { openWorkspace } from '../core/workspace.js';
import { demo } from './helpers/sessions.js';
import { T } from '../app/text.js';
import { csOf, rw, aiOf, add, merge, row, ev } from './helpers/cs.js';

const rt = target => ({ op: 'retire', target });
const withCs = (ws, ops, extra = {}) => { const cs = stampChangeSet(ws, csOf(ops, 'cs1', extra)); return { ws: { ...ws, changeSets: [cs] }, cs }; };
/** The demo with room in its budget, so that budget is not what a test is about. */
const roomy = () => { const ws = demo(); return openWorkspace({ ...ws, config: { ...ws.config, budgets: [{ ...ws.config.budgets[0], cap: 200 }] } }); };

test('a rewrite shows where, why, before, after and the word change', () => {
  const { ws, cs } = withCs(roomy(), [{ ...rw('d.skill/steps#2', '2. Brief.'), why: '更短' }], { understanding: '写短一点' });
  const r = review(ws, cs, {});
  const [c] = r.ops;
  assert.deepEqual([c.id, c.op, c.kindLabel, c.status, c.decision, c.why], ['op1', 'rewrite', '改写', 'ok', null, '更短']);
  assert.deepEqual(c.where.map(x => x.name), ['demo', 'Steps']);
  assert.deepEqual(c.before, [{ id: 'd.skill/steps#2', title: c.before[0].title, text: '2. Keep it short.' }]);
  assert.equal(c.after, '2. Brief.');
  assert.equal(c.delta, 2 - 4);
  assert.deepEqual(c.units, ['d.skill/steps#2']);
  assert.equal(r.understanding, '写短一点');
  assert.deepEqual([r.accepted, r.canLand], [0, false]);
  assert.match(r.blockers[0], /还没有采纳/);
});

test('a merge shows both units before and one after', () => {
  const { ws, cs } = withCs(roomy(), [{ op: 'merge', target: 'd.skill/steps#3', into: 'd.skill/steps#2', new_text: '2. Keep it short, no shortcuts.', coverage: [{ from: 'd.skill/steps#2', said: 'keep it short', now: 'Keep it short' }, { from: 'd.skill/steps#3', said: 'not a shortcut', now: 'no shortcuts' }] }]);
  const [c] = review(ws, cs, { op1: 'accept' }).ops;
  assert.deepEqual(c.before.map(b => b.id), ['d.skill/steps#3', 'd.skill/steps#2']);
  assert.equal(c.after, '2. Keep it short, no shortcuts.');
  assert.equal(c.delta, 6 - 4 - 6);
  assert.equal(c.decision, 'accept');
});

test('add, retire and move say where they act', () => {
  const { ws, cs } = withCs(roomy(), [
    { op: 'add', why_new: 'nothing existing covers it', parent: 'd.skill/steps#3', new_text: '4. One more.' },
    rt('d.skill/steps#1'),
    { op: 'move', target: 'd.skill/steps#2', parent: 'd.skill/steps#3' },
  ]);
  const [add, retire, move] = review(ws, cs, {}).ops;
  assert.deepEqual([add.before, add.after, add.delta, add.where.at(-1).name], [[], '4. One more.', 3, 'Steps']);
  assert.deepEqual([retire.before[0].id, retire.after, retire.delta < 0], ['d.skill/steps#1', null, true]);
  assert.deepEqual([move.before[0].id, move.delta, move.to.at(-1).name], ['d.skill/steps#2', 0, 'Steps']);
});

test('a rename lists the places code found', () => {
  const { ws, cs } = withCs(roomy(), [{ op: 'rename_term', from: 'short', to: 'brief' }]);
  const [c] = review(ws, cs, {}).ops;
  assert.deepEqual([c.kindLabel, c.rename.from, c.rename.to, c.delta], ['改名', 'short', 'brief', null]);
  assert.deepEqual(c.rename.hits.map(h => h.id), ['d.skill/steps#2']);
  assert.ok(c.rename.hits[0].where.includes('Steps'));
});

test('an invented id is void with a sentence a person can act on', () => {
  const { ws, cs } = withCs(roomy(), [rw('d.skill/purpose', 'x')]);
  const r = review(ws, cs, { op1: 'accept' });
  assert.deepEqual([r.ops[0].status, r.ops[0].decision, r.ops[0].delta], ['void', null, null]);
  assert.match(r.ops[0].message, /编号/);
  assert.deepEqual(r.invalid, ['d.skill/purpose']);
  assert.deepEqual([r.accepted, r.canLand], [0, false]);
});

test('protected text is held and cannot count as accepted', () => {
  const { ws, cs } = withCs(roomy(), [rw('d.skill/fixed', '1. Sometimes do X.'), rw('d.limits#1', '- Max items: 9.')]);
  const r = review(ws, cs, { op1: 'accept', op2: 'accept' });
  assert.deepEqual(r.ops.map(c => [c.status, c.decision]), [['held', null], ['held', null]]);
  assert.match(r.ops[0].message, /受保护/);
  assert.match(r.ops[1].message, /主人/);
  assert.deepEqual([r.accepted, r.canLand], [0, false]);
});

test('accepted ops that push a full group over block landing and say which group', () => {
  const ws0 = demo();                                                 // cap 27
  const room = ws0.budgets[0].cap - ws0.budgets[0].now;
  const long = '4. ' + 'more words here '.repeat(Math.ceil((room + 6) / 3)).trim();
  const { ws, cs } = withCs(ws0, [{ op: 'add', why_new: 'nothing existing covers it', parent: 'd.skill/steps#3', new_text: long }, rw('d.skill/steps#2', '2. Brief.')]);
  const both = review(ws, cs, { op1: 'accept', op2: 'accept' });
  assert.equal(both.canLand, false);
  assert.ok(both.budgets[0].blocked && both.budgets[0].state === 'over' && both.budgets[0].after > both.budgets[0].cap);
  assert.match(both.blockers.join(' '), /SKILL\.md.*超出/);
  // rejecting the op that overshoots lets the rest land
  const one = review(ws, cs, { op1: 'reject', op2: 'accept' });
  assert.deepEqual([one.canLand, one.accepted, one.blockers], [true, 1, []]);
  assert.equal(one.budgets[0].delta, -2);
  assert.equal(one.ops[0].decision, 'reject');
});

test('ripple lists units that point at changed text and were not mentioned', () => {
  const { ws, cs } = withCs(roomy(), [rw('d.skill/steps#2', '2. Brief.')]);            // limits#2 says "see rule 2"
  const r = review(ws, cs, { op1: 'accept' });
  assert.deepEqual(r.ripple.map(x => x.id), ['d.limits#2']);
  assert.ok(r.ripple[0].where.includes('limits'));
  const said = withCs(roomy(), [rw('d.skill/steps#2', '2. Brief.')], { check: ['d.limits#2', 'd.nothing'] });
  const r2 = review(said.ws, said.cs, { op1: 'accept' });
  assert.deepEqual([r2.ripple, r2.check.map(x => x.id), r2.invalid], [[], ['d.limits#2'], ['d.nothing']]);
});

test('what Claude set aside is passed through as text', () => {
  const { ws, cs } = withCs(roomy(), [], {
    blocked: [{ target: 'd.skill/fixed', why: '受保护' }, { target: 'nowhere', why: 'x' }], remaining: ['later'],
    for_memory: [{ text: '我喜欢短句', why: '个人偏好' }], handoff: true, confidence: 'low',
  });
  const r = review(ws, cs, {});
  assert.deepEqual(r.blocked.map(b => [b.id, b.why]), [['d.skill/fixed', '受保护'], [null, 'x']]);
  assert.equal(r.blocked[1].where, 'nowhere');
  assert.deepEqual([r.remaining, r.memory, r.handoff, r.confidence], [['later'], [{ text: '我喜欢短句', why: '个人偏好' }], true, 'low']);
});

test('an op written before its unit changed is counted stale', () => {
  const ws0 = roomy();
  const first = stampChangeSet(ws0, csOf([rw('d.skill/steps#2', '2. Brief.')], 'cs1'));
  const later = stampChangeSet(ws0, csOf([rw('d.skill/steps#2', '2. Tiny.'), rw('d.skill/steps#1', '1. Read limits.')], 'cs2'));
  const landed = applyChangeSet({ ...ws0, changeSets: [first, later] }, 'cs1', { decisions: { op1: 'accept' }, today: '2026-01-02' });
  const r = review(landed, landed.changeSets.find(c => c.id === 'cs2'), { op1: 'accept', op2: 'accept' });
  assert.equal(r.stale, 1);
  assert.deepEqual(r.ops.map(c => c.status), ['void', 'ok']);
  assert.match(r.ops[0].message, /已经变了/);
  assert.equal(r.accepted, 1);
});

test('impact marks parents for adds, lists every op on a node, and flags rejected ones', () => {
  const { ws, cs } = withCs(roomy(), [
    rw('d.skill/steps#2', '2. Brief.'),
    { op: 'add', why_new: 'nothing existing covers it', parent: 'd.skill/steps#2', new_text: '2a. And clear.' },
    rt('d.skill/steps#3'),
    rw('d.skill/purpose', 'x'),
  ], { check: ['d.skill/steps#1'] });
  const marks = impact(ws, cs, { op3: 'reject' });
  assert.deepEqual(marks.get('d.skill/steps#2'), { kind: 'rewrite', ops: ['op1', 'op2'], rejected: false });
  assert.deepEqual(marks.get('d.skill/steps#3'), { kind: 'retire', ops: ['op3'], rejected: true });
  assert.deepEqual(marks.get('d.skill/steps#1'), { kind: 'check', ops: [], rejected: false });
  assert.deepEqual(marks.get('d.limits#2'), { kind: 'check', ops: [], rejected: false }, 'ripple');
  assert.equal(marks.has('d.skill/purpose'), false);
  const alone = withCs(roomy(), [{ op: 'add', why_new: 'nothing existing covers it', parent: 'd.skill/steps', new_text: '4. Last.' }]);
  assert.equal(impact(alone.ws, alone.cs, {}).get('d.skill/steps').kind, 'add');
});

test('an op on a unit that another landing removed is stale, not an invented id', () => {
  const ws0 = roomy();
  const remover = stampChangeSet(ws0, csOf([rt('d.skill/steps#3')], 'cs1'));
  const waiting = stampChangeSet(ws0, csOf([rw('d.skill/steps#3', '3. Third, shorter.'), rw('d.skill/purpose', 'x')], 'cs2'));
  const landed = applyChangeSet({ ...ws0, changeSets: [remover, waiting] }, 'cs1', { decisions: { op1: 'accept' }, today: '2026-01-02' });
  const r = review(landed, landed.changeSets.find(c => c.id === 'cs2'), {});
  assert.equal(r.stale, 1);
  assert.match(r.ops[0].message, /已经变了/);
  assert.match(r.ops[1].message, /编号不存在/);
  assert.deepEqual(r.invalid, ['d.skill/purpose']);
});

// ---- P4: what the rules look like on a card
const S2 = 'd.skill/steps#2', S3 = 'd.skill/steps#3';

test('a merge card carries its table, its dropped points and who proposed it', () => {
  const op = merge(S3, S2, '2. Keep it short.', [row(S2, '写短', 'Keep it short')], [{ from: S3, said: '不走捷径', why: '固定层已经说了' }]);
  const { ws, cs } = withCs(roomy(), [op]);
  const r = review(ws, cs, {});
  assert.equal(r.source, 'human');
  assert.deepEqual(r.ops[0].coverage, [{ fromTitle: r.ops[0].before[1].title, said: '写短', now: 'Keep it short' }]);
  assert.deepEqual(r.ops[0].dropped, [{ fromTitle: r.ops[0].before[0].title, said: '不走捷径', why: '固定层已经说了' }]);
  assert.equal(r.ops[0].status, 'ok');
});

test('an add card carries its reason; notes travel with the card', () => {
  const { ws, cs } = withCs(roomy(), [add(S3, '4. One more.', '现有步骤都不讲这个'), { ...rw(S2, '2. Keep it fairly short.'), loosens: true }]);
  const r = review(ws, cs, {});
  assert.deepEqual([r.ops[0].whyNew, r.ops[0].notes], ['现有步骤都不讲这个', ['new_unit']]);
  assert.deepEqual(r.ops[1].notes, ['loosens']);
});

test('each new reason for refusing an op has its own sentence', () => {
  const ws = roomy();
  const messages = [
    csOf([{ op: 'add', parent: S3, new_text: '4. x' }]),
    csOf([{ op: 'merge', target: S3, into: S2, new_text: '2. Both.' }]),
    csOf([merge(S3, S2, '2. Both.', [row(S2, 'a', 'Both'), row(S3, 'b', 'not there')])]),
    csOf([merge(S3, S2, '2. Both.', [row(S2, 'a', 'Both'), row(S3, 'b', 'Both'), row('d.skill/steps#1', 'c', 'Both')])]),
    aiOf([{ ...add(S3, '4. x'), evidence: ev('long', S3) }]),
    aiOf([rw(S2, '2. Brief.')]),
    aiOf([{ ...rw(S2, '2. Brief.'), evidence: ev('hunch', S2) }]),
    aiOf([{ ...rw('d.skill/fixed', '1. Maybe.'), evidence: ev('long', 'd.skill/fixed') }]),
    aiOf([{ ...rw(S2, '2. Brief.'), evidence: ev('long', S2), loosens: true }]),
  ].map(cs => review({ ...ws, changeSets: [cs] }, cs, {}).ops[0].message);
  assert.equal(new Set(messages).size, 9, 'nine codes, nine different sentences');
  for (const m of messages) assert.ok(m.length > 8 && !m.includes('这条改动无效：'), m);
  assert.match(messages[1], /对照表/);
  assert.match(messages[4], /AI/);
});

test('an AI list that would grow a group says so; a human list over its cap names the group to offset', () => {
  const ws0 = roomy();
  const grow = aiOf([{ ...rw(S2, '2. Keep it short and sweet and tidy.'), evidence: ev('long', S2) }]);
  const a = review({ ...ws0, changeSets: [grow] }, grow, { op1: 'accept' });
  assert.equal(a.source, 'ai');
  assert.deepEqual([a.canLand, a.overs], [false, []]);
  assert.match(a.blockers.join(' '), /AI.*不能让.*变大/);

  const tight = demo();
  const room = tight.budgets[0].cap - tight.budgets[0].now;
  const big = csOf([add(S3, '4. ' + 'more words here '.repeat(Math.ceil((room + 6) / 3)).trim())]);
  const h = review({ ...tight, changeSets: [big] }, big, { op1: 'accept' });
  assert.equal(h.overs.length, 1);
  assert.deepEqual([h.overs[0].label, h.overs[0].over > 0], ['SKILL.md', true]);
});

test('review fix: the blocker for a file outside every group names the file, and the description rule has words', () => {
  const ws0 = demo();
  const files = new Map(ws0.files).set('demo/references/extra.md', '# Extra\n\n- One thing here.\n');
  const ws = openWorkspace({ files, config: ws0.config, today: '2026-01-01' });
  const cs = aiOf([{ ...rw('d.extra#1', '- One thing here, and a good deal more besides.'), evidence: ev('long', 'd.extra#1') }]);
  const r = review(ws, cs, { op1: 'accept' });
  assert.deepEqual([r.canLand, r.blockers], [false, [T.review.aiGrows('demo/references/extra.md')]]);
  const d = review(ws, aiOf([{ ...rw('d.skill#description', 'Demo.'), evidence: ev('long', 'd.skill#description') }]), {});
  assert.deepEqual([d.ops[0].status, d.ops[0].message], ['void', T.review.issue.ai_description()]);
  assert.match(T.review.issue.ai_description(), /描述/);
});

// ---- P6: a new file in the change list ----
import { readFileSync as readFile6 } from 'node:fs';
import { importBundle as importBundle6 } from '../core/bundle.js';
import { normalizeChangeSet as normalize6 } from '../core/changeset.js';
import { keepUnits as keep6 } from '../core/newfile.js';
import { NEW_SKILL_DUP } from './helpers/replies.js';
const family6 = () => importBundle6(readFile6(new URL('../app/example-family.json', import.meta.url), 'utf8'), { today: '2026-01-01' });

test('P6: a new file shows unit by unit, with what each repeats and where its parts come from', () => {
  const ws0 = family6();
  const cs = stampChangeSet(ws0, normalize6(NEW_SKILL_DUP, { id: 'cs1', source: 'human', suggestion: '菜谱笔记', created: '2026-01-01T00:00:00Z' }));
  const ws = { ...ws0, changeSets: [cs] };
  const r = review(ws, cs, { op1: 'accept' });
  const c = r.ops[0];
  assert.equal(c.kindLabel, '新建文件');
  assert.equal(c.newFile.path, 'recipe-notes/SKILL.md');
  assert.ok(c.delta > 0);
  const fixed = c.newFile.units.filter(u => u.fixed);
  assert.equal(fixed.length, 1, 'the description');
  const dup = c.newFile.units.filter(u => u.near.length);
  assert.equal(dup.length, 1);
  assert.match(dup[0].near[0].where, /^note-basics · Dating and naming/);
  assert.equal(dup[0].near[0].ratio, 100);
  assert.deepEqual(c.newFile.routes.map(x => x.wayLabel), ['引用现有的', '新写', '新写']);
  assert.match(c.newFile.routes[0].unitWhere, /^note-basics · Quoting/);
  assert.equal(r.canLand, false);
  assert.ok(r.blockers.some(b => /重复/.test(b)), r.blockers.join('|'));
  const kept = keep6(cs, 'op1', [dup[0].key]);
  const r2 = review({ ...ws0, changeSets: [kept] }, kept, { op1: 'accept' });
  assert.equal(r2.canLand, true, r2.blockers.join('|'));
  assert.equal(r2.ops[0].newFile.units.find(u => u.key === dup[0].key).kept, true);
});

test('review I6: a file of a new skill accepted without its SKILL.md is named as the reason', () => {
  const ws0 = family6();
  const skill = '---\nname: gamma\ndescription: d\n---\n# G\n\n1. Write the yield first, always.\n';
  const cs = stampChangeSet(ws0, normalize6({ ops: [{ op: 'add_file', path: 'gamma/SKILL.md', new_text: skill, why: 'x' }, { op: 'add_file', path: 'gamma/references/u.md', new_text: '# U\n\n- Grams.\n', why: 'x' }] }, { id: 'cs1', source: 'human', suggestion: 's', created: '2026-01-01T00:00:00Z' }));
  const r = review({ ...ws0, changeSets: [cs] }, cs, { op1: 'reject', op2: 'accept' });
  assert.equal(r.canLand, false);
  assert.ok(r.blockers.some(b => /SKILL\.md 却没有采纳/.test(b)), r.blockers.join('|'));
});
