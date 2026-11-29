// Write app/example.json (the example a new visitor sees first) and app/example-repetitive.json
// (a skill written the way skills grow, for trying 整理): each an example skill as a bundle.
// Run with `npm run example` after changing anything under examples/.
import { readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { readDir } from '../core/node/fs.js';
import { openWorkspace, exportBundle } from '../core/index.js';

const root = new URL('..', import.meta.url);

/** One example skill as a bundle. Each example is a folder under examples/. */
export async function buildExample(name = 'reading-notes') {
  const pkg = JSON.parse(await readFile(new URL('package.json', root), 'utf8'));
  const all = await readDir(fileURLToPath(new URL('examples', root)));
  const files = new Map([...all].filter(([path]) => path.startsWith(name + '/')));
  const ws = openWorkspace({ files, today: '2026-01-01' });
  return exportBundle(ws, { now: '2026-01-01T00:00:00Z', tool: pkg.version });
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  await writeFile(new URL('app/example.json', root), await buildExample('reading-notes'));
  await writeFile(new URL('app/example-repetitive.json', root), await buildExample('meeting-notes'));
  console.log('wrote app/example.json and app/example-repetitive.json');
}
