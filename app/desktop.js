// The desktop layer: when the page runs as an installed app, a skill folder on the computer is the
// original. It is read into the same entries a drop gives, and a landing is written back into it —
// only the files the landing changed, only if the disk still holds what the page read, and only
// after a copy of every file it replaces is kept outside the skill folder.
//
// Every function takes the platform's `desktop` namespace (or its `fs`) as an argument, so the
// tests run on a fake and nothing here reaches for a global.

import { isJunk, isJunkFolder } from './intake.js';
import { sha1Hex } from '../core/sha1.js';

const trim = p => String(p).replace(/\/+$/, '') || '/';
const join = (a, b) => (b ? `${trim(a)}/${b}` : trim(a));
const dirname = p => (p.includes('/') ? p.slice(0, p.lastIndexOf('/')) : '');
const basename = p => trim(p).split('/').pop();
function commonDir(paths) {
  if (!paths.length) return '';
  let prefix = paths[0].split('/');
  for (const p of paths.slice(1)) { const parts = p.split('/'); let i = 0; while (i < prefix.length && prefix[i] === parts[i]) i++; prefix = prefix.slice(0, i); }
  return prefix.join('/');
}

/**
 * Read a folder: { entries: [{ path, bytes }], skipped: [path], base }. Workspace path = entry path, and
 * the file on disk is `${base}/${path}`. A folder with a SKILL.md at its top is one skill: its own name
 * leads every path, as a drop gives. Junk (.git, .DS_Store …) is never read; symlinks are not followed.
 */
export async function readFolder(fs, root, { maxFiles = 2000, maxBytes = 20e6 } = {}) {
  root = trim(root);
  const st = await fs.stat(root);
  if (!st.isDirectory) throw new Error(`ENOTDIR: ${root}`);
  const single = await fs.exists(`${root}/SKILL.md`);
  const lead = single ? basename(root) : '';
  const entries = [], skipped = [];
  let bytes = 0;
  async function walk(dir, rel) {
    const list = (await fs.readdir(dir)).sort((a, b) => (a.isFile === b.isFile ? (a.name < b.name ? -1 : 1) : a.isFile ? -1 : 1));
    for (const e of list) {
      const path = rel ? `${rel}/${e.name}` : e.name;
      if (e.isSymbolicLink) { skipped.push(join(lead, path)); continue; }
      if (e.isDirectory) { if (!isJunkFolder(e.name)) await walk(`${dir}/${e.name}`, path); continue; }
      if (isJunk(path)) continue;
      if (entries.length >= maxFiles) { skipped.push(join(lead, path)); continue; }
      const data = await fs.readFile(`${dir}/${e.name}`);
      if (bytes + data.length > maxBytes) { skipped.push(join(lead, path)); continue; }
      bytes += data.length;
      entries.push({ path: lead ? `${lead}/${path}` : path, bytes: data });
    }
  }
  await walk(root, '');
  if (single) return { entries, skipped, base: dirname(root) || '/' };
  // A folder of skills: the folder that holds all their folders is the base.
  const parents = entries.filter(e => basename(e.path) === 'SKILL.md').map(e => dirname(dirname(e.path)));
  const common = parents.length && parents.every(Boolean) ? commonDir(parents) : '';
  if (!common) return { entries, skipped, base: root };
  return { entries: entries.filter(e => e.path.startsWith(common + '/')).map(e => ({ ...e, path: e.path.slice(common.length + 1) })), skipped, base: `${root}/${common}` };
}

/** What a write-back does to each file: [{ abs, rel, kind: 'create' | 'replace' | 'remove', before, after }]. Pure. */
export function planWrite({ base, changes }) {
  return changes.filter(c => c.before !== c.after).map(c => ({
    abs: join(base, c.path), rel: c.path, before: c.before, after: c.after,
    kind: c.before === null || c.before === undefined ? 'create' : c.after === null || c.after === undefined ? 'remove' : 'replace',
  }));
}

/** The files on disk that are not what the page read: [{ abs, why: 'changed' | 'missing' | 'exists' }]. */
export async function checkDisk(fs, plan) {
  const out = [];
  for (const p of plan) {
    const there = await fs.exists(p.abs);
    if (p.kind === 'create') { if (there) out.push({ abs: p.abs, why: 'exists' }); continue; }
    if (!there) { out.push({ abs: p.abs, why: 'missing' }); continue; }
    if ((await fs.readFile(p.abs, 'utf8')) !== p.before) out.push({ abs: p.abs, why: 'changed' });
  }
  return out;
}

/** Where the backups of the folder at `base` go: never inside it. */
export const backupRootFor = (home, base) => `${trim(home)}/.skill-manager/backups/${basename(base).replace(/[^A-Za-z0-9._-]/g, '_') || 'skills'}-${sha1Hex(trim(base)).slice(0, 6)}`;
/** A time as a folder name. */
export const stampOf = iso => String(iso).slice(0, 19).replace(/:/g, '-');

/**
 * Write a plan back: check the disk, copy what will be replaced or removed into `${backupRoot}/${stamp}/`,
 * write, then move removed files to the Trash. A changed disk rejects with ECHANGED and writes nothing;
 * a failing write puts back what was already written and rejects with EWRITE.
 * Returns { written, backups, trashed }.
 */
export async function writeBack(desktop, plan, { backupRoot, stamp }) {
  const { fs, shell } = desktop;
  const drift = await checkDisk(fs, plan);
  if (drift.length) { const e = new Error(`ECHANGED: ${drift.map(d => d.abs).join(', ')}`); e.drift = drift; throw e; }
  const backups = [];
  for (const p of plan.filter(x => x.kind !== 'create')) {
    const to = `${backupRoot}/${stamp}/${p.rel}`;
    await fs.mkdir(dirname(to), { recursive: true });
    await fs.writeFile(to, p.before, 'utf8');
    backups.push(to);
  }
  const written = [], trashed = [];
  try {
    for (const p of plan.filter(x => x.kind !== 'remove')) {
      await fs.mkdir(dirname(p.abs), { recursive: true });
      await fs.writeFile(p.abs, p.after, 'utf8');
      written.push(p.abs);
    }
  } catch (e) {
    // put back what was written: the replaced files from their backups, the created ones to the Trash
    for (const abs of written) {
      const p = plan.find(x => x.abs === abs);
      try { if (p.kind === 'replace') await fs.writeFile(abs, p.before, 'utf8'); else await shell.trashItem(abs); } catch { /* reported below */ }
    }
    throw new Error(`EWRITE: ${e && e.message} — what was written was put back; the backups are in ${backupRoot}/${stamp}`);
  }
  for (const p of plan.filter(x => x.kind === 'remove')) { await shell.trashItem(p.abs); trashed.push(p.abs); }
  return { written, backups, trashed };
}

const PICK = {
  darwin: 'osascript -e \'POSIX path of (choose folder with prompt "选择 skill 所在的文件夹")\'',
  win32: 'powershell -NoProfile -Command "Add-Type -AssemblyName System.Windows.Forms; $d = New-Object System.Windows.Forms.FolderBrowserDialog; if ($d.ShowDialog() -eq \'OK\') { $d.SelectedPath }"',
};
/** The system's own folder dialog, where there is one: the chosen folder, or null (cancelled, refused, elsewhere). */
export async function pickFolder(desktop) {
  try {
    const command = PICK[await desktop.os.platform()];
    if (!command) return null;
    const r = await desktop.childProcess.exec(command, { timeout: 600000 });
    const path = String(r.stdout || '').trim();
    return r.code === 0 && path ? path.replace(/[\\/]+$/, '') || path : null;
  } catch { return null; }
}

