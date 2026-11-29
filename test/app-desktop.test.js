// P7: the desktop layer — a folder on the computer in, a landing written back with backups.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFolder, planWrite, checkDisk, writeBack, backupRootFor, pickFolder } from '../app/desktop.js';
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
  assert.equal(await pickFolder(win), 'C:\\Users\\me\\skills');
  assert.match(win.commands[0], /^powershell /);
  assert.equal(await pickFolder({ os: { platform: async () => 'darwin' }, childProcess: { exec: async () => { throw new Error('ENOSYS: off'); } } }), null);
});
