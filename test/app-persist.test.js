import test from 'node:test';
import assert from 'node:assert/strict';
import { connect, createSaver } from '../app/persist.js';
import { toDocs } from '../app/storage.js';
import { demo } from './helpers/sessions.js';
import { memoryBackend, fakeClaude } from './helpers/fake-claude.js';
import { openWorkspace } from '../core/workspace.js';

const TODAY = '2026-01-01';
const own = (note = 'x') => ({ ws: demo(), source: 'own', suggestions: [{ id: 's-' + note, text: note, at: 't' }], guideDone: true });
const other = () => ({ ws: openWorkspace({ files: new Map([['g/SKILL.md', '# G\n\n- one\n']]), today: TODAY }), source: 'own', suggestions: [], guideDone: true });
const seed = (backend, session, savedAt) => { for (const [id, d] of toDocs(session, { savedAt })) backend.docs.set(id, structuredClone(d)); };
const savedAtOf = backend => backend.docs.get('ws.meta')?.savedAt;
const notes = s => s.suggestions.map(x => x.text);

/** Open a visit and a saver whose session can be changed by the test. */
async function visit(db, browser, opts = {}) {
  const opened = [];
  const found = await connect({ claude: fakeClaude(db, opts), openBrowser: uid => { opened.push(uid); return browser; }, today: TODAY, timeoutMs: opts.timeoutMs ?? 200 });
  let current = found.session || own('fresh');
  const states = [];
  const saver = createSaver(found, { read: () => current, onState: s => states.push(s), timeoutMs: opts.timeoutMs ?? 200 });
  return { found, saver, states, opened, set: s => { current = s; }, last: () => states[states.length - 1] };
}

test('the browser copy belongs to one account, and a signed-out visit has its own', async () => {
  const a = await visit(memoryBackend(), memoryBackend(), { uid: 'u1' });
  assert.deepEqual(a.opened, ['u1']);
  const b = await visit(memoryBackend(), memoryBackend(), { uid: null });
  assert.deepEqual(b.opened, ['anon']);
});

test('the newer of the two saved copies is the one that opens; on a tie the database', async () => {
  const db = memoryBackend(), browser = memoryBackend();
  seed(db, own('older'), '2026-01-01T00:00:00.000Z');
  seed(browser, own('newer'), '2026-01-02T00:00:00.000Z');
  let v = await visit(db, browser);
  assert.deepEqual(notes(v.found.session), ['newer']);
  assert.equal(v.found.from, 'browser');
  seed(browser, own('same'), '2026-01-01T00:00:00.000Z');
  v = await visit(db, browser);
  assert.equal(v.found.from, 'db');
});

test('a refused database write keeps the work in the browser; the next visit finds it and sends it to the database', async () => {
  const db = memoryBackend({ refuse: 1 }), browser = memoryBackend();
  let v = await visit(db, browser);
  v.set(own('written while refused'));
  await v.saver.request();
  assert.equal(v.last().kind, 'browser');
  assert.equal(v.last().failed, false);
  assert.equal(db.docs.get('ws.meta'), undefined);

  v = await visit(db, browser);
  assert.deepEqual(notes(v.found.session), ['written while refused']);
  v.set({ ...v.found.session, suggestions: [{ id: 's2', text: 'next', at: 't' }, ...v.found.session.suggestions] });
  await v.saver.request();
  assert.equal(v.last().kind, 'db');
  assert.equal(savedAtOf(db), savedAtOf(browser));
});

test('after one refusal the next save tries the database again', async () => {
  const db = memoryBackend({ refuse: 1 }), browser = memoryBackend();
  const v = await visit(db, browser);
  v.set(own('one')); await v.saver.request();
  assert.equal(v.last().kind, 'browser');
  v.set(own('two')); await v.saver.request();
  assert.equal(v.last().kind, 'db');
  assert.ok(db.docs.has('ws.meta'));
});

test('a saved copy that does not open is never written over until the person says so', async () => {
  const db = memoryBackend(), browser = memoryBackend();
  seed(db, own('kept'), '2026-01-01T00:00:00.000Z');
  const reg = [...db.docs.keys()].find(k => k.startsWith('ws.r.'));
  db.docs.delete(reg);
  const before = new Map(db.docs);
  const v = await visit(db, browser);
  assert.equal(v.found.error.code, 'incomplete');
  assert.equal(v.found.session, null);
  v.set(own('example after the failure'));
  await v.saver.request();
  assert.deepEqual([...db.docs.keys()].sort(), [...before.keys()].sort(), 'nothing written or removed');
  assert.equal(browser.docs.size, 0);
  assert.equal(v.last().held, true);
  await v.saver.release();
  assert.notEqual(savedAtOf(db), '2026-01-01T00:00:00.000Z');
  assert.equal(v.last().held, false);
});

test('two tabs: a save that finds another tab saved since stops, and can overwrite when asked', async () => {
  const db = memoryBackend(), browser = memoryBackend();
  seed(db, own('start'), '2026-01-01T00:00:00.000Z');
  const one = await visit(db, browser), two = await visit(db, browser);
  one.set(other()); await one.saver.request();
  const afterOne = savedAtOf(db);
  two.set(own('from tab two')); await two.saver.request();
  assert.equal(two.last().conflict, true);
  assert.equal(savedAtOf(db), afterOne, "tab two did not write over tab one's save");
  await two.saver.request();
  assert.equal(savedAtOf(db), afterOne, 'and keeps not writing');
  await two.saver.overwrite();
  assert.equal(two.last().conflict, false);
  assert.deepEqual(db.docs.get('ws.meta').source, 'own');
  const again = await visit(db, browser);
  assert.deepEqual(notes(again.found.session), ['from tab two']);
});

test('platform calls that never answer give up after the limit', async () => {
  const browser = memoryBackend();
  const t0 = Date.now();
  const v = await visit(memoryBackend(), browser, { hangUse: true, timeoutMs: 100 });
  assert.ok(Date.now() - t0 < 1000);
  assert.equal(v.found.db, null);
  v.set(own('kept here')); await v.saver.request();
  assert.equal(v.last().kind, 'browser');
  assert.ok(browser.docs.has('ws.meta'));

  const hangingSet = memoryBackend({ hang: ['set'] });
  const w = await visit(hangingSet, memoryBackend(), { timeoutMs: 100 });
  w.set(own('y')); await w.saver.request();
  assert.equal(w.last().kind, 'browser');
  assert.equal(w.last().failed, false);
});

test('a database that does not answer a read is not written this visit, so its copy is not overwritten unseen', async () => {
  const db = memoryBackend({ hang: ['list'] }), browser = memoryBackend();
  seed(db, own('in the database'), '2026-01-01T00:00:00.000Z');
  const v = await visit(db, browser, { timeoutMs: 100 });
  assert.equal(v.found.dbUnreachable, true);
  v.set(own('meanwhile')); await v.saver.request();
  assert.deepEqual(db.docs.get('ws.meta').savedAt, '2026-01-01T00:00:00.000Z');
  assert.equal(v.last().kind, 'browser');
});

test('nowhere to save: memory, and nothing claims otherwise', async () => {
  const found = await connect({ claude: null, openBrowser: () => null, today: TODAY, timeoutMs: 100 });
  const states = [];
  const saver = createSaver(found, { read: () => own(), onState: s => states.push(s), timeoutMs: 100 });
  await saver.request();
  assert.equal(saver.kind(), 'memory');
});
