// Build the companion skill: dist/skill-manager.zip, and the same files as a manifest at
// app/skill-manager.json, which the page zips itself when someone asks for the skill (the host
// that serves the page serves no .zip). The package is skill/ plus the kernel modules sm.mjs needs, found by
// following relative imports from the modules it loads.
//
//   node tools/build-skill.mjs      (npm run skill)
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join, resolve, relative } from 'node:path';
import JSZip from 'jszip';

const ROOT = resolve(import.meta.dirname, '..');
const NAME = 'skill-manager';
// What sm.mjs loads at run time; everything else comes in through their imports.
const ENTRIES = ['core/index.js', 'app/prompt.js', 'app/viewmodel.js', 'app/analysis.js'];
const IMPORT = /^\s*(?:import|export)\s[^'"]*?from\s+['"](\.[^'"]+)['"]/gm;

const lib = new Set();
(function follow(rel) {
  if (lib.has(rel)) return;
  lib.add(rel);
  const text = readFileSync(join(ROOT, rel), 'utf8');
  for (const m of text.matchAll(IMPORT)) follow(relative(ROOT, resolve(dirname(join(ROOT, rel)), m[1])).split('\\').join('/'));
})('skill/scripts/sm.mjs');
lib.delete('skill/scripts/sm.mjs');
for (const entry of ENTRIES) (function follow(rel) {
  if (lib.has(rel)) return;
  lib.add(rel);
  const text = readFileSync(join(ROOT, rel), 'utf8');
  for (const m of text.matchAll(IMPORT)) follow(relative(ROOT, resolve(dirname(join(ROOT, rel)), m[1])).split('\\').join('/'));
})(entry);

const outside = [...lib].filter(p => !/^(core|app)\/[a-z0-9-]+\.js$/.test(p));
if (outside.length) { console.error(`the skill would pull in files it must not: ${outside.join(', ')}`); process.exit(1); }

const zip = new JSZip();
const date = new Date('2026-01-01T00:00:00Z');            // fixed, so the same tree gives the same bytes
const manifest = [];
const put = (path, data) => {
  zip.file(`${NAME}/${path}`, data, { date, createFolders: false });   // no folder entries: JSZip would date them now
  manifest.push({ path: `${NAME}/${path}`, text: data.toString('utf8') });
};
put('SKILL.md', readFileSync(join(ROOT, 'skill/SKILL.md')));
put('scripts/sm.mjs', readFileSync(join(ROOT, 'skill/scripts/sm.mjs')));
for (const rel of [...lib].sort()) put(`scripts/lib/${rel}`, readFileSync(join(ROOT, rel)));

const bytes = await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE', compressionOptions: { level: 9 } });
mkdirSync(join(ROOT, 'dist'), { recursive: true });
writeFileSync(join(ROOT, 'dist', `${NAME}.zip`), bytes);
manifest.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
writeFileSync(join(ROOT, 'app', `${NAME}.json`), JSON.stringify({ name: NAME, files: manifest }) + '\n');
console.log(`dist/${NAME}.zip and app/${NAME}.json: ${lib.size + 2} files, ${(bytes.length / 1024).toFixed(0)} KiB zipped`);
