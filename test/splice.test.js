import test from 'node:test';
import assert from 'node:assert/strict';
import { applyOps, ApplyError } from '../core/splice.js';
import { openWorkspace } from '../core/workspace.js';
import { demoFiles, demoConfig } from './helpers/demo.js';

const S = 'demo/SKILL.md', L = 'demo/references/limits.md';
const ws = openWorkspace({ files: demoFiles(), config: demoConfig(), today: '2026-01-01' });
const orig = p => ws.files.get(p);
const text = (r, p) => r.files.get(p);
const op = (o, id = 'op1') => ({ id, ...o });

test('rewrite replaces one unit and nothing else', () => {
  const r = applyOps(ws, [op({ op: 'rewrite', target: 'd.skill/steps#2', new_text: '2. Keep it brief.' })]);
  assert.equal(text(r, S), orig(S).replace('2. Keep it short.', '2. Keep it brief.'));
  assert.deepEqual([...r.files.keys()], [S]);
  assert.deepEqual(r.pins, [{ sid: 'd.skill/steps#2', path: S, line: 16 }]);
  assert.equal(ws.files.get(S), orig(S));
});

test('a rewrite with more lines shifts the pins of units below it', () => {
  const r = applyOps(ws, [op({ op: 'rewrite', target: 'd.skill/steps#1', new_text: '1. Read the limits\n   before anything else.' }, 'a'),
                          op({ op: 'rewrite', target: 'd.skill/steps#3', new_text: '3. Third.' }, 'b')]);
  assert.deepEqual(r.pins, [{ sid: 'd.skill/steps#1', path: S, line: 15 }, { sid: 'd.skill/steps#3', path: S, line: 18 }]);
  assert.ok(text(r, S).endsWith('1. Read the limits\n   before anything else.\n2. Keep it short.\n3. Third.\n'));
});

test('retire removes the unit and reports its text', () => {
  const r = applyOps(ws, [op({ op: 'retire', target: 'd.skill/steps#2' })]);
  assert.equal(text(r, S), orig(S).replace('2. Keep it short.\n', ''));
  assert.deepEqual(r.removed, [{ sid: 'd.skill/steps#2', path: S, text: '2. Keep it short.', also: [], after: 'd.skill/steps#1', parent: 'd.skill/steps', adjacent: true }]);
  // the first unit of a section has nothing before it; a unit right under a file is held by the file
  assert.deepEqual(applyOps(ws, [op({ op: 'retire', target: 'd.skill/steps#1' })]).removed.map(x => [x.after, x.parent]), [[null, 'd.skill/steps']]);
  assert.deepEqual(applyOps(ws, [op({ op: 'retire', target: 'd.limits#2' })]).removed.map(x => [x.after, x.parent]), [['d.limits#1', 'd.limits']]);
  // a paragraph has no lasting id, so it is never the place to come back to
  assert.deepEqual(applyOps(ws, [op({ op: 'retire', target: 'd.skill/fixed' })]).removed.map(x => [x.after, x.parent]), [[null, 'd']]);
});

test('retiring a section removes its heading too and leaves no double blank line', () => {
  let r = applyOps(ws, [op({ op: 'retire', target: 'd.skill/steps' })]);
  assert.ok(text(r, S).endsWith('1. Never do X.\n'));
  assert.deepEqual(r.removed.map(x => [x.sid, x.also]), [['d.skill/steps', ['d.skill/steps#1', 'd.skill/steps#2', 'd.skill/steps#3']]]);
  assert.ok(r.removed[0].text.startsWith('## Steps\n\n1. Read'));
  r = applyOps(ws, [op({ op: 'retire', target: 'd.skill/fixed' })]);
  assert.equal(text(r, S), orig(S).replace('## Fixed\n\n1. Never do X.\n\n', ''));
});

test('add goes after a unit, or at the end of a section', () => {
  let r = applyOps(ws, [op({ op: 'add', parent: 'd.skill/steps#3', new_text: '4. Fourth.' })]);
  assert.ok(text(r, S).endsWith('3. Third step, not a shortcut.\n4. Fourth.\n'));
  assert.deepEqual(r.added, [{ opId: 'op1', path: S, line: 18 }]);
  r = applyOps(ws, [op({ op: 'add', parent: 'd.skill/steps#1', new_text: 'A note between items.' })]);
  assert.ok(text(r, S).includes('first.\n\nA note between items.\n\n2. Keep it short.'));
  r = applyOps(ws, [op({ op: 'add', parent: 'd.skill/steps', new_text: 'A closing note.' })]);
  assert.ok(text(r, S).endsWith('3. Third step, not a shortcut.\n\nA closing note.\n'));
  r = applyOps(ws, [op({ op: 'add', parent: 'd.skill/fixed', new_text: '2. Never do Z either.' })]);
  assert.ok(text(r, S).includes('1. Never do X.\n2. Never do Z either.\n\n## Steps'));
  r = applyOps(ws, [op({ op: 'add', parent: 'd.limits', new_text: '- Max depth: 3.' })]);
  assert.equal(text(r, L), orig(L) + '- Max depth: 3.\n');
});

test('merge rewrites one unit and removes the other', () => {
  const r = applyOps(ws, [op({ op: 'merge', target: 'd.skill/steps#3', into: 'd.skill/steps#2', new_text: '2. Keep it short; third step too.' })]);
  assert.ok(text(r, S).endsWith('1. Read `references/limits.md` first.\n2. Keep it short; third step too.\n'));
  assert.deepEqual(r.removed.map(x => x.sid), ['d.skill/steps#3']);
  assert.deepEqual(r.pins.map(p => p.sid), ['d.skill/steps#2']);
});

test('move takes the stored text to another place, across files', () => {
  const r = applyOps(ws, [op({ op: 'move', target: 'd.limits#2', parent: 'd.skill/steps#3' })]);
  assert.equal(text(r, L), orig(L).replace('- Max words: 100 (see rule 2).\n', ''));
  assert.ok(text(r, S).endsWith('3. Third step, not a shortcut.\n- Max words: 100 (see rule 2).\n'));
  assert.deepEqual(r.pins, [{ sid: 'd.limits#2', path: S, line: 18 }]);
  assert.deepEqual(r.removed, []);
});

test('rename_term replaces whole terms in every markdown file that is not a record', () => {
  let r = applyOps(ws, [op({ op: 'rename_term', from: 'short', to: 'brief' })]);
  assert.equal(text(r, S), orig(S).replace('Keep it short.', 'Keep it brief.'));
  r = applyOps(ws, [op({ op: 'rename_term', from: 'Steps', to: 'Stages' }), op({ op: 'rewrite', target: 'd.skill/steps#2', new_text: '2. New.' }, 'b')]);
  assert.ok(text(r, S).includes('## Stages\n') && text(r, S).includes('2. New.'));
  r = applyOps(ws, [op({ op: 'rename_term', from: 'entry', to: 'row' })]);
  assert.equal(r.files.size, 0);
});

test('edits that overlap, unknown targets and whole-file targets throw', () => {
  assert.throws(() => applyOps(ws, [op({ op: 'rewrite', target: 'd.skill/steps#2', new_text: 'x' }, 'a'), op({ op: 'retire', target: 'd.skill/steps' }, 'b')]), e => e instanceof ApplyError && e.code === 'overlap');
  assert.throws(() => applyOps(ws, [op({ op: 'retire', target: 'd.limits' })]), e => e.code === 'unsupported_target');
  assert.throws(() => applyOps(ws, [op({ op: 'retire', target: 'd.nope' })]), e => e.code === 'unknown_id');
  assert.throws(() => applyOps(ws, [op({ op: 'explode', target: 'd.skill/steps#2' })]), e => e.code === 'unknown_op');
});

test('the description is rewritten as one quoted frontmatter line', () => {
  let r = applyOps(ws, [op({ op: 'rewrite', target: 'd.skill#description', new_text: 'New: text' })]);
  assert.equal(text(r, S), orig(S).replace('description: Demo skill.', 'description: "New: text"'));
  const fold = openWorkspace({ files: new Map([['f/SKILL.md', '---\nname: f\ndescription: >-\n  line one\n  line two\n---\n# F\n\nBody.\n']]), today: '2026-01-01' });
  r = applyOps(fold, [op({ op: 'rewrite', target: 'f.skill#description', new_text: 'One line.' })]);
  assert.equal(text(r, 'f/SKILL.md'), '---\nname: f\ndescription: "One line."\n---\n# F\n\nBody.\n');
});

test('CRLF files keep CRLF, and a missing final newline stays missing', () => {
  const crlf = openWorkspace({ files: new Map([['c/SKILL.md', '# C\r\n\r\n- one\r\n- two']]), today: '2026-01-01' });
  assert.equal(crlf.byId.get('c.skill#1').text, '- one');
  let r = applyOps(crlf, [op({ op: 'add', parent: 'c.skill#1', new_text: '- one and a half' })]);
  assert.equal(text(r, 'c/SKILL.md'), '# C\r\n\r\n- one\r\n- one and a half\r\n- two');
  r = applyOps(crlf, [op({ op: 'rewrite', target: 'c.skill#2', new_text: '- deux\n  suite' })]);
  assert.equal(text(r, 'c/SKILL.md'), '# C\r\n\r\n- one\r\n- deux\r\n  suite');
  r = applyOps(crlf, [op({ op: 'add', parent: 'c.skill#2', new_text: 'A closing paragraph.' })]);
  assert.equal(text(r, 'c/SKILL.md'), '# C\r\n\r\n- one\r\n- two\r\n\r\nA closing paragraph.');
});

test('two neighbouring sections can be retired together, and pins still point at the right line', () => {
  let r = applyOps(ws, [op({ op: 'retire', target: 'd.skill/fixed' }, 'a'), op({ op: 'retire', target: 'd.skill/steps' }, 'b')]);
  assert.ok(text(r, S).endsWith('# Demo\n\nIntro.\n'));
  r = applyOps(ws, [op({ op: 'retire', target: 'd.skill/fixed' }, 'a'), op({ op: 'rewrite', target: 'd.skill/steps#2', new_text: '2. Brief.' }, 'b'),
                    op({ op: 'add', parent: 'd.skill/steps#3', new_text: 'Closing.' }, 'c')]);
  const lines = text(r, S).split('\n');
  assert.deepEqual(r.pins, [{ sid: 'd.skill/steps#2', path: S, line: 12 }]);
  assert.equal(lines[r.pins[0].line - 1], '2. Brief.');
  assert.equal(lines[r.added[0].line - 1], 'Closing.');
});

test('an insertion right after a rewritten unit is not an overlap; one inside a retired section is', () => {
  const r = applyOps(ws, [op({ op: 'rewrite', target: 'd.skill/steps#3', new_text: '3. Third.' }, 'a'), op({ op: 'add', parent: 'd.skill/steps#3', new_text: '4. Fourth.' }, 'b')]);
  assert.ok(text(r, S).endsWith('3. Third.\n4. Fourth.\n'));
  assert.throws(() => applyOps(ws, [op({ op: 'retire', target: 'd.skill/steps' }, 'a'), op({ op: 'add', parent: 'd.skill/steps#1', new_text: 'x' }, 'b')]), e => e.code === 'overlap');
});

test('review fix: a removed unit records whether the unit before it was right before it', async () => {
  const { openWorkspace } = await import('../core/workspace.js');
  const files = new Map([['x/SKILL.md', '---\nname: x\ndescription: X skill.\n---\n# X\n\n## Rules\n\n- First rule here.\n\nA paragraph between.\n\n- Second rule here.\n- Third rule here.\n']]);
  const x = openWorkspace({ files, today: '2026-01-01' });
  const place = id => { const r = applyOps(x, [op({ op: 'retire', target: id })]).removed[0]; return [r.after, r.adjacent, r.parent]; };
  assert.deepEqual(place('x.skill/rules#4'), ['x.skill/rules#3', true, 'x.skill/rules']);
  assert.deepEqual(place('x.skill/rules#3'), ['x.skill/rules#1', false, 'x.skill/rules'], 'a paragraph stood between them');
  assert.deepEqual(place('x.skill/rules#1'), [null, false, 'x.skill/rules']);
});
