import test from 'node:test';
import assert from 'node:assert/strict';
import JSZip from 'jszip';
import { entriesFromFiles } from '../app/files.js';
import { readEntries } from '../app/intake.js';

globalThis.JSZip = JSZip;
const enc = new TextEncoder();

/** A File as a folder picker gives it, counting how often its content is read. */
function picked(path, content, reads) {
  const f = new File([typeof content === 'string' ? enc.encode(content) : content], path.split('/').pop());
  Object.defineProperty(f, 'webkitRelativePath', { value: path });
  const read = f.arrayBuffer.bind(f);
  f.arrayBuffer = () => { reads.push(path); return read(); };
  return f;
}

test('a picked folder reads only the skill: not node_modules, not .git, not files beside it', async () => {
  const reads = [];
  const files = [
    picked('proj/my/SKILL.md', '---\nname: my\ndescription: d\n---\n# My\n\n- one\n', reads),
    picked('proj/my/references/a.md', '# A\n', reads),
    picked('proj/node_modules/x/index.js', 'x'.repeat(1000), reads),
    picked('proj/.git/objects/ab/cd', 'blob', reads),
    picked('proj/README.md', '# readme', reads),
  ];
  const entries = await entriesFromFiles(files);
  assert.deepEqual(reads.sort(), ['proj/my/SKILL.md', 'proj/my/references/a.md']);
  const r = readEntries(entries);
  assert.equal(r.ok, true);
  assert.deepEqual([...r.files.keys()].sort(), ['my/SKILL.md', 'my/references/a.md']);
  assert.ok(r.notes.some(n => n.includes('1 个文件')), 'the README beside it is counted as left out');
});

test('more than 8 MB inside the skill is refused from the sizes alone, before anything is read', async () => {
  const reads = [];
  const files = [picked('s/SKILL.md', '# S\n', reads), picked('s/data.csv', new Uint8Array(9 * 1024 * 1024), reads)];
  const r = await entriesFromFiles(files);
  assert.equal(r.ok, false);
  assert.equal(r.code, 'too_big');
  assert.deepEqual(reads, []);
});

test('an archive is refused by the sizes it declares, before inflating; unrelated folders are never inflated', async () => {
  const proto = Object.getPrototypeOf(new JSZip().file('a', 'b').file('a'));
  const inflate = proto.async;
  const inflated = [];
  proto.async = function (...args) { inflated.push(this.name); return inflate.apply(this, args); };
  try {
    const bomb = new JSZip();
    bomb.file('s/SKILL.md', '# S\n');
    bomb.file('s/big.md', new Uint8Array(20 * 1024 * 1024));
    const bytes = await bomb.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
    assert.ok(bytes.length < 1024 * 1024, 'the archive itself is small');
    inflated.length = 0;
    const r = await entriesFromFiles([new File([bytes], 'bomb.zip')]);
    assert.equal(r.ok, false);
    assert.equal(r.code, 'too_big');
    assert.deepEqual(inflated, []);

    const mixed = new JSZip();
    mixed.file('pack/s/SKILL.md', '---\nname: s\ndescription: d\n---\n# S\n\n- one\n');
    mixed.file('pack/other/notes.md', '# not part of it');
    mixed.file('pack/node_modules/m/index.js', 'x');
    inflated.length = 0;
    const entries = await entriesFromFiles([new File([await mixed.generateAsync({ type: 'uint8array' })], 'mixed.zip')]);
    assert.deepEqual(inflated, ['pack/s/SKILL.md']);
    assert.equal(readEntries(entries).ok, true);
  } finally { proto.async = inflate; }
});

test('a lone file is read, so a bundle or an archive can be recognised', async () => {
  const reads = [];
  const entries = await entriesFromFiles([picked('x.json', '{"format":"skill-bubble/bundle@1"}', reads)]);
  assert.deepEqual(reads, ['x.json']);
  assert.equal(entries.length, 1);
});
