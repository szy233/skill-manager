import test from 'node:test';
import assert from 'node:assert/strict';
import { readEntries } from '../app/intake.js';
import { exportBundle } from '../core/index.js';
import { demo } from './helpers/sessions.js';

const enc = new TextEncoder();
const e = (path, text) => ({ path, bytes: enc.encode(text) });

test('a skill folder is kept; junk from the operating system is dropped', () => {
  const r = readEntries([e('my-skill/SKILL.md', '# S\n'), e('my-skill/references/a.md', '# A\n'), e('my-skill/.DS_Store', 'x'), e('__MACOSX/my-skill/._SKILL.md', 'x'), e('./my-skill/scripts/run.py', 'print(1)\n')]);
  assert.deepEqual([r.ok, r.kind, [...r.files.keys()]], [true, 'files', ['my-skill/SKILL.md', 'my-skill/references/a.md', 'my-skill/scripts/run.py']]);
  assert.equal(r.files.get('my-skill/SKILL.md'), '# S\n');
  assert.deepEqual(r.notes, []);
});

test('only skill folders are loaded from a larger tree, and what is left out is counted, not shown', () => {
  const r = readEntries([e('repo/skills/one/SKILL.md', '# 1\n'), e('repo/skills/two/SKILL.md', '# 2\n'), e('repo/skills/two/references/x.md', '# X\n'), e('repo/state/private.md', 'secret'), e('repo/README.md', 'x')]);
  assert.deepEqual([...r.files.keys()], ['one/SKILL.md', 'two/SKILL.md', 'two/references/x.md']);
  assert.equal(r.notes.length, 1);
  assert.match(r.notes[0], /2/);
  assert.equal(JSON.stringify([r.notes, [...r.files]]).includes('secret'), false);
});

test('a skill dropped from inside its own folder keeps its root SKILL.md', () => {
  const r = readEntries([e('SKILL.md', '---\nname: Solo\n---\n# S\n'), e('references/a.md', '# A\n')]);
  assert.deepEqual([...r.files.keys()], ['SKILL.md', 'references/a.md']);
});

test('Windows paths and a nested skill inside a skill', () => {
  let r = readEntries([e('my-skill\\SKILL.md', '# S\n'), e('my-skill\\references\\a.md', '# A\n')]);
  assert.deepEqual([...r.files.keys()], ['my-skill/SKILL.md', 'my-skill/references/a.md']);
  r = readEntries([e('pack/outer/SKILL.md', '# O\n'), e('pack/outer/inner/SKILL.md', '# I\n')]);
  assert.deepEqual([...r.files.keys()], ['outer/SKILL.md', 'outer/inner/SKILL.md']);
});

test('what is not a skill is refused with a message that says what to do', () => {
  let r = readEntries([e('thing/skill.md', '# s\n'), e('thing/notes.md', 'x')]);
  assert.deepEqual([r.ok, r.code], [false, 'no_skill']);
  assert.match(r.message, /SKILL\.md/);
  assert.match(r.message, /skill\.md/);
  r = readEntries([e('docs/readme.md', 'x'), e('docs/guide.md', 'y'), e('src/a.py', 'z')]);
  assert.deepEqual([r.ok, r.code], [false, 'no_skill']);
  assert.match(r.message, /docs/);
  assert.equal(readEntries([]).code, 'empty');
  assert.equal(readEntries([e('.git/config', 'x'), e('a/.DS_Store', 'x')]).code, 'empty');
});

test('bytes that are not text stay bytes; oversized extras are left out with a note', () => {
  const r = readEntries([e('s/SKILL.md', '# S\n'), { path: 's/assets/logo.png', bytes: new Uint8Array([137, 80, 78, 71]) },
                         { path: 's/references/bad.md', bytes: new Uint8Array([0xff, 0xfe]) }, { path: 's/assets/huge.bin', bytes: new Uint8Array(3 * 1024 * 1024) },
                         e('s/references/LOUD.MD', '# loud\n')]);
  assert.ok(r.files.get('s/assets/logo.png') instanceof Uint8Array && r.files.get('s/references/bad.md') instanceof Uint8Array);
  assert.equal(r.files.has('s/assets/huge.bin'), false);
  assert.equal(r.files.get('s/references/LOUD.MD'), '# loud\n');
  assert.equal(r.notes.length, 3);                                   // the oversized file, the upper-case extension, the file that is not UTF-8
  assert.ok(r.notes.some(n => n.includes('LOUD.MD')) && r.notes.some(n => n.includes('bad.md')));
});

test('a bundle is recognized by its format tag', () => {
  const r = readEntries([e('x.json', exportBundle(demo(), { now: 'n', tool: 't' }))]);
  assert.deepEqual([r.ok, r.kind, typeof r.text], [true, 'bundle', 'string']);
  assert.equal(readEntries([e('x.json', '{"format":"something else"}')]).code, 'no_skill');
});

test('more than 8 MB of kept files is too big', () => {
  const r = readEntries([e('s/SKILL.md', '# S\n'), { path: 's/big.md', bytes: new Uint8Array(9 * 1024 * 1024).fill(97) }]);
  assert.deepEqual([r.ok, r.code], [false, 'too_big']);
  assert.match(r.message, /8/);
});
