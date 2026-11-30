// The desktop layer: when the page runs as an installed app, a skill folder on the computer is the
// original. It is read into the same entries a drop gives, and a landing is written back into it —
// only the files the landing changed, only if the disk still holds what the page read, and only
// after a copy of every file it replaces is kept outside the skill folder.
//
// Every function takes the platform's `desktop` namespace (or its `fs`) as an argument, so the
// tests run on a fake and nothing here reaches for a global.

import { isJunk, isJunkFolder } from './intake.js';
import { sha1Hex } from '../core/sha1.js';
import { parseFrontmatter } from '../core/frontmatter.js';
import { countWords, bodyOf } from '../core/words.js';

// Windows paths come back with backslashes; the platform takes forward ones everywhere, so every path is kept that way.
const trim = p => String(p).replace(/\\/g, '/').replace(/\/+$/, '') || '/';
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
 * Read a folder: { entries: [{ path, bytes }], skipped: [path], base, single }. Workspace path = entry path, and
 * the file on disk is `${base}/${path}`. A folder with a SKILL.md at its top is one skill: its own name
 * leads every path, as a drop gives. Junk (.git, .DS_Store …) is never read; symlinks are not followed.
 */
export async function readFolder(fs, root, { maxFiles = 2000, maxBytes = 20e6, only = null } = {}) {
  root = trim(root);
  const st = await fs.stat(root);
  if (!st.isDirectory) throw new Error(`ENOTDIR: ${root}`);
  const chosen = Array.isArray(only) && only.length ? new Set(only) : null;   // several skills of one place: just these folders
  const single = !chosen && await fs.exists(`${root}/SKILL.md`);
  const lead = single ? basename(root) : '';
  const entries = [], skipped = [];
  let bytes = 0;
  async function walk(dir, rel) {
    const list = (await fs.readdir(dir)).sort((a, b) => (a.isFile === b.isFile ? (a.name < b.name ? -1 : 1) : a.isFile ? -1 : 1));
    for (const e of list) {
      const path = rel ? `${rel}/${e.name}` : e.name;
      if (chosen && !rel && !(e.isDirectory && chosen.has(e.name))) continue;
      if (e.isSymbolicLink) { skipped.push(join(lead, path)); continue; }
      if (e.isDirectory) { if (!isJunkFolder(e.name)) await walk(`${dir}/${e.name}`, path); continue; }
      if (isJunk(path)) continue;
      if (entries.length >= maxFiles) { skipped.push(join(lead, path)); continue; }
      // the size first, so a big file is never read; a file that cannot be read is skipped, not fatal
      let data;
      try {
        const info = await fs.stat(`${dir}/${e.name}`);
        if (bytes + info.size > maxBytes) { skipped.push(join(lead, path)); continue; }
        data = await fs.readFile(`${dir}/${e.name}`);
      } catch { skipped.push(join(lead, path)); continue; }
      if (bytes + data.length > maxBytes) { skipped.push(join(lead, path)); continue; }
      bytes += data.length;
      entries.push({ path: lead ? `${lead}/${path}` : path, bytes: data });
    }
  }
  await walk(root, '');
  if (single) return { entries, skipped, base: dirname(root) || '/', single: true };
  if (chosen) return { entries, skipped, base: root, single: false };
  // A folder of skills: the folder that holds all their folders is the base.
  const parents = entries.filter(e => basename(e.path) === 'SKILL.md').map(e => dirname(dirname(e.path)));
  const common = parents.length && parents.every(Boolean) ? commonDir(parents) : '';
  if (!common) return { entries, skipped, base: root, single: false };
  return { entries: entries.filter(e => e.path.startsWith(common + '/')).map(e => ({ ...e, path: e.path.slice(common.length + 1) })), skipped, base: `${root}/${common}`, single: false };
}

/** What a write-back does to each file: [{ abs, rel, kind: 'create' | 'replace' | 'remove', before, after }]. Pure. */
export function planWrite({ base, changes }) {
  return changes.filter(c => c.before !== c.after).map(c => ({
    abs: join(base, c.path), rel: c.path, before: c.before, after: c.after,
    kind: c.before === null || c.before === undefined ? 'create' : c.after === null || c.after === undefined ? 'remove' : 'replace',
  }));
}

/**
 * The files of a plan that would land outside the folder the person opened: when that folder is one
 * skill, a new skill beside it is not in it. [rel]
 */
export function outsideOf(folder, plan, existing = new Set()) {
  if (!folder) return [];
  if (folder.single) {
    const own = basename(folder.root) + '/';
    return plan.filter(p => !p.rel.startsWith(own)).map(p => p.rel);
  }
  // Several skills chosen from one place: a skill there that was not chosen is not written; a new
  // skill folder (not on disk yet) may be.
  if (Array.isArray(folder.only) && folder.only.length) {
    const chosen = new Set(folder.only);
    return plan.filter(p => { const top = p.rel.split('/')[0]; return !chosen.has(top) && existing.has(top); }).map(p => p.rel);
  }
  return [];
}
/** The top folders of a plan's files that are already on disk under `base`. */
export async function existingTops(fs, base, plan) {
  const tops = [...new Set(plan.map(p => p.rel.split('/')[0]).filter(t => t && plan.some(p => p.rel.startsWith(t + '/'))))];
  const out = new Set();
  for (const t of tops) { try { if (await fs.exists(`${trim(base)}/${t}`)) out.add(t); } catch { /* unreadable: treated as there */ out.add(t); } }
  return out;
}

// Claude Code downloads the skills of the person's claude.ai account into .claude/skills/synced and never
// uploads them: an edit there is lost at the next sync. Those files are read, never written back.
const SYNCED = /(^|\/)\.claude\/skills\/synced(\/|$)/;
/** Whether the file at `rel` under `base` is one Claude Code syncs down from claude.ai. */
export const isSynced = (base, rel) => SYNCED.test(join(base, rel));
/** The files of a plan that are synced from claude.ai. [rel] */
export const syncedOf = plan => plan.filter(p => SYNCED.test(p.abs)).map(p => p.rel);
// Skills inside an installed plugin are replaced when the plugin updates: read, never written back.
const PLUGINS = /(^|\/)\.claude\/plugins(\/|$)/;
/** Whether the file at `rel` under `base` lies inside an installed plugin. */
export const isPlugin = (base, rel) => PLUGINS.test(join(base, rel));
/** The files of a plan that lie inside an installed plugin. [rel] */
export const pluginOf = plan => plan.filter(p => PLUGINS.test(p.abs)).map(p => p.rel);

// A byte-order mark is not a change.
const bare = t => String(t).replace(/^\uFEFF/, '');

/** The files on disk that are not what the page read: [{ abs, why: 'changed' | 'missing' | 'exists' }]. */
export async function checkDisk(fs, plan) {
  const out = [];
  for (const p of plan) {
    const there = await fs.exists(p.abs);
    if (p.kind === 'create') { if (there) out.push({ abs: p.abs, why: 'exists' }); continue; }
    if (!there) { out.push({ abs: p.abs, why: 'missing' }); continue; }
    if (bare(await fs.readFile(p.abs, 'utf8')) !== bare(p.before)) out.push({ abs: p.abs, why: 'changed' });
  }
  return out;
}

/** Where the backups of the folder at `base` go: never inside it. */
export const backupRootFor = (home, base) => `${trim(home)}/.skill-manager/backups/${basename(base).replace(/[^A-Za-z0-9._-]/g, '_') || 'skills'}-${sha1Hex(trim(base)).slice(0, 6)}`;
/** A time as a folder name. */
export const stampOf = iso => String(iso).slice(0, 19).replace(/:/g, '-');

/**
 * Write a plan back: check the disk, copy what will be replaced or removed into `${backupRoot}/${stamp}/`,
 * move removed files to the Trash, then write. A changed disk rejects with ECHANGED and writes nothing.
 * A Trash that refuses rejects with ETRASH, a failing write with EWRITE; either way what was already
 * done is put back first (files from their backups, created ones to the Trash), so the folder is as it was.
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
  const putBack = async () => {
    for (const abs of [...written].reverse()) {
      const p = plan.find(x => x.abs === abs);
      try { if (p.kind === 'replace') await fs.writeFile(abs, p.before, 'utf8'); else await shell.trashItem(abs); } catch { /* the backups stay */ }
    }
    for (const abs of trashed) {
      const p = plan.find(x => x.abs === abs);
      try { await fs.mkdir(dirname(abs), { recursive: true }); await fs.writeFile(abs, p.before, 'utf8'); } catch { /* the backups stay */ }
    }
  };
  // The Trash first: it can refuse (no Trash on some volumes), and then nothing is written yet.
  for (const p of plan.filter(x => x.kind === 'remove')) {
    try { await shell.trashItem(p.abs); trashed.push(p.abs); }
    catch (e) { await putBack(); throw new Error(`ETRASH: ${e && e.message} — the Trash did not take ${p.abs}; nothing was changed`); }
  }
  try {
    for (const p of plan.filter(x => x.kind !== 'remove')) {
      await fs.mkdir(dirname(p.abs), { recursive: true });
      await fs.writeFile(p.abs, p.after, 'utf8');
      written.push(p.abs);
    }
  } catch (e) {
    await putBack();
    throw new Error(`EWRITE: ${e && e.message} — what was written was put back; the backups are in ${backupRoot}/${stamp}`);
  }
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
    return r.code === 0 && path ? trim(path) : null;
  } catch { return null; }
}


// ---------- finding the skills on this computer ----------
// The places Claude Code reads skills from, and the folders this person has opened before. Only
// SKILL.md files are read, only their start matters, and every place that cannot be read is skipped.
const MAX_SKILL_BYTES = 200 * 1024, MAX_PER_PLACE = 200, MAX_FOLDERS = 500;   // folders looked into per remembered folder
const VERSIONISH = /^(v?\d+(\.\d+)*([-+.].*)?|[0-9a-f]{7,40})$/i;

function firstSentence(text) {
  const t = String(text || '').replace(/\s+/g, ' ').trim();
  const m = /^.*?[。！？.!?](?=\s|$)/u.exec(t);
  const s = m ? m[0] : t;
  return s.length > 120 ? s.slice(0, 119) + '…' : s;
}
async function children(fs, dir) {
  try { return (await fs.readdir(dir)).filter(e => e.isDirectory && !e.isSymbolicLink).map(e => e.name).sort(); }
  catch { return null; }
}
/** One skill folder, read: { name, folder, dir, description, words }, or null when its SKILL.md cannot be read. */
async function readSkill(fs, dir) {
  try {
    const info = await fs.stat(`${dir}/SKILL.md`);
    if (!info.isFile || info.size > MAX_SKILL_BYTES) return null;
    const text = await fs.readFile(`${dir}/SKILL.md`, 'utf8');
    const { meta } = parseFrontmatter(text);
    const folder = basename(dir);
    const name = typeof meta.name === 'string' && meta.name.trim() ? meta.name.trim() : folder;
    return { name, folder, dir, description: firstSentence(meta.description), words: countWords(bodyOf(text)) };
  } catch { return null; }
}
const hasSkill = async (fs, dir) => { try { return await fs.exists(`${dir}/SKILL.md`); } catch { return false; } };
/** The skill folders directly under `dir`, read. */
async function skillsIn(fs, dir, skip = () => false) {
  const out = [];
  for (const name of (await children(fs, dir)) || []) {
    if (out.length >= MAX_PER_PLACE) break;
    if (skip(name) || isJunkFolder(name) || !(await hasSkill(fs, `${dir}/${name}`))) continue;
    const s = await readSkill(fs, `${dir}/${name}`);
    if (s) out.push(s);
  }
  return out;
}
/** The name a plugin goes by: its plugin.json, else the folder above skills/ (above a version folder). */
async function pluginName(fs, dir) {
  try {
    const j = JSON.parse(await fs.readFile(`${dir}/.claude-plugin/plugin.json`, 'utf8'));
    if (j && typeof j.name === 'string' && j.name.trim()) return j.name.trim().slice(0, 80);
  } catch { /* no manifest */ }
  const own = basename(dir);
  return VERSIONISH.test(own) ? basename(dirname(dir)) || own : own;
}

/**
 * The skills on this computer, by where they are: { groups, skipped }. A group is the folder that holds
 * skill folders — { dir, kind: 'mine' | 'synced' | 'plugin' | 'recent', label, readOnly, skills }; skills
 * are [{ name, folder, dir, description, words }]. `recent` are folders opened before; one that cannot be
 * read is named in `skipped`. A skill found from two places is listed once, under the first.
 */
export async function findSkills(fs, { home, recent = [] } = {}) {
  home = trim(home);
  const groups = [], skipped = [], seen = new Set();
  const add = (g) => {
    const skills = g.skills.filter(s => !seen.has(s.dir));
    for (const s of skills) seen.add(s.dir);
    if (skills.length) groups.push({ ...g, skills });
  };
  const own = `${home}/.claude/skills`;
  add({ dir: own, kind: 'mine', label: '', readOnly: false, skills: await skillsIn(fs, own, n => n === 'synced') });
  add({ dir: `${own}/synced`, kind: 'synced', label: '', readOnly: true, skills: await skillsIn(fs, `${own}/synced`) });

  const plugins = [];
  let budget = MAX_PER_PLACE, looked = 0;
  async function walkPlugins(dir, depth) {
    if (depth > 6 || budget <= 0 || looked >= MAX_FOLDERS) return;
    looked++;
    for (const name of (await children(fs, dir)) || []) {
      if (looked >= MAX_FOLDERS) return;
      if (name.startsWith('.') || isJunkFolder(name) || (depth === 0 && name === 'marketplaces')) continue;
      if (name === 'skills') {
        const skills = (await skillsIn(fs, `${dir}/skills`)).slice(0, budget);
        budget -= skills.length;
        if (skills.length) plugins.push({ dir: `${dir}/skills`, kind: 'plugin', label: await pluginName(fs, dir), readOnly: true, skills });
        continue;
      }
      await walkPlugins(`${dir}/${name}`, depth + 1);
    }
  }
  await walkPlugins(`${home}/.claude/plugins`, 0);
  plugins.forEach(add);

  for (const raw of recent) {
    const root = trim(raw);
    let isDir = false;
    try { isDir = (await fs.stat(root)).isDirectory; } catch { isDir = false; }
    if (!isDir) { skipped.push(root); continue; }
    const readOnly = SYNCED.test(root) || PLUGINS.test(root);
    if (await hasSkill(fs, root)) {
      const s = await readSkill(fs, root);
      if (s) add({ dir: dirname(root) || '/', kind: 'recent', label: basename(root), readOnly, skills: [s] });
      continue;
    }
    const found = new Map();                       // holding folder -> skills
    let count = 0, visited = 0;
    async function walk(dir, depth) {
      if (depth > 3 || count >= MAX_PER_PLACE || visited >= MAX_FOLDERS) return;
      visited++;
      const names = await children(fs, dir);
      if (names === null) { if (dir === root) skipped.push(root); return; }
      for (const name of names) {
        if (isJunkFolder(name) || (name.startsWith('.') && name !== '.claude')) continue;
        const sub = `${dir}/${name}`;
        if (visited >= MAX_FOLDERS) return;
        if (await hasSkill(fs, sub)) {
          const s = await readSkill(fs, sub);
          if (s && count < MAX_PER_PLACE) { count++; if (!found.has(dir)) found.set(dir, []); found.get(dir).push(s); }
          continue;
        }
        await walk(sub, depth + 1);
      }
    }
    await walk(root, 0);
    for (const dir of [...found.keys()].sort()) add({ dir, kind: 'recent', label: basename(root), readOnly: readOnly || SYNCED.test(dir) || PLUGINS.test(dir), skills: found.get(dir) });
  }
  return { groups, skipped };
}

// ---------- a repository run by its own flow exports its own bundle ----------
// A governed config (landing: "export") may say how its bundle is made:
//   "bundle": { "command": "node tools/export_bundle.mjs", "file": "dist/skills.bundle.json" }
// The page runs that command in the folder holding the config — only after the person pressed a
// button that shows the command and the folder — and opens the file it wrote. The bundle carries the
// repository's own unit ids, which reading the folder directly would not.

/** The bundle command of a governed config, checked: { command, file } or null. */
export function bundleSpec(config) {
  const b = config && config.landing === 'export' ? config.bundle : null;
  if (!b || typeof b !== 'object') return null;
  const { command, file } = b;
  if (typeof command !== 'string' || !command.trim() || command.length > 500 || /[\u0000-\u001f]/.test(command)) return null;
  if (typeof file !== 'string' || !file.endsWith('.json') || file.length > 300 || file.startsWith('/') || /^[A-Za-z]:/.test(file)
      || file.split(/[\\/]/).some(p => p === '..' || p === '')) return null;
  return { command: command.trim(), file };
}

/**
 * The command line to run: on a Mac and on Linux through the person's login shell, so that what their
 * terminal finds on the PATH (node from nvm or Homebrew) is found here too; on Windows as it is.
 */
export function shellCommand(platform, command) {
  if (platform === 'win32') return command;
  const quoted = `'${command.replace(/'/g, `'\\''`)}'`;
  return platform === 'darwin' ? `/bin/zsh -ilc ${quoted}` : `/bin/bash -lc ${quoted}`;
}

/** Run the bundle command in `dir` and read the bundle it wrote: its text, or an EBUNDLE error saying why. */
export async function runBundle(desktop, { dir, spec, platform }) {
  let r;
  try { r = await desktop.childProcess.exec(shellCommand(platform, spec.command), { cwd: dir, timeout: 180000 }); }
  catch (e) { throw new Error(`EBUNDLE: the command did not start (${e && e.message})`); }
  const said = String(r.stderr || r.stdout || '').trim().split('\n').slice(-6).join('\n').slice(-800);
  if (r.code !== 0) throw new Error(`EBUNDLE: the command stopped with code ${r.code}${said ? `: ${said}` : ''}`);
  const path = `${trim(dir)}/${spec.file.replace(/\\/g, '/')}`;
  try { return await desktop.fs.readFile(path, 'utf8'); }
  catch (e) { throw new Error(`EBUNDLE: the command ran but ${spec.file} could not be read (${e && e.message})`); }
}
