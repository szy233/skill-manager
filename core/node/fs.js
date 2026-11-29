// Read a folder into the kernel's Files map and write one back. The only part of core that needs Node.

import { readdir, readFile, writeFile, mkdir } from 'node:fs/promises';
import { join, dirname } from 'node:path';

const SKIP = new Set(['.git', 'node_modules', '.DS_Store']);
const TEXT = new Set(['md', 'py', 'sh', 'js', 'ts', 'json', 'yaml', 'yml', 'txt', 'csv']);
const strict = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });

/** Every file under `dir`, keyed by its path relative to `dir`. Text files are strings, the rest are bytes. */
export async function readDir(dir) {
  const files = new Map();
  async function visit(rel) {
    const entries = await readdir(join(dir, rel), { withFileTypes: true });
    entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
    for (const entry of entries) {
      if (SKIP.has(entry.name)) continue;
      const path = rel ? `${rel}/${entry.name}` : entry.name;
      if (entry.isDirectory()) { await visit(path); continue; }
      if (!entry.isFile()) continue;
      const bytes = new Uint8Array(await readFile(join(dir, path)));
      const ext = entry.name.includes('.') ? entry.name.split('.').pop().toLowerCase() : '';
      let value = bytes;
      if (TEXT.has(ext)) {
        try { value = strict.decode(bytes); } catch { value = bytes; }
      }
      files.set(path, value);
    }
  }
  await visit('');
  return files;
}

/** Write every file of the map under `dir`, creating folders as needed. */
export async function writeDir(dir, files) {
  for (const [path, value] of files) {
    if (path.startsWith('/') || path.split(/[\\/]/).some(seg => seg === '' || seg === '.' || seg === '..')) {
      throw new Error(`refusing to write ${JSON.stringify(path)}: it would land outside ${dir}`);
    }
    const full = join(dir, path);
    await mkdir(dirname(full), { recursive: true });
    await writeFile(full, value);
  }
}
