import test from 'node:test';
import assert from 'node:assert/strict';
import JSZip from 'jszip';
import { skillFiles, archive, changedSkills, exportAccepted, save, safeName } from '../app/pack.js';
import { openWorkspace } from '../core/workspace.js';
import { importBundle } from '../core/bundle.js';
import { stampChangeSet } from '../core/validate.js';
import { landedDemo, demo } from './helpers/sessions.js';
import { demoFiles } from './helpers/demo.js';
import { csOf, rw } from './helpers/cs.js';

globalThis.JSZip = JSZip;

const two = () => openWorkspace({ files: new Map([...demoFiles(), ['demo/assets/x.bin', new Uint8Array([0, 255, 10, 13])],
  ['other/SKILL.md', '---\nname: other\ndescription: d\n---\n# Other\n\n- one\n'], ['other/references/o.md', '# O\n\n- x\n']]), today: '2026-01-01' });

test('the archive of a skill holds exactly its files, byte for byte, under its folder', async () => {
  const ws = two();
  const demoSkill = ws.tree.children.find(s => s.name === 'demo');
  const { name, files } = skillFiles(ws, demoSkill.id);
  assert.equal(name, 'demo');
  assert.deepEqual(files.map(f => f.path).sort(), ['demo/SKILL.md', 'demo/assets/x.bin', 'demo/references/limits.md', 'demo/references/log.md']);
  const zip = await JSZip.loadAsync(await archive(files));
  const inside = Object.values(zip.files).filter(f => !f.dir).map(f => f.name).sort();
  assert.deepEqual(inside, files.map(f => f.path).sort());
  assert.equal(await zip.file('demo/SKILL.md').async('string'), ws.files.get('demo/SKILL.md'));
  assert.deepEqual([...await zip.file('demo/assets/x.bin').async('uint8array')], [0, 255, 10, 13]);
  assert.equal(zip.file('other/SKILL.md'), null);
});

test('after a landing, only the skills whose files changed are offered', () => {
  const ws = landedDemo();
  assert.deepEqual(changedSkills(ws, ws.history[0]).map(id => ws.byId.get(id).name), ['demo']);
  const both = two();
  const cs = stampChangeSet(both, csOf([rw(both.tree.children.find(s => s.name === 'other').id + '.skill#1', '- uno')], 'c9'));
  assert.deepEqual(changedSkills(both, { after: { 'other/SKILL.md': 'x' } }).map(id => both.byId.get(id).name), ['other']);
  assert.ok(cs);
});

test('the export carries accepted ops and held ones for the owner, marked exported, and changes no file', () => {
  const ws0 = demo();                                                 // "Fixed" is protected, limits.md guarded
  const cs = stampChangeSet(ws0, csOf([
    rw('d.skill/steps#2', '2. Brief.'), rw('d.skill/steps#1', '1. Read the limits.'), rw('d.skill/purpose', 'x'), rw('d.limits#1', '- Max items: 9.'),
  ], 'cs-t-1'));
  const ws = { ...ws0, changeSets: [cs] };
  const out = exportAccepted(ws, 'cs-t-1', { op1: 'accept', op2: 'reject', op3: 'accept' });
  assert.equal(out.filename, 'demo-changes.json');
  const back = importBundle(out.text, { today: '2026-01-01' });
  assert.deepEqual([...back.files], [...ws.files]);
  assert.deepEqual(back.changeSets.map(c => [c.id, c.status, c.ops.map(o => o.id)]), [['cs-t-1', 'exported', ['op1', 'op4']]]);
  assert.ok(back.changeSets[0].ops[0].seen.target, 'stamps travel with it');
  assert.equal(out.changeSet.status, 'exported');
  // what was left behind travels as a note, so the owner's flow can see everything that was proposed
  assert.deepEqual(JSON.parse(out.text).changeSets[0].leftOut, [
    { id: 'op2', op: 'rewrite', target: 'd.skill/steps#1', reason: 'rejected' },
    { id: 'op3', op: 'rewrite', target: 'd.skill/purpose', reason: 'unknown_id' },
  ]);
  assert.equal(ws.changeSets[0].status, 'draft', 'the workspace given is not touched');
  assert.equal(exportAccepted(ws, 'missing', {}), null);
});

test('a file name is made safe', () => {
  assert.equal(safeName('a/b: c'), 'a-b-c');
  assert.equal(safeName('读论文 notes'), '读论文-notes');
  assert.equal(safeName('../..'), 'skill');
  assert.equal(safeName('x'.repeat(300)).length, 80);
});

test('save reports saved, declined, busy and unavailable, and never throws', async () => {
  const calls = [];
  const dl = answer => ({ save: async req => { calls.push(req); if (answer) throw { code: answer, message: 'no' }; return { status: 'saved' }; } });
  assert.equal(await save(dl(null), { filename: 'a.zip', data: new Uint8Array([1]) }), 'saved');
  assert.deepEqual([calls[0].filename, calls[0].data.length], ['a.zip', 1]);
  assert.equal(await save(dl('declined'), { filename: 'a.zip', data: 'x' }), 'declined');
  assert.equal(await save(dl('rate_limited'), { filename: 'a.zip', data: 'x' }), 'busy');
  assert.equal(await save(dl('host_unavailable'), { filename: 'a.zip', data: 'x' }), 'unavailable');
  assert.equal(await save(null, { filename: 'a.zip', data: 'x' }), 'unavailable');
  assert.equal(await save({ save: () => { throw new TypeError('boom'); } }, { filename: 'a.zip', data: 'x' }), 'unavailable');
});

test("the export does not carry other suggestions' drafts", () => {
  const ws0 = demo();
  const mine = stampChangeSet(ws0, csOf([rw('d.skill/steps#2', '2. Brief.')], 'cs-a-1'));
  const other = stampChangeSet(ws0, csOf([rw('d.skill/steps#1', '1. Read the limits.')], 'cs-b-1'));
  const done = { ...stampChangeSet(ws0, csOf([rw('d.skill/steps#3', '3. Third.')], 'cs-c-1')), status: 'exported' };
  const out = exportAccepted({ ...ws0, changeSets: [mine, other, done] }, 'cs-a-1', { op1: 'accept' });
  const sets = JSON.parse(out.text).changeSets;
  assert.deepEqual(sets.map(c => [c.id, c.status]), [['cs-a-1', 'exported'], ['cs-c-1', 'exported']]);
  assert.deepEqual(sets[0].accepted, ['op1']);
});

test('a skill below the top folder downloads under its own folder name', () => {
  const ws = openWorkspace({ files: new Map([['x/SKILL.md', '# X\n\n- one\n'], ['y/b/SKILL.md', '# B\n\n- two\n'], ['y/b/references/r.md', '# R\n']]), today: 't' });
  const b = ws.tree.children.find(s => s.file === 'y/b/SKILL.md');
  assert.deepEqual(skillFiles(ws, b.id).files.map(f => f.path).sort(), ['b/SKILL.md', 'b/references/r.md']);
});

test('P6: a skill is downloaded with the skills it refers to', async () => {
  const { readFileSync } = await import('node:fs');
  const { importBundle } = await import('../core/bundle.js');
  const { companionsOf } = await import('../app/pack.js');
  const ws = importBundle(readFileSync(new URL('../app/example-family.json', import.meta.url), 'utf8'), { today: '2026-01-01' });
  const id = name => ws.tree.children.find(s => s.name === name).id;
  assert.deepEqual(companionsOf(ws, id('book-notes')), [id('note-basics')]);
  assert.deepEqual(companionsOf(ws, id('note-basics')), []);
});
