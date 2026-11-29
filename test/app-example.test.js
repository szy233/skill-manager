import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { readDir } from '../core/node/fs.js';
import { importBundle } from '../core/index.js';
import { buildExample } from '../tools/make-example.mjs';
import { createState } from '../app/state.js';

test('app/example.json is the example skill as a bundle, and is up to date', async () => {
  const text = await readFile('app/example.json', 'utf8');
  const ws = importBundle(text, { today: '2026-01-01' });
  assert.deepEqual([...ws.files], [...await readDir('examples')].filter(([path]) => path.startsWith('reading-notes/')));
  assert.equal(text, await buildExample());
});

test('app/example-repetitive.json is the repetitive example, and is up to date', async () => {
  const text = await readFile('app/example-repetitive.json', 'utf8');
  const ws = importBundle(text, { today: '2026-01-01' });
  assert.deepEqual(ws.tree.children.map(s => s.name), ['meeting-notes']);
  assert.equal(text, await buildExample('meeting-notes'));
});

test('createState merges patches and tells every subscriber once', () => {
  const s = createState({ a: 1, b: 2 });
  const seen = [];
  const off = s.subscribe((next, prev) => seen.push([next.a, prev.a]));
  s.set({ a: 5 });
  assert.deepEqual([s.get(), seen], [{ a: 5, b: 2 }, [[5, 1]]]);
  off();
  s.set({ a: 6 });
  assert.equal(seen.length, 1);
});
