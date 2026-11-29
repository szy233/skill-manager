// Write app/example.json: the example skill as a bundle, the first thing a new visitor sees.
// Run with `npm run example` after changing anything under examples/.
import { readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { readDir } from '../core/node/fs.js';
import { openWorkspace, exportBundle } from '../core/index.js';

const root = new URL('..', import.meta.url);

export async function buildExample() {
  const pkg = JSON.parse(await readFile(new URL('package.json', root), 'utf8'));
  const ws = openWorkspace({ files: await readDir(fileURLToPath(new URL('examples', root))), today: '2026-01-01' });
  return exportBundle(ws, { now: '2026-01-01T00:00:00Z', tool: pkg.version });
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  await writeFile(new URL('app/example.json', root), await buildExample());
  console.log('wrote app/example.json');
}
