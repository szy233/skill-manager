// P7: the desktop layer — a folder on the computer in, a landing written back with backups.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFolder, planWrite, checkDisk, writeBack, backupRootFor, pickFolder, outsideOf, syncedOf, isSynced, bundleSpec, shellCommand, runBundle, findSkills, existingTops, pluginOf, isPlugin } from '../app/desktop.js';
import { readEntries } from '../app/intake.js';
import { fakeDesktop } from './helpers/fake-desktop.js';

const SKILL = '---\nname: notes\ndescription: d\n---\n# Notes\n\n1. One rule.\n';

test('a folder that is one skill reads as that skill, its folder name leading, and maps back to the disk', async () => {
  const d = fakeDesktop({ files: { '~/skills/notes/SKILL.md': SKILL, '~/skills/notes/references/a.md': '# A\n', '~/skills/notes/.DS_Store': 'x', '~/skills/notes/.git/config': 'x', '~/skills/other/SKILL.md': SKILL } });
  const r = await readFolder(d.fs, '~/skills/notes/');
  assert.equal(r.base, '~/skills');
  assert.deepEqual(r.entries.map(e => e.path).sort(), ['notes/SKILL.md', 'notes/references/a.md']);
  const read = readEntries(r.entries);
  assert.equal(read.ok, true);
  assert.deepEqual([...read.files.keys()].sort(), ['notes/SKILL.md', 'notes/references/a.md'], 'what the page opens is what the disk holds, path for path');
});

test('a folder of skills reads them all, relative to the folder; a deeper common folder becomes the base', async () => {
  const d = fakeDesktop({ files: { '~/.claude/skills/a/SKILL.md': SKILL.replace('notes', 'a'), '~/.claude/skills/b/SKILL.md': SKILL.replace('notes', 'b'), '~/.claude/skills/README.txt': 'x' } });
  const r = await readFolder(d.fs, '~/.claude/skills');
  assert.equal(r.base, '~/.claude/skills');
  assert.deepEqual([...readEntries(r.entries).files.keys()].sort(), ['a/SKILL.md', 'b/SKILL.md']);
  const deep = fakeDesktop({ files: { '~/w/x/a/SKILL.md': SKILL, '~/w/x/b/SKILL.md': SKILL } });
  const r2 = await readFolder(deep.fs, '~/w');
  assert.equal(r2.base, '~/w/x');
  assert.deepEqual(r2.entries.map(e => e.path).sort(), ['a/SKILL.md', 'b/SKILL.md']);
});

test('limits: too many files or too many bytes are skipped and named; symlinks are not followed', async () => {
  const files = { '~/s/notes/SKILL.md': SKILL };
  for (let i = 0; i < 12; i++) files[`~/s/notes/references/r${i}.md`] = '# R\n';
  const d = fakeDesktop({ files });
  d.link('~/s/notes/references');
  const r = await readFolder(d.fs, '~/s/notes', { maxFiles: 5 });
  assert.deepEqual(r.entries.map(e => e.path), ['notes/SKILL.md'], 'the linked folder is not entered');
  assert.ok(r.skipped.includes('notes/references'));
  const d2 = fakeDesktop({ files });
  const r2 = await readFolder(d2.fs, '~/s/notes', { maxFiles: 5 });
  assert.equal(r2.entries.length, 5);
  assert.equal(r2.skipped.length, 8);
  const r3 = await readFolder(d2.fs, '~/s/notes', { maxBytes: 70 });
  assert.ok(r3.entries.length < 13 && r3.skipped.length > 0);
  await assert.rejects(readFolder(fakeDesktop().fs, '~/nothing'), /ENOENT/);
});

test('a landing is written back: backups first, then the files; a new file is created, a removed one goes to the Trash', async () => {
  const d = fakeDesktop({ files: { '~/s/notes/SKILL.md': SKILL, '~/s/notes/old.md': '# Old\n' } });
  const plan = planWrite({ base: '~/s', changes: [
    { path: 'notes/SKILL.md', before: SKILL, after: SKILL.replace('One rule', 'One better rule') },
    { path: 'gamma/SKILL.md', before: null, after: '# G\n' },
    { path: 'notes/old.md', before: '# Old\n', after: null },
  ] });
  assert.deepEqual(plan.map(p => [p.abs, p.kind]), [['~/s/notes/SKILL.md', 'replace'], ['~/s/gamma/SKILL.md', 'create'], ['~/s/notes/old.md', 'remove']]);
  assert.deepEqual(await checkDisk(d.fs, plan), []);
  const root = backupRootFor('/Users/me', '~/s');
  assert.match(root, /^\/Users\/me\/\.skill-manager\/backups\/s-[0-9a-f]{6}$/);
  const r = await writeBack(d, plan, { backupRoot: root, stamp: '2026-11-30T01-02-03' });
  assert.match(d.text('~/s/notes/SKILL.md'), /One better rule/);
  assert.equal(d.text('~/s/gamma/SKILL.md'), '# G\n');
  assert.equal(d.text('~/s/notes/old.md'), undefined);
  assert.deepEqual(d.trash.map(t => t[0]), ['~/s/notes/old.md']);
  assert.equal(d.text(`${root}/2026-11-30T01-02-03/notes/SKILL.md`), SKILL);
  assert.equal(d.text(`${root}/2026-11-30T01-02-03/notes/old.md`), '# Old\n');
  assert.deepEqual(r.written.sort(), ['~/s/gamma/SKILL.md', '~/s/notes/SKILL.md']);
  assert.deepEqual(r.trashed, ['~/s/notes/old.md']);
  assert.equal(r.backups.length, 2);
  assert.ok(![...d.disk.keys()].some(k => k.startsWith('~/s/') && k.includes('.skill-manager')), 'no backup inside the skill folder');
});

test('a file changed on disk since it was read stops the whole write', async () => {
  const d = fakeDesktop({ files: { '~/s/notes/SKILL.md': SKILL + '\nEdited elsewhere.\n', '~/s/gamma/SKILL.md': 'already here' } });
  const plan = planWrite({ base: '~/s', changes: [{ path: 'notes/SKILL.md', before: SKILL, after: 'x' }, { path: 'gamma/SKILL.md', before: null, after: 'y' }, { path: 'notes/gone.md', before: '# G\n', after: 'z' }] });
  assert.deepEqual((await checkDisk(d.fs, plan)).map(x => [x.abs, x.why]), [['~/s/notes/SKILL.md', 'changed'], ['~/s/gamma/SKILL.md', 'exists'], ['~/s/notes/gone.md', 'missing']]);
  await assert.rejects(writeBack(d, plan, { backupRoot: '/b', stamp: 's' }), /ECHANGED/);
  assert.match(d.text('~/s/notes/SKILL.md'), /Edited elsewhere/);
  assert.equal(d.fs.writes, 0);
});

test('a write that fails half way puts back what it wrote', async () => {
  const d = fakeDesktop({ files: { '~/s/a/SKILL.md': 'A0', '~/s/b/SKILL.md': 'B0' }, failWrite: (p) => p === '~/s/b/SKILL.md' });
  const plan = planWrite({ base: '~/s', changes: [{ path: 'a/SKILL.md', before: 'A0', after: 'A1' }, { path: 'b/SKILL.md', before: 'B0', after: 'B1' }, { path: 'c/SKILL.md', before: null, after: 'C1' }] });
  await assert.rejects(writeBack(d, plan, { backupRoot: '/b', stamp: 's' }), /EWRITE/);
  assert.equal(d.text('~/s/a/SKILL.md'), 'A0');
  assert.equal(d.text('~/s/b/SKILL.md'), 'B0');
  assert.equal(d.text('~/s/c/SKILL.md'), undefined);
});

test('the folder picker: the system dialog on a Mac, null when cancelled or elsewhere', async () => {
  assert.equal(await pickFolder(fakeDesktop({ folderPick: '/Users/me/skills/' })), '/Users/me/skills');
  const mac = fakeDesktop({ folderPick: null });
  assert.equal(await pickFolder(mac), null);
  assert.match(mac.commands[0], /^osascript -e /);
  assert.equal(await pickFolder(fakeDesktop({ platform: 'linux', folderPick: '/x' })), null);
  const win = fakeDesktop({ platform: 'win32', folderPick: 'C:\\Users\\me\\skills' });
  assert.equal(await pickFolder(win), 'C:/Users/me/skills', 'kept with forward slashes (review I5)');
  assert.match(win.commands[0], /^powershell /);
  assert.equal(await pickFolder({ os: { platform: async () => 'darwin' }, childProcess: { exec: async () => { throw new Error('ENOSYS: off'); } } }), null);
});

// ---- review fixes ----
test('review I2: a one-skill folder says so, and a write outside it is refused before anything is written', async () => {
  const d = fakeDesktop({ files: { '~/Desktop/my-skill/SKILL.md': SKILL.replace('notes', 'my-skill') } });
  const r = await readFolder(d.fs, '~/Desktop/my-skill');
  assert.equal(r.single, true);
  const plan = planWrite({ base: r.base, changes: [{ path: 'recipes/SKILL.md', before: null, after: '# R\n' }] });
  assert.deepEqual(outsideOf({ single: true, root: '~/Desktop/my-skill', base: r.base }, plan), ['recipes/SKILL.md']);
  assert.deepEqual(outsideOf({ single: true, root: '~/Desktop/my-skill', base: r.base }, planWrite({ base: r.base, changes: [{ path: 'my-skill/references/a.md', before: null, after: '# A\n' }] })), []);
  assert.deepEqual(outsideOf({ single: false, root: '~/s', base: '~/s' }, plan), []);
  assert.equal((await readFolder(fakeDesktop({ files: { '~/s/a/SKILL.md': SKILL } }).fs, '~/s')).single, false);
});

test('review I3: when the Trash cannot take a file, nothing stays changed and the reason says so', async () => {
  const d = fakeDesktop({ files: { '~/s/a/SKILL.md': 'A1', '~/s/g/SKILL.md': 'G' }, failTrash: true });
  const plan = planWrite({ base: '~/s', changes: [{ path: 'a/SKILL.md', before: 'A1', after: 'A0' }, { path: 'g/SKILL.md', before: 'G', after: null }] });
  await assert.rejects(writeBack(d, plan, { backupRoot: '/b', stamp: 's' }), /ETRASH/);
  assert.equal(d.text('~/s/a/SKILL.md'), 'A1', 'the replaced file is as it was');
  assert.equal(d.text('~/s/g/SKILL.md'), 'G');
  // a write failing after a file went to the Trash brings that file back from its backup
  const d2 = fakeDesktop({ files: { '~/s/a/SKILL.md': 'A1', '~/s/g/SKILL.md': 'G' }, failWrite: p => p === '~/s/a/SKILL.md' });
  await assert.rejects(writeBack(d2, plan, { backupRoot: '/b', stamp: 's' }), /EWRITE/);
  assert.equal(d2.text('~/s/g/SKILL.md'), 'G');
  assert.equal(d2.text('~/s/a/SKILL.md'), 'A1');
});

test('review I4: a file that cannot be read, or is too big, is skipped and named; the rest opens', async () => {
  const files = { '~/s/notes/SKILL.md': SKILL, '~/s/notes/references/big.md': 'x'.repeat(500), '~/s/notes/references/locked.md': '# L\n', '~/s/notes/references/ok.md': '# OK\n' };
  const d = fakeDesktop({ files, failRead: p => (p.endsWith('locked.md') ? 'EACCES' : null) });
  const r = await readFolder(d.fs, '~/s/notes', { maxBytes: 200 });
  assert.deepEqual(r.entries.map(e => e.path).sort(), ['notes/SKILL.md', 'notes/references/ok.md']);
  assert.deepEqual(r.skipped.sort(), ['notes/references/big.md', 'notes/references/locked.md']);
});

test('review I5: Windows paths are read with forward slashes, so the skill keeps its name and its place', async () => {
  const d = fakeDesktop({ files: { 'C:/Users/me/skills/a/SKILL.md': SKILL.replace('notes', 'a') }, platform: 'win32', folderPick: 'C:\\Users\\me\\skills\\a' });
  const root = await pickFolder(d);
  assert.equal(root, 'C:/Users/me/skills/a');
  const r = await readFolder(d.fs, root);
  assert.equal(r.base, 'C:/Users/me/skills');
  assert.deepEqual(r.entries.map(e => e.path), ['a/SKILL.md']);
  assert.equal(planWrite({ base: r.base, changes: [{ path: 'a/SKILL.md', before: 'x', after: 'y' }] })[0].abs, 'C:/Users/me/skills/a/SKILL.md');
  assert.match(backupRootFor('C:\\Users\\me', r.base), /^C:\/Users\/me\/\.skill-manager\/backups\/skills-[0-9a-f]{6}$/);
  assert.equal((await readFolder(d.fs, 'C:\\Users\\me\\skills\\a')).base, 'C:/Users/me/skills');
});

test('review M8: a file that starts with a byte-order mark is not taken for one changed elsewhere', async () => {
  const d = fakeDesktop({ files: { '~/s/a/SKILL.md': '\uFEFF' + SKILL } });
  const read = readEntries((await readFolder(d.fs, '~/s/a')).entries);
  const plan = planWrite({ base: '~/s', changes: [{ path: 'a/SKILL.md', before: read.files.get('a/SKILL.md'), after: SKILL + 'more\n' }] });
  assert.deepEqual(await checkDisk(d.fs, plan), []);
});

test('skills that Claude Code downloads from claude.ai (.claude/skills/synced) are never written back', () => {
  const plan = planWrite({ base: '~/.claude/skills', changes: [
    { path: 'synced/theirs/SKILL.md', before: 'a', after: 'b' },
    { path: 'mine/SKILL.md', before: 'a', after: 'b' },
    { path: 'synced/new/SKILL.md', before: null, after: 'c' },
  ] });
  assert.deepEqual(syncedOf(plan), ['synced/theirs/SKILL.md', 'synced/new/SKILL.md']);
  assert.deepEqual(syncedOf(planWrite({ base: '/Users/me/.claude/skills/synced', changes: [{ path: 'x/SKILL.md', before: 'a', after: 'b' }] })), ['x/SKILL.md']);
  assert.deepEqual(syncedOf(planWrite({ base: 'C:/Users/me/.claude/skills', changes: [{ path: 'synced/x/SKILL.md', before: 'a', after: 'b' }] })), ['synced/x/SKILL.md']);
  assert.deepEqual(syncedOf(planWrite({ base: '~/notes/synced', changes: [{ path: 'x/SKILL.md', before: 'a', after: 'b' }] })), [], 'only the folder Claude Code syncs into');
  assert.equal(isSynced('~/.claude/skills', 'synced/theirs/SKILL.md'), true);
  assert.equal(isSynced('~/.claude/skills', 'mine/SKILL.md'), false);
});

// ---- a governed repository exports its own bundle ----
test('a governed config may name the command that writes its bundle; anything odd in it is refused', () => {
  assert.deepEqual(bundleSpec({ landing: 'export', bundle: { command: 'node tools/export_bundle.mjs', file: 'dist/x.bundle.json' } }), { command: 'node tools/export_bundle.mjs', file: 'dist/x.bundle.json' });
  for (const bundle of [undefined, null, 'x', { command: '' , file: 'a.json' }, { command: 'a\nb', file: 'a.json' }, { command: 'x'.repeat(501), file: 'a.json' },
    { command: 'x', file: '../a.json' }, { command: 'x', file: '/abs/a.json' }, { command: 'x', file: 'a.txt' }, { command: 'x' }]) {
    assert.equal(bundleSpec({ landing: 'export', bundle }), null, JSON.stringify(bundle));
  }
  assert.equal(bundleSpec({ landing: 'direct', bundle: { command: 'x', file: 'a.json' } }), null, 'only for a folder its own flow governs');
});

test('the command runs in a login shell on a Mac (where node lives on the PATH), plainly on Windows', () => {
  assert.equal(shellCommand('darwin', "node tools/export_bundle.mjs"), "/bin/zsh -ilc 'node tools/export_bundle.mjs'");
  assert.equal(shellCommand('darwin', "echo 'a'"), "/bin/zsh -ilc 'echo '\\''a'\\'''");
  assert.equal(shellCommand('linux', 'make bundle'), "/bin/bash -lc 'make bundle'");
  assert.equal(shellCommand('win32', 'node tools\\export.mjs'), 'node tools\\export.mjs');
});

test('running it reads the bundle it wrote; a failure says what the command printed', async () => {
  const ok = fakeDesktop({ onExec: (cmd, options, { disk, enc }) => { disk.set(`${options.cwd}/dist/b.json`, enc.encode('{"format":"x"}')); return { stdout: 'wrote it', stderr: '', code: 0 }; } });
  const spec = { command: 'node tools/export_bundle.mjs', file: 'dist/b.json' };
  assert.equal(await runBundle(ok, { dir: '~/repo', spec, platform: 'darwin' }), '{"format":"x"}');
  assert.match(ok.commands[0], /^\/bin\/zsh -ilc 'node tools\/export_bundle\.mjs'$/);
  const bad = fakeDesktop({ onExec: () => ({ stdout: '', stderr: 'Error: Cannot find module x\n    at line 1', code: 1 }) });
  await assert.rejects(runBundle(bad, { dir: '~/repo', spec, platform: 'darwin' }), /EBUNDLE: .*Cannot find module x/);
  const silent = fakeDesktop({ onExec: () => ({ stdout: '', stderr: '', code: 0 }) });
  await assert.rejects(runBundle(silent, { dir: '~/repo', spec, platform: 'darwin' }), /EBUNDLE: .*dist\/b\.json/);
});

// ---------- finding skills ----------
const sk = (name, description = `${name} does things. More words here.`) => `---\nname: ${name}\ndescription: ${description}\n---\n# ${name}\n\none two three\n`;
const H = '/Users/me';

test('findSkills: personal, synced and plugin skills each make a group; synced and plugin ones are read-only', async () => {
  const d = fakeDesktop({ files: {
    [`${H}/.claude/skills/alpha/SKILL.md`]: sk('alpha', 'Alpha notes. Second sentence.'),
    [`${H}/.claude/skills/beta/SKILL.md`]: sk('beta'),
    [`${H}/.claude/skills/synced/gamma/SKILL.md`]: sk('gamma'),
    [`${H}/.claude/plugins/cache/mkt/tools/1.0.0/skills/delta/SKILL.md`]: sk('delta'),
  } });
  const { groups, skipped } = await findSkills(d.fs, { home: H });
  assert.deepEqual(skipped, []);
  const by = Object.fromEntries(groups.map(g => [g.kind, g]));
  assert.deepEqual(by.mine.skills.map(s => s.name), ['alpha', 'beta']);
  assert.equal(by.mine.dir, `${H}/.claude/skills`);
  assert.equal(by.mine.readOnly, false);
  assert.deepEqual(by.synced.skills.map(s => s.name), ['gamma']);
  assert.equal(by.synced.readOnly, true);
  assert.deepEqual(by.plugin.skills.map(s => s.name), ['delta']);
  assert.equal(by.plugin.readOnly, true);
  assert.equal(by.plugin.label, 'tools');
  const alpha = by.mine.skills[0];
  assert.equal(alpha.description, 'Alpha notes.');
  assert.equal(alpha.folder, 'alpha');
  assert.equal(alpha.dir, `${H}/.claude/skills/alpha`);
  assert.equal(alpha.words, 5);   // the body below the frontmatter, counted as everywhere else
});

test('findSkills: a remembered repository is searched a few levels down, skipping .git and node_modules', async () => {
  const d = fakeDesktop({ files: {
    '/Users/me/code/repo/skills/one/SKILL.md': sk('one'),
    '/Users/me/code/repo/skills/two/SKILL.md': sk('two'),
    '/Users/me/code/repo/node_modules/x/SKILL.md': sk('x'),
    '/Users/me/code/repo/.git/y/SKILL.md': sk('y'),
    '/Users/me/code/repo/.claude/skills/three/SKILL.md': sk('three'),
  } });
  const { groups } = await findSkills(d.fs, { home: H, recent: ['/Users/me/code/repo'] });
  const recent = groups.filter(g => g.kind === 'recent');
  assert.deepEqual(recent.map(g => [g.dir, g.skills.map(s => s.name)]), [
    ['/Users/me/code/repo/.claude/skills', ['three']],
    ['/Users/me/code/repo/skills', ['one', 'two']],
  ]);
  assert.ok(recent.every(g => g.label === 'repo' && g.readOnly === false));
});

test('findSkills: a skill found twice is listed once; a remembered folder that is gone is skipped and named', async () => {
  const d = fakeDesktop({ files: { [`${H}/.claude/skills/alpha/SKILL.md`]: sk('alpha') } });
  const { groups, skipped } = await findSkills(d.fs, { home: H, recent: [`${H}/.claude/skills`, '/Users/me/gone'] });
  assert.equal(groups.length, 1);
  assert.equal(groups[0].kind, 'mine');
  assert.deepEqual(skipped, ['/Users/me/gone']);
});

test('findSkills: a remembered folder that is itself a skill is listed under the folder that holds it', async () => {
  const d = fakeDesktop({ files: { '/Users/me/work/solo/SKILL.md': sk('solo'), '/Users/me/work/other/SKILL.md': sk('other') } });
  const { groups } = await findSkills(d.fs, { home: H, recent: ['/Users/me/work/solo'] });
  assert.deepEqual(groups.map(g => [g.dir, g.label, g.skills.map(s => s.folder)]), [['/Users/me/work', 'solo', ['solo']]]);
});

test('findSkills: no frontmatter name falls back to the folder name; text from disk stays text; Windows paths use forward slashes', async () => {
  const d = fakeDesktop({ home: 'C:\\Users\\me', files: { 'C:/Users/me/.claude/skills/raw/SKILL.md': '# <b>Raw</b>\n\nbody\n' } });
  const { groups } = await findSkills(d.fs, { home: 'C:\\Users\\me' });
  assert.equal(groups[0].dir, 'C:/Users/me/.claude/skills');
  assert.equal(groups[0].skills[0].name, 'raw');
  assert.equal(groups[0].skills[0].description, '');
});

test('findSkills: an unreadable or oversized SKILL.md is left out, and nothing throws', async () => {
  const d = fakeDesktop({ files: {
    [`${H}/.claude/skills/ok/SKILL.md`]: sk('ok'),
    [`${H}/.claude/skills/big/SKILL.md`]: 'x'.repeat(300 * 1024),
    [`${H}/.claude/skills/locked/SKILL.md`]: sk('locked'),
  }, failRead: p => (p.includes('/locked/') ? 'EACCES' : null) });
  const { groups } = await findSkills(d.fs, { home: H });
  assert.deepEqual(groups[0].skills.map(s => s.name), ['ok']);
});

// ---------- opening several skills of one place ----------
test('readFolder with only: reads just the chosen skill folders, relative to their place', async () => {
  const d = fakeDesktop({ files: { '~/s/a/SKILL.md': SKILL, '~/s/b/SKILL.md': SKILL, '~/s/c/SKILL.md': SKILL, '~/s/b/references/r.md': 'R' } });
  const r = await readFolder(d.fs, '~/s', { only: ['a', 'b'] });
  assert.deepEqual(r.entries.map(e => e.path), ['a/SKILL.md', 'b/SKILL.md', 'b/references/r.md']);
  assert.equal(r.base, '~/s');
  assert.equal(r.single, false);
});

test('several skills opened together: a write into one not chosen is refused; a new skill folder is not', async () => {
  const d = fakeDesktop({ files: { '~/s/a/SKILL.md': SKILL, '~/s/b/SKILL.md': SKILL, '~/s/c/SKILL.md': SKILL } });
  const folder = { root: '~/s', base: '~/s', single: false, only: ['a', 'b'] };
  const plan = planWrite({ base: '~/s', changes: [
    { path: 'a/SKILL.md', before: SKILL, after: SKILL + 'x\n' },
    { path: 'c/references/n.md', before: null, after: 'N' },
    { path: 'fresh/SKILL.md', before: null, after: SKILL },
  ] });
  const existing = await existingTops(d.fs, '~/s', plan);
  assert.deepEqual([...existing].sort(), ['a', 'c']);
  assert.deepEqual(outsideOf(folder, plan, existing), ['c/references/n.md']);
  assert.deepEqual(outsideOf({ ...folder, only: undefined }, plan, existing), [], 'a folder opened whole may write anywhere in it');
});

test('skills inside plugins are read but never written back: a plugin update would replace them', () => {
  const plan = planWrite({ base: '/Users/me/.claude/plugins/cache/m/tools/1.0.0/skills', changes: [{ path: 'delta/SKILL.md', before: 'a', after: 'b' }] });
  assert.deepEqual(pluginOf(plan), ['delta/SKILL.md']);
  assert.deepEqual(pluginOf(planWrite({ base: '/Users/me/.claude/skills', changes: [{ path: 'a/SKILL.md', before: 'a', after: 'b' }] })), []);
  assert.equal(isPlugin('/Users/me/.claude/plugins/cache/m/tools/1.0.0/skills', 'delta/SKILL.md'), true);
  assert.equal(isPlugin('/Users/me/code/plugins', 'x/SKILL.md'), false);
});

test('findSkills: a huge remembered folder is searched only so far, and what was found still shows', async () => {
  const files = { '/Users/me/big/a0/SKILL.md': sk('first') };
  for (let i = 0; i < 700; i++) files[`/Users/me/big/z${String(i).padStart(3, '0')}/deep/file.txt`] = 'x';
  const d = fakeDesktop({ files });
  let reads = 0;
  const counted = { ...d.fs, readdir: async p => { reads++; return d.fs.readdir(p); } };
  const { groups } = await findSkills(counted, { home: H, recent: ['/Users/me/big'] });
  assert.deepEqual(groups.find(g => g.kind === 'recent').skills.map(s => s.name), ['first']);
  assert.ok(reads <= 520, `read ${reads} folders`);
});

test('findSkills: a crowded plugins folder is searched only so far too', async () => {
  const files = { [`${H}/.claude/plugins/cache/m/p/1.0.0/skills/one/SKILL.md`]: sk('one') };
  for (let i = 0; i < 700; i++) files[`${H}/.claude/plugins/data/x${String(i).padStart(3, '0')}/deep/f.txt`] = 'x';
  const d = fakeDesktop({ files });
  let reads = 0;
  const counted = { ...d.fs, readdir: async p => { reads++; return d.fs.readdir(p); } };
  const { groups } = await findSkills(counted, { home: H });
  assert.deepEqual(groups.find(g => g.kind === 'plugin').skills.map(s => s.name), ['one']);
  assert.ok(reads <= 520, `read ${reads} folders`);
});
