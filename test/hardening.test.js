// Cases found by the whole-branch review: each one is something that must not land, must not
// corrupt a file, or must not put an ID on the wrong unit.
import test from 'node:test';
import assert from 'node:assert/strict';
import { openWorkspace, resolveId } from '../core/workspace.js';
import { validate, stampChangeSet, protectedDrift } from '../core/validate.js';
import { applyChangeSet, undo } from '../core/apply.js';
import { applyOps } from '../core/splice.js';
import { parseModelReply, normalizeChangeSet, reviveChangeSet } from '../core/changeset.js';
import { exportBundle, importBundle, BundleError } from '../core/bundle.js';
import { parseFile } from '../core/parse.js';
import { writeDir } from '../core/node/fs.js';
import { demoFiles, demoConfig } from './helpers/demo.js';
import { csOf, rw, meta } from './helpers/cs.js';

const S = 'demo/SKILL.md', L = 'demo/references/limits.md';
const demo = (extra = {}) => openWorkspace({ files: demoFiles(), config: demoConfig(), today: '2026-01-01', ...extra });
const first = x => [x.ops[0].status, x.ops[0].issues.map(i => i.code)];
const landAll = (ws, id, extra = {}) => applyChangeSet(ws, id, { decisions: Object.fromEntries(ws.changeSets.find(c => c.id === id).ops.map(o => [o.id, 'accept'])), today: '2026-01-02', ...extra });
const NESTED = '# S\n\nIntro.\n\n## Rules\n\nSome text.\n\n### Fixed layer\n\n1. Never do X.\n2. Never do Y.\n\n## Other\n\n- a\n- b\n';
const nested = () => openWorkspace({ files: new Map([['s/SKILL.md', NESTED], ['s/references/params.md', '# Budget thresholds\n\n- Max: 5.\n'], ['README.md', '# Budget notes\n']]),
  config: { protected: [{ skill: 's', file: 'SKILL.md', heading: 'Fixed' }], guarded: ['params\\.md$'] }, today: '2026-01-01' });

test('C1: protected text cannot be removed or moved through the open section around it', () => {
  const ws = nested();
  assert.deepEqual(first(validate(ws, csOf([{ op: 'retire', target: 's.skill/rules' }]))), ['held', ['protected']]);
  assert.deepEqual(first(validate(ws, csOf([{ op: 'move', target: 's.skill/rules', parent: 's.skill/other#2' }]))), ['held', ['protected']]);
  assert.deepEqual(first(validate(ws, csOf([{ op: 'merge', target: 's.skill/rules', into: 's.skill/other#1', new_text: '- a and more', coverage: [{ from: 's.skill/rules', said: 'a', now: 'a' }, { from: 's.skill/other#1', said: 'more', now: 'more' }] }]))), ['held', ['protected']]);
});

test('C2: a rename is judged on exactly the lines it would change', () => {
  const ws = nested();
  const x = validate(ws, csOf([{ op: 'rename_term', from: 'Budget', to: 'Quota' }]));
  assert.deepEqual(first(x), ['held', ['guarded']]);                       // the hit is the H1 of a guarded file
  const ok = validate(ws, csOf([{ op: 'rename_term', from: 'Budget', to: 'Quota' }]), { ownerOk: ['op1'] });
  const r = applyOps(ws, csOf([{ op: 'rename_term', from: 'Budget', to: 'Quota' }]).ops);
  assert.equal(ok.ops[0].status, 'ok');
  assert.deepEqual([...r.files.keys()], ['s/references/params.md']);       // a file outside every skill is left alone
  const marked = openWorkspace({ files: new Map([['s/SKILL.md', '# S\n\n## `Fixed` layer\n\n1. Never.\n']]), config: { protected: [{ skill: 's', file: 'SKILL.md', heading: 'Fixed' }] }, today: 't' });
  assert.deepEqual(first(validate(marked, csOf([{ op: 'rename_term', from: '`Fixed`', to: '`Open`' }]))), ['held', ['protected']]);
});

test('C2: a rename never touches frontmatter keys and inserts its replacement literally', () => {
  const ws = openWorkspace({ files: new Map([['s/SKILL.md', '---\nname: s\ndescription: "A description of cost notes."\n---\n# S\n\n- The cost is low.\n']]), today: 't' });
  let r = applyOps(ws, csOf([{ op: 'rename_term', from: 'description', to: 'summary' }]).ops);
  assert.equal(r.files.get('s/SKILL.md'), '---\nname: s\ndescription: "A summary of cost notes."\n---\n# S\n\n- The cost is low.\n');
  r = applyOps(ws, csOf([{ op: 'rename_term', from: 'cost', to: '$& "unit" $1 cost' }]).ops);
  assert.equal(r.files.get('s/SKILL.md'), '---\nname: s\ndescription: "A description of $& \\"unit\\" $1 cost notes."\n---\n# S\n\n- The $& "unit" $1 cost is low.\n');
  assert.deepEqual(first(validate(ws, csOf([{ op: 'rename_term', from: 'cost', to: 'cost\n## Injected' }]))), ['void', ['bad_term']]);
});

test('C3: op ids from a model reply are never trusted', () => {
  const cs = normalizeChangeSet({ status: 'landed', ops: [{ id: 'a', op: 'rewrite', target: 'd.skill/steps#2', new_text: '2. x' }, { id: 'a', op: 'retire', target: 'd.skill/steps#3' }] }, meta());
  assert.deepEqual([cs.ops.map(o => o.id), cs.status], [['op1', 'op2'], 'draft']);
  const kept = reviveChangeSet({ ...cs, status: 'landed' });
  assert.deepEqual([kept.ops.map(o => o.id), kept.status], [['op1', 'op2'], 'landed']);
  const dup = reviveChangeSet({ ...cs, ops: [{ ...cs.ops[0], id: 'a' }, { ...cs.ops[1], id: 'a' }] });
  assert.deepEqual(dup.ops.map(o => o.id), ['op1', 'op2']);
});

test('C4: undo goes newest first, and then leaves the registry exactly as it was', () => {
  const cfg = { ...demoConfig(), guarded: [] };
  const a = openWorkspace({ files: demoFiles(), config: cfg, today: '2026-01-01',
    changeSets: [csOf([{ op: 'retire', target: 'd.skill/steps#3' }], 'cs1'), csOf([{ op: 'retire', target: 'd.limits#1' }], 'cs2')] });
  const b = landAll(landAll(a, 'cs1', { entryId: 'h1' }), 'cs2', { entryId: 'h2' });
  assert.throws(() => undo(b, 'h1', { today: '2026-01-03' }), e => e.code === 'later_entry');
  const back = undo(undo(b, 'h2', { today: '2026-01-03' }), 'h1', { today: '2026-01-03' });
  for (const [p, t] of a.files) assert.equal(back.files.get(p), t);
  assert.deepEqual([...back.byId.keys()], [...a.byId.keys()]);
  assert.deepEqual(Object.values(back.registry.nodes).map(e => e.status), Object.values(a.registry.nodes).map(e => e.status));
  assert.deepEqual(back.trash, []);
});

test('C5: only a draft lands, and it lands once', () => {
  const a = demo({ changeSets: [csOf([{ op: 'add', why_new: 'nothing existing covers it', parent: 'd.skill/steps#3', new_text: '4. More.' }], 'cs1')] });
  const b = landAll(a, 'cs1');
  assert.throws(() => landAll(b, 'cs1'), e => e.code === 'not_draft');
  const d = demo({ changeSets: [{ ...csOf([rw('d.skill/steps#2', '2. x')], 'cs1'), status: 'discarded' }] });
  assert.throws(() => landAll(d, 'cs1'), e => e.code === 'not_draft');
});

test('I1: an op written against text that has since changed is void, not applied to whatever sits there now', () => {
  const files = new Map([['s/SKILL.md', '# S\n\n## Notes\n\nProse.\n\n```\ncode one\n```\n\n| a | b |\n|---|---|\n| 1 | 2 |\n\n```\ncode two\n```\n']]);
  const a = openWorkspace({ files, today: 't' });
  assert.equal(a.byId.get('s.skill/notes#3').bkind, 'table');
  const draft = stampChangeSet(a, csOf([rw('s.skill/notes#3', '| a | b |\n|---|---|\n| 9 | 9 |')], 'draftA'));
  const b = landAll(openWorkspace({ ...a, changeSets: [draft, csOf([{ op: 'retire', target: 's.skill/notes#2' }], 'other')] }), 'other');
  assert.equal(b.byId.get('s.skill/notes#3').bkind, 'code');
  assert.deepEqual(first(validate(b, b.changeSets[0])), ['void', ['stale_target']]);
  assert.deepEqual(first(validate(a, draft)), ['ok', []]);
});

test('I2: a block never takes the ID of a retired or orphaned unit', () => {
  const a = demo({ changeSets: [csOf([{ op: 'retire', target: 'd.skill/steps#2' }], 'cs1'), csOf([{ op: 'add', why_new: 'nothing existing covers it', parent: 'd.skill/steps#1', new_text: 'A paragraph.' }], 'cs2')] });
  const b = landAll(landAll(a, 'cs1'), 'cs2');
  assert.equal(b.byId.has('d.skill/steps#2'), false);
  assert.equal(b.byId.get('d.skill/steps#2~b').text, 'A paragraph.');
});

test('I3: new text that would swallow what follows it, or restructure a unit, is void', () => {
  const ws = demo();
  assert.deepEqual(first(validate(ws, csOf([rw('d.skill/steps#3', '3. Run:\n```')]))), ['void', ['unbalanced_fence']]);
  assert.deepEqual(first(validate(ws, csOf([{ op: 'add', why_new: 'nothing existing covers it', parent: 'd.skill/steps#3', new_text: '```\nopen' }]))), ['void', ['unbalanced_fence']]);
  assert.deepEqual(first(validate(ws, csOf([rw('d.skill/steps#3', '## New heading\n\n3. Third.')]))), ['void', ['structure_in_text']]);
  assert.deepEqual(first(validate(ws, csOf([rw('d.skill/steps#3', '3. Run:\n   ```\n   # a comment, not a heading\n   ```')]))), ['ok', []]);
  assert.deepEqual(first(validate(ws, csOf([{ op: 'add', why_new: 'nothing existing covers it', parent: 'd.skill/steps', new_text: '### Extra\n\n- one' }]))), ['ok', []]);
});

test('I3: protectedDrift names protected text that differs between two workspaces', () => {
  const a = demo();
  assert.deepEqual(protectedDrift(a, a), []);
  const edited = openWorkspace({ ...a, files: new Map(a.files).set(S, a.files.get(S).replace('1. Never do X.', '1. Sometimes do X.')) });
  assert.deepEqual(protectedDrift(a, edited), ['d.skill/fixed']);
  const gone = openWorkspace({ ...a, files: new Map(a.files).set(S, a.files.get(S).replace('## Fixed\n\n1. Never do X.\n\n', '')) });
  assert.deepEqual(protectedDrift(a, gone), ['d.skill/fixed']);
});

test('I4: an op that collides with itself is void and the rest of the set still lands', () => {
  const ws = demo();
  let x = validate(ws, csOf([{ op: 'move', target: 'd.skill/steps', parent: 'd.skill/steps#2' }, rw('d.limits#2', '- Max words: 90 (see rule 2).')]), { ownerOk: ['op2'] });
  assert.deepEqual([x.ops.map(o => o.status), x.ops[0].issues[0].code, x.canLand], [['void', 'ok'], 'conflict', true]);
  x = validate(ws, csOf([{ op: 'merge', target: 'd.skill/steps#2', into: 'd.skill/steps#2', new_text: '2. x' }]));
  assert.deepEqual(first(x), ['void', ['conflict']]);
  const h2 = openWorkspace({ files: new Map([['s/SKILL.md', '# S\n'], ['s/references/n.md', '## First\n\n- a\n\n## Second\n\n- b\n']]), today: 't' });
  const r = applyOps(h2, csOf([{ op: 'add', why_new: 'nothing existing covers it', parent: 's.n', new_text: 'A file-level note.' }, { op: 'retire', target: 's.n/first' }]).ops);
  assert.equal(r.files.get('s/references/n.md'), 'A file-level note.\n\n## Second\n\n- b\n');
});

test('I4: a rejected op does not block the ops it would have collided with', () => {
  const ws = demo();
  const cs = csOf([{ op: 'retire', target: 'd.skill/steps' }, rw('d.skill/steps#2', '2. Brief.')]);
  const x = validate(ws, cs, { decisions: { op1: 'reject', op2: 'accept' } });
  assert.deepEqual([x.ops[1].status, x.counted], ['ok', ['op2']]);
});

test('I5 and I6: Chinese text keeps its ID when moved and edited; a deleted duplicate does not steal its twin\'s ID', () => {
  const zh = new Map([['s/SKILL.md', '# S\n\n- 第一条规则写在这里作为占位。\n- 每条笔记控制在两百字以内并且标明出处和页码。\n'], ['s/references/a.md', '# A\n\n- 占位。\n']]);
  const a = openWorkspace({ files: zh, today: 't' });
  const moved = new Map(zh).set('s/SKILL.md', '# S\n\n- 第一条规则写在这里作为占位。\n').set('s/references/a.md', '# A\n\n- 占位。\n- 每条笔记控制在三百字以内并且标明出处和页码。\n');
  const b = openWorkspace({ ...a, files: moved });
  assert.equal(b.byId.get('s.skill#2').text, '- 每条笔记控制在三百字以内并且标明出处和页码。');
  const twins = new Map([['s/SKILL.md', '# S\n'], ['s/references/a.md', '# A\n\n- Cite the source.\n'], ['s/references/b.md', '# B\n\n- First.\n- Cite the source.\n']]);
  const t1 = openWorkspace({ files: twins, today: 't' });
  const t2 = openWorkspace({ ...t1, files: new Map(twins).set('s/references/a.md', '# A\n') });
  assert.equal(t2.byId.get('s.b#2').text, '- Cite the source.');
  assert.equal(t2.registry.nodes['s.a#1'].status, 'orphan');
});

test('I7: renaming a word in a heading keeps the section\'s ID, and a renamed rule keeps its own', () => {
  const roomy = { ...demoConfig(), budgets: [{ key: 'skill', label: 'SKILL.md', match: '^demo/SKILL\\.md$', cap: 40 }] };
  const a = demo({ config: roomy, changeSets: [csOf([{ op: 'rename_term', from: 'Steps', to: 'Procedure' }, { op: 'add', why_new: 'nothing existing covers it', parent: 'd.skill#1', new_text: 'More intro.' },
                                      { op: 'rename_term', from: 'short', to: 'brief' }, { op: 'add', why_new: 'nothing existing covers it', parent: 'd.skill/steps#1', new_text: '2. Inserted.' }], 'cs1')] });
  const b = landAll(a, 'cs1');
  assert.equal(b.byId.get('d.skill/steps').name, 'Procedure');
  assert.equal(b.byId.get('d.skill/steps#2').text, '2. Keep it brief.');
  assert.deepEqual(b.bindReport.orphaned, []);
});

test('I8: a history entry is small, and a damaged or hostile bundle is refused cleanly', () => {
  const a = demo({ changeSets: [csOf([rw('d.skill/steps#2', '2. Brief.')], 'cs1')] });
  const b = landAll(a, 'cs1');
  assert.ok(JSON.stringify(b.history[0]).length < JSON.stringify(b.registry).length / 2);
  const good = JSON.parse(exportBundle(b, { now: 'n', tool: 't' }));
  for (const bad of [{ registry: 'x' }, { registry: { nodes: { a: null } } }, { registry: { version: 1, nodes: [] } }, { files: { '../escape.md': { text: 'x' } } },
                     { files: { '/abs.md': { text: 'x' } } }, { files: { 'a//b.md': { text: 'x' } } }, { changeSets: [{ ops: 'none' }] }]) {
    if (bad.changeSets) { assert.deepEqual(importBundle(JSON.stringify({ ...good, ...bad }), { today: 't' }).changeSets[0].ops, []); continue; }
    assert.throws(() => importBundle(JSON.stringify({ ...good, ...bad }), { today: 't' }), BundleError, JSON.stringify(bad));
  }
});

test('I8: writeDir refuses a path that leaves the folder', async () => {
  await assert.rejects(() => writeDir('/tmp/skill-manager-test-out', new Map([['../escaped.md', 'x']])), /outside/);
});

test('I9: a reply with braces in its prose is still read', () => {
  assert.deepEqual(parseModelReply('Here is the change set for {skill}:\n```json\n{"ops": []}\n```'), { ops: [] });
});

test('I10: a list item keeps its fenced block, blank lines included', () => {
  const t = '# T\n\n1. Run this:\n   ```bash\n   cd x\n\n   make\n   ```\n2. Then stop.\n';
  const { node } = parseFile({ path: 'x/n.md', text: t, base: 'x:n' });
  assert.deepEqual(node.children.map(c => c.span), [[3, 8], [9, 9]]);
});

test('prose on both sides of a rule line or a fence marker stays two units', () => {
  const { node } = parseFile({ path: 'x/n.md', text: '# T\n\nBefore.\n\n---\n\nAfter.\n\nLast.\n', base: 'x:n' });
  assert.deepEqual(node.children.map(c => [c.text, c.span]), [['Before.', [3, 3]], ['After.\n\nLast.', [7, 9]]]);
  const f = parseFile({ path: 'x/t.md', text: '# T\n\nIntro.\n\n```markdown\nInside.\n```\n\nOutro.\n', base: 'x:t', expandFences: true }).node;
  assert.deepEqual(f.children.map(c => c.span), [[3, 3], [6, 6], [9, 9]]);
});

test('a byte-order mark does not hide the title', () => {
  const { node } = parseFile({ path: 'x/n.md', text: '﻿# Title\n\n- a\n', base: 'x:n' });
  assert.deepEqual([node.title, node.children.length], ['Title', 1]);
});

// ---- P5: what crosses a boundary (a bundle from someone else, a reply read outside the page) ----
test('P5: a bundle past the size limit is refused before parsing', () => {
  const text = exportBundle(demo(), { now: '2026-01-01T00:00:00Z' });
  assert.throws(() => importBundle(text, { maxBytes: 100 }), e => e instanceof BundleError && /too large/.test(e.message));
  assert.throws(() => importBundle('x'.repeat(20_000_001)), e => e instanceof BundleError && /too large/.test(e.message));
  assert.equal(importBundle(text).files.size, demo().files.size);
});

test('P5: history and trash of the wrong shape are dropped, and the count line does not throw', async () => {
  const { tally } = await import('../app/candidates.js');
  const landed = landAll({ ...demo(), changeSets: [stampChangeSet(demo(), csOf([rw('d.skill/steps#2', '2. Brief.')], 'c1'))] }, 'c1', { entryId: 'h1' });
  const b = JSON.parse(exportBundle(landed, { now: '2026-01-01T00:00:00Z' }));
  const good = b.history[0];
  b.history = [good, { id: 'h2' }, { ...good, id: 'h3', applied: 'all' }, { ...good, id: 'h4', before: null }, { ...good, id: 'h5', after: { [S]: 7 } }, { ...good, id: 5 }, { ...good, id: 'h6', changeSet: null }, 'x', null];
  b.trash = [{ sid: 'a#1', path: S, text: 'gone' }, { sid: 7, path: S, text: 'x' }, { sid: 'a#2', path: S }, { sid: 'a#3', text: 'x' }, null];
  const ws = importBundle(JSON.stringify(b));
  assert.deepEqual(ws.history.map(e => e.id), ['h1']);
  assert.deepEqual(ws.trash.map(t => t.sid), ['a#1']);
  assert.doesNotThrow(() => tally(ws));
  // who a landing is credited to is "ai" only when the file says exactly that
  b.history = [{ ...good, source: 'AI' }, { ...good, id: 'h9', source: { x: 1 } }, { ...good, id: 'h10', source: 'ai' }];
  assert.deepEqual(importBundle(JSON.stringify(b)).history.map(e => e.source), ['human', 'human', 'ai']);
});

test('P5: patterns that can hang a regex are refused, ordinary ones pass', async () => {
  const { normalizeConfig, ConfigError } = await import('../core/config.js');
  const withGuard = p => () => normalizeConfig({ guarded: [p] });
  for (const p of ['(a+)+$', '(a*)*b', '(a|aa)+$', '((ab)+c)*', '(?:x+)+y', '(\\d+)*z', '(a{1,9}){1,9}b', 'x'.repeat(201),
    '(?:a|aa)+$', '(?<n>a|aa)+$', '(\\d|\\w)+!', '(?:[a-z]|x)*y', '(.|a)+b', '\\w*\\w*\\w*\\w*\\w*\\w*\\w*\\w*\\w*!']) {
    assert.throws(withGuard(p), e => e instanceof ConfigError, p);
  }
  for (const p of ['^x/references/limits\\.md$', '\\bsection\\s+(\\d)', '^docs/(guides/|CHANGES)', '^a/SKILL\\.md$', '(abc)+', '(a|b)+', '\\(a+\\)+', '[(a+)]+', 'a+b*c?', '(?<![A-Za-z0-9_])term(?![A-Za-z0-9_])', '^(?:docs|notes)/.+\\.md$']) {
    assert.doesNotThrow(withGuard(p), p);
  }
  assert.throws(() => normalizeConfig({ guarded: Array.from({ length: 51 }, (_, i) => `^f${i}$`) }), e => e instanceof ConfigError);
  assert.throws(() => normalizeConfig({ budgets: [{ key: 'k', cap: 10, match: '(a+)+' }] }), e => e instanceof ConfigError);
  assert.throws(() => normalizeConfig({ refRules: [{ pattern: '(.*)*', type: 'read' }] }), e => e instanceof ConfigError);
  // and through a bundle: a damaged config, said as such, quickly
  const b = JSON.parse(exportBundle(demo(), { now: '2026-01-01T00:00:00Z' }));
  b.config.guarded = ['(a+)+$'];
  const started = performance.now();
  assert.throws(() => importBundle(JSON.stringify(b)), e => e instanceof BundleError && /config/.test(e.message));
  assert.ok(performance.now() - started < 1000);
});

test('P5: a reply cut off inside its outer object is not read as its first inner object', () => {
  const whole = '{"say":"ok","ops":[{"op":"retire","target":"a#1"}]}';
  assert.deepEqual(parseModelReply(`Here it is:\n${whole}\nDone.`), JSON.parse(whole));
  assert.deepEqual(parseModelReply('```json\n' + whole + '\n```'), JSON.parse(whole));
  assert.throws(() => parseModelReply('{"say":"ok","ops":[{"op":"retire","target":"a#1"},{"op":"rewr'), e => e.name === 'ReplyError');
  assert.throws(() => parseModelReply('{"say":"cut","check":[{"id":"a#1","why":"x"}],"ops":['), e => e.name === 'ReplyError');
  // prose with a stray brace before the real object is still fine
  assert.deepEqual(parseModelReply(`A set {x} in prose. ${whole}`), JSON.parse(whole));
});

test('P5: a skill folder inside a skill is one skill', () => {
  const files = new Map([
    ['outer/SKILL.md', '---\nname: outer\ndescription: Outer.\n---\n# Outer\n\n- First outer rule here.\n'],
    ['outer/examples/inner/SKILL.md', '---\nname: inner\ndescription: Inner.\n---\n# Inner\n\n- An example rule inside.\n'],
    ['outer/examples/inner/notes.md', '# Notes\n\n- A note in the example.\n'],
    ['other/SKILL.md', '---\nname: other\ndescription: Other.\n---\n# Other\n\n- Another skill entirely.\n'],
  ]);
  const ws = openWorkspace({ files, today: '2026-01-01' });
  assert.deepEqual(ws.tree.children.map(s => s.name), ['other', 'outer']);
  const outer = ws.tree.children[1];
  const inOuter = [...ws.byId.values()].filter(n => n.file && n.file.startsWith('outer/'));
  assert.ok(inOuter.some(n => n.file === 'outer/examples/inner/SKILL.md' && n.text && n.text.includes('An example rule inside')));
  assert.ok(inOuter.some(n => n.file === 'outer/examples/inner/notes.md'));
  assert.equal(ws.budgets.length, 2);
  assert.ok(outer.children.length >= 2);
});

test('P5 review: the scanner\'s refusal says what it saw, and a few open-ended repetitions in a row are still allowed', async () => {
  const { normalizeConfig, canHang } = await import('../core/config.js');
  assert.throws(() => normalizeConfig({ guarded: ['(?:a|aa)+$'] }), e => /overlap/.test(e.message));
  assert.throws(() => normalizeConfig({ guarded: ['(a+)+$'] }), e => /repeated group that itself holds a repetition/.test(e.message));
  assert.throws(() => normalizeConfig({ guarded: ['\\w*\\w*\\w*\\w*\\w*\\w*\\w*!'] }), e => /open-ended repetitions/.test(e.message));
  for (const ok of ['^a.*b.*c$', '\\w+\\s+\\w+', '(?:docs|notes)+', '(ab|cd)*x', '(?<name>docs|notes)/.+']) assert.equal(canHang(ok), null, ok);
});

test('P5 review: a text of nothing but braces is refused quickly, not parsed a thousand ways', () => {
  const started = performance.now();
  assert.throws(() => parseModelReply('{'.repeat(80000) + '}'.repeat(80000)), e => e.name === 'ReplyError');
  assert.throws(() => parseModelReply('x {a} '.repeat(20000)), e => e.name === 'ReplyError');
  assert.ok(performance.now() - started < 1500, `${Math.round(performance.now() - started)} ms`);
  const whole = '{"say":"ok","ops":[]}';
  assert.deepEqual(parseModelReply('{not json} {nor this} ' + whole), JSON.parse(whole), 'a few false starts are still fine');
});

test('P5 review: what a reply says at length is clipped: a list is not a place to store megabytes', () => {
  const big = 'x'.repeat(50000);
  const cs = normalizeChangeSet({ understanding: big, ops: [{ op: 'rewrite', target: 'a#1', new_text: 'n', why: big, why_new: big }],
    check: Array.from({ length: 500 }, (_, i) => `u#${i}`), remaining: Array.from({ length: 500 }, () => big),
    blocked: Array.from({ length: 500 }, () => ({ target: 'a#1', why: big })), for_memory: Array.from({ length: 500 }, () => ({ text: big, why: big })) }, meta('c1'));
  assert.ok(cs.understanding.length <= 4000 && cs.ops[0].why.length <= 2000 && cs.ops[0].why_new.length <= 2000);
  assert.ok(cs.check.length <= 200 && cs.remaining.length <= 200 && cs.blocked.length <= 200 && cs.for_memory.length <= 200);
  assert.ok(cs.remaining.every(r => r.length <= 2000) && cs.blocked.every(b => b.why.length <= 2000) && cs.for_memory.every(m => m.text.length <= 2000));
  assert.ok(JSON.stringify(cs).length < 2_500_000);
  // what a stored change set holds is kept as it is
  const kept = reviveChangeSet({ ...cs, ops: [{ ...cs.ops[0], id: 'op1', new_text: 'y'.repeat(30000) }] });
  assert.equal(kept.ops[0].new_text.length, 30000);
});
