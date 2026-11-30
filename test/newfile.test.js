// P6: the seventh op, add_file — a whole new file, shown unit by unit, checked against what exists.
import test from 'node:test';
import assert from 'node:assert/strict';
import { openWorkspace } from '../core/workspace.js';
import { validate } from '../core/validate.js';
import { applyChangeSet, undo } from '../core/apply.js';
import { exportBundle, importBundle } from '../core/bundle.js';
import { normalizeChangeSet } from '../core/changeset.js';
import { newFileUnits, dropUnits, keepUnits } from '../core/newfile.js';
import { skillRelations } from '../core/relations.js';
import { meta, csOf, aiOf, ev } from './helpers/cs.js';

const BASIC_RULE = 'Date every note at the top with the day it was written, in the form 2026-01-31.';
const BASICS = `---\nname: basics\ndescription: How every note is kept.\n---\n# Basics\n\n## Rules\n\n1. ${BASIC_RULE}\n2. Quote at most two lines, and say where they came from.\n`;
const ALPHA = `---\nname: alpha\ndescription: Notes on talks.\n---\n# Alpha\n\n## Steps\n\n1. Follow \`basics\` for every note.\n2. Write down the speaker's main claim in one sentence.\n3. List the questions the audience asked.\n`;
const open = (extra = []) => openWorkspace({ files: new Map([['basics/SKILL.md', BASICS], ['alpha/SKILL.md', ALPHA], ...extra]), today: '2026-01-01' });
const skillFile = (name, body) => `---\nname: ${name}\ndescription: Notes on ${name}.\n---\n# ${name}\n\n${body}`;
const NEW_SKILL = skillFile('gamma', `## Steps\n\n1. Follow \`basics\` for every note.\n2. Write the recipe's yield and time first.\n3. Mark every step you changed from the original.\n`);
const addFile = (path, new_text, extra = {}) => ({ op: 'add_file', path, new_text, why: 'a new skill', ...extra });
const accept = cs => Object.fromEntries(cs.ops.map(o => [o.id, 'accept']));
const verdictOf = (ws, ops) => { const cs = csOf(ops); return { cs, v: validate(ws, cs, { decisions: accept(cs) }) }; };
const issue = (v, i = 0) => v.ops[i].issues.map(x => x.code);

test('a path that leaves the workspace, names a file that exists, or is not markdown is void', () => {
  const ws = open();
  for (const [path, code] of [['../evil/SKILL.md', 'bad_path'], ['/abs/SKILL.md', 'bad_path'], ['a\\b/SKILL.md', 'bad_path'], ['gamma/./SKILL.md', 'bad_path'],
    ['SKILL.md', 'bad_path'], ['gamma/notes.txt', 'bad_path'], ['a/b/c/d/e/f/g/h/i.md', 'bad_path'], ['alpha/SKILL.md', 'exists'],
    ['basics/sub/SKILL.md', 'bad_path'], ['delta/references/x.md', 'no_skill']]) {
    const { v } = verdictOf(ws, [addFile(path, '# X\n\nSome text that is long enough here.\n')]);
    assert.equal(v.ops[0].status, 'void', path);
    assert.deepEqual(issue(v), [code], path);
  }
  const { v: empty } = verdictOf(ws, [addFile('gamma/SKILL.md', '')]);
  assert.deepEqual(issue(empty), ['missing_text']);
});

test('a new SKILL.md names its own folder and says what it is for', () => {
  const ws = open();
  for (const text of ['# Gamma\n\n1. A rule without any front matter at all.\n', skillFile('other', '1. Rule.\n'), '---\nname: gamma\n---\n# G\n\n1. Rule.\n']) {
    const { v } = verdictOf(ws, [addFile('gamma/SKILL.md', text)]);
    assert.deepEqual(issue(v), ['bad_skill_file'], text.slice(0, 30));
  }
  const { v } = verdictOf(ws, [addFile('gamma/SKILL.md', NEW_SKILL)]);
  assert.equal(v.ops[0].status, 'ok', JSON.stringify(v.ops[0]));
  assert.ok(v.ops[0].notes.includes('new_file'));
  assert.equal(v.canLand, true, v.reasons.join());
  // a reference file beside it in the same list is fine; alone it is not
  const ref = addFile('gamma/references/units.md', '# Units\n\n- Grams, never cups.\n');
  assert.equal(verdictOf(ws, [addFile('gamma/SKILL.md', NEW_SKILL), ref]).v.canLand, true);
  assert.deepEqual(issue(verdictOf(ws, [ref]).v), ['no_skill']);
  // a new file inside an existing skill needs nothing more — and its words count in that skill's budget
  const inAlpha = verdictOf(ws, [addFile('alpha/references/questions.md', '# Questions\n\n- Write each question down as it was asked.\n')]).v;
  assert.equal(inAlpha.ops[0].status, 'ok');
  assert.deepEqual(inAlpha.reasons, ['over_budget:alpha']);
});

test('a new skill lands with its own budget, its units get ids, and the relations see its base; undo takes all of it back', () => {
  const ws0 = open();
  const cs = csOf([addFile('gamma/SKILL.md', NEW_SKILL), addFile('gamma/references/units.md', '# Units\n\n- Grams, never cups, in every recipe.\n')]);
  const ws1 = applyChangeSet({ ...ws0, changeSets: [cs] }, cs.id, { decisions: accept(cs), today: '2026-01-02', entryId: 'h1' });
  assert.equal(ws1.files.get('gamma/SKILL.md'), NEW_SKILL);
  assert.ok(ws1.tree.children.some(s => s.name === 'gamma'));
  const group = ws1.budgets.find(b => b.label === 'gamma');
  assert.ok(group, JSON.stringify(ws1.budgets));
  assert.equal(group.cap, Math.ceil(group.now * 1.1));
  assert.ok([...ws1.byId.values()].some(n => n.file === 'gamma/SKILL.md' && n.text && n.text.includes('yield')));
  const gamma = ws1.tree.children.find(s => s.name === 'gamma').id, basics = ws1.tree.children.find(s => s.name === 'basics').id;
  assert.ok(skillRelations(ws1).pairs.some(p => p.kind === 'base' && p.base === basics && [p.a, p.b].includes(gamma)));
  assert.equal(ws1.history[0].before['gamma/SKILL.md'], null);
  // through a bundle and back, then undo
  const again = importBundle(exportBundle(ws1, { now: '2026-01-02T00:00:00Z' }), { today: '2026-01-02' });
  const ws2 = undo(again, 'h1', { today: '2026-01-03' });
  assert.equal(ws2.files.has('gamma/SKILL.md'), false);
  assert.equal(ws2.files.has('gamma/references/units.md'), false);
  assert.deepEqual([...ws2.files].sort(), [...ws0.files].sort());
  assert.deepEqual(ws2.budgets.map(b => b.key), ws0.budgets.map(b => b.key));
  assert.ok(!ws2.tree.children.some(s => s.name === 'gamma'));
});

test('a unit of the new file that repeats an existing unit blocks landing until it is dropped or kept', () => {
  const ws = open();
  const dup = skillFile('gamma', `## Steps\n\n1. ${BASIC_RULE}\n2. Write the recipe's yield and time first.\n`);
  const cs = csOf([addFile('gamma/SKILL.md', dup)]);
  const units = newFileUnits(ws, cs.ops[0], cs);
  const hit = units.find(u => u.near.length);
  assert.ok(hit, JSON.stringify(units));
  assert.equal(hit.near[0].id, 'basics.skill/rules#1');
  assert.ok(hit.near[0].ratio >= 0.8);
  assert.ok(units.some(u => u.fixed), 'the description is shown and cannot be dropped');
  const v = validate(ws, cs, { decisions: accept(cs) });
  assert.equal(v.ops[0].status, 'ok');
  assert.ok(issue(v).includes('duplicates'));
  assert.ok(v.reasons.includes('unconfirmed_duplicates:op1'), v.reasons.join());
  // kept by the person
  const kept = keepUnits(cs, 'op1', [hit.key]);
  assert.equal(validate(ws, kept, { decisions: accept(kept) }).canLand, true);
  // or dropped: its lines leave the text, nothing else does
  const dropped = dropUnits(cs, 'op1', [hit.key]);
  assert.ok(!dropped.ops[0].new_text.includes(BASIC_RULE));
  assert.ok(dropped.ops[0].new_text.includes("yield and time"));
  assert.ok(!/\n\n\n/.test(dropped.ops[0].new_text));
  assert.deepEqual(dropped.ops[0].dropped_units, [hit.key]);
  assert.equal(validate(ws, dropped, { decisions: accept(dropped) }).canLand, true);
  assert.throws(() => dropUnits(cs, 'op1', [units.find(u => u.fixed).key]), /cannot be dropped/);
  // keep, drop and the routes survive a round trip through storage
  const back = normalizeChangeSet(JSON.parse(JSON.stringify(dropUnits(keepUnits(cs, 'op1', ['k1']), 'op1', [hit.key]))), { ...meta('cs1') });
  assert.equal(back.ops[0].keep, undefined, 'what a model writes cannot keep a duplicate for the person');
});

test('routes say where each part of a new skill comes from; they are kept and clipped', () => {
  const cs = normalizeChangeSet({ ops: [addFile('gamma/SKILL.md', NEW_SKILL, { routes: [{ what: 'dating notes', way: 'reference', unit: 'basics.skill/rules#1' }, { what: 'yield', way: 'new' }, { what: 'x'.repeat(5000), way: 'bogus' }] })] }, meta());
  assert.deepEqual(cs.ops[0].routes.slice(0, 2), [{ what: 'dating notes', way: 'reference', unit: 'basics.skill/rules#1' }, { what: 'yield', way: 'new' }]);
  assert.equal(cs.ops[0].routes.length, 2, 'a row whose way is not one of the three is dropped');
});

test('Claude may not propose a new file on its own', () => {
  const v = validate(open(), aiOf([{ ...addFile('gamma/SKILL.md', NEW_SKILL), evidence: ev('similar', 'basics.skill/rules#1') }]));
  assert.deepEqual(issue(v), ['ai_add_file']);
});

test('Claude may promote a duplicate into the base skill, as long as the workspace does not grow', () => {
  const ws = open([['beta/SKILL.md', `---\nname: beta\ndescription: Notes on books.\n---\n# Beta\n\n## Steps\n\n1. ${BASIC_RULE}\n2. Note the edition you read.\n`]]);
  // the copy in beta is the duplicate; the promote keeps basics' copy and retires beta's
  const promote = aiOf([{ op: 'retire', target: 'beta.skill/steps#1', why: 'a copy of the basics rule', evidence: ev('similar', 'beta.skill/steps#1', 'basics.skill/rules#1') }]);
  const v1 = validate(ws, promote, { decisions: accept(promote) });
  assert.equal(v1.canLand, true, v1.reasons.join());
  // moving alpha's rule into basics grows basics' group by the words alpha loses: allowed
  const move = aiOf([{ op: 'move', target: 'alpha.skill/steps#2', parent: 'basics.skill/rules#2', why: 'shared practice', evidence: ev('similar', 'alpha.skill/steps#2') }]);
  const v2 = validate(ws, move, { decisions: accept(move) });
  assert.ok(!v2.reasons.some(r => r.startsWith('ai_net_increase')), v2.reasons.join());
  // the same move with a rewrite that adds words elsewhere: the workspace grows
  const grow = aiOf([move.ops[0], { op: 'rewrite', target: 'beta.skill/steps#2', new_text: '2. Note the edition you read, its year, its publisher and the translator if there is one.', why: 'x', evidence: ev('similar', 'beta.skill/steps#2') }]);
  const v3 = validate(ws, grow, { decisions: accept(grow) });
  assert.ok(v3.reasons.includes('ai_net_increase:workspace'), v3.reasons.join());
  // a rewrite that grows a group with no move into it is refused as before
  const v4 = validate(ws, aiOf([grow.ops[1]]), { decisions: { op1: 'accept' } });
  assert.ok(v4.reasons.some(r => r.startsWith('ai_net_increase:') && r !== 'ai_net_increase:workspace'), v4.reasons.join());
});

// ---- review fixes ----
test('review I6: a reference file needs its new SKILL.md to land with it', () => {
  const ws = open();
  const ref = addFile('gamma/references/units.md', '# Units\n\n- Grams, never cups, in every recipe here.\n');
  const voidSkill = csOf([addFile('gamma/SKILL.md', '# no front matter\n\n1. A rule.\n'), ref]);
  const v1 = validate(ws, voidSkill, { decisions: accept(voidSkill) });
  assert.deepEqual(v1.ops[1].issues.map(x => x.code), ['no_skill']);
  assert.equal(v1.canLand, false);
  const rejected = csOf([addFile('gamma/SKILL.md', NEW_SKILL), ref]);
  const v2 = validate(ws, rejected, { decisions: { op1: 'reject', op2: 'accept' } });
  assert.ok(v2.reasons.includes('no_skill:op2'), v2.reasons.join());
  assert.equal(v2.canLand, false);
});

test('review M1: a new file cannot swallow skills, sit under a file, hide in a junk or dot folder, or differ from one by case only', () => {
  const ws = openWorkspace({ files: new Map([['pack/alpha/SKILL.md', ALPHA], ['pack/basics/SKILL.md', BASICS]]), today: '2026-01-01' });
  for (const [path, code] of [['pack/SKILL.md', 'bad_path'], ['pack/alpha/SKILL.md/x.md', 'bad_path'], ['node_modules/SKILL.md', 'bad_path'], ['.hidden/SKILL.md', 'bad_path'], ['pack/Alpha/SKILL.md', 'exists'], ['pack/alpha/Notes.md', null], ['pack/ALPHA/notes.md', 'no_skill']]) {
    const name = path.split('/').at(-2);
    const text = path.endsWith('SKILL.md') ? skillFile(name, '1. A rule that is long enough.\n') : '# N\n\n- One note.\n';
    const v = validate(ws, csOf([addFile(path, text)]));
    assert.deepEqual(v.ops[0].issues.map(x => x.code).filter(c => c !== 'duplicates'), code ? [code] : [], path);
  }
});

test('review I7: an AI promote may grow the base only by the words it moves there', () => {
  const ws = open([['beta/SKILL.md', `---\nname: beta\ndescription: Notes on books.\n---\n# Beta\n\n## Steps\n\n1. ${BASIC_RULE}\n2. Note the edition you read.\n`]]);
  const move = { op: 'move', target: 'alpha.skill/steps#2', parent: 'basics.skill/rules#2', why: 'shared', evidence: ev('similar', 'alpha.skill/steps#2') };
  const longer = { op: 'rewrite', target: 'basics.skill/rules#2', new_text: '2. Quote at most two lines, and say where they came from, with the page, the minute or the slide, always.', why: 'x', evidence: ev('similar', 'basics.skill/rules#2') };
  const shrink = { op: 'retire', target: 'beta.skill/steps#1', why: 'copy', evidence: ev('similar', 'beta.skill/steps#1', 'basics.skill/rules#1') };
  const cs = aiOf([move, longer, shrink]);
  const v = validate(ws, cs, { decisions: accept(cs) });
  assert.ok(v.reasons.includes('ai_net_increase:basics'), v.reasons.join());
});
