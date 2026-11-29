import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { readDir, writeDir } from '../core/node/fs.js';

test('a folder written with writeDir reads back identical, bytes and line endings included', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'skill-manager-'));
  const files = new Map([
    ['s/SKILL.md', '# S\r\n\r\n- one\r\n'],
    ['s/references/a.md', 'no trailing newline'],
    ['s/assets/x.bin', new Uint8Array([0, 255, 10, 13])],
    ['s/scripts/run.py', '"""Doc."""\n'],
  ]);
  await writeDir(dir, files);
  const back = await readDir(dir);
  assert.deepEqual([...back].sort(), [...files].sort());
});

test('readDir skips version-control and dependency folders, and keeps non-UTF-8 text as bytes', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'skill-manager-'));
  await mkdir(join(dir, '.git'), { recursive: true });
  await mkdir(join(dir, 'node_modules/x'), { recursive: true });
  await writeFile(join(dir, '.git/config'), 'x');
  await writeFile(join(dir, 'node_modules/x/a.md'), 'x');
  await writeFile(join(dir, '.DS_Store'), 'x');
  await writeFile(join(dir, 'bad.md'), Buffer.from([0xff, 0xfe, 0x00]));
  await writeFile(join(dir, 'ok.md'), '好\n');
  const back = await readDir(dir);
  assert.deepEqual([...back.keys()].sort(), ['bad.md', 'ok.md']);
  assert.ok(back.get('bad.md') instanceof Uint8Array);
  assert.equal(back.get('ok.md'), '好\n');
});
