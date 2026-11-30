import test from 'node:test';
import assert from 'node:assert/strict';
import { toDocs, fromDocs, diffDocs, createStore, dbBackend, StoreError } from '../app/storage.js';
import { openWorkspace } from '../core/workspace.js';
import { landedDemo, landOneMore } from './helpers/sessions.js';

const session = () => ({ ws: landedDemo(), source: 'own', suggestions: [{ id: 's1', text: '第 2 步写短一点', at: 'T' }], guideDone: true });
const SAVED = { savedAt: '2026-01-02T00:00:00Z' };

/** A backend that keeps documents in a Map and can be told to fail or to never answer. */
function fakeBackend({ failOn = null, never = false, seed = [] } = {}) {
  const docs = new Map(seed);
  const order = [];
  return {
    docs, order,
    list: () => (never ? new Promise(() => {}) : Promise.resolve([...docs])),
    set: (id, data) => { order.push(id); if (id === failOn) return Promise.reject({ code: 'invalid_argument', message: 'no' }); docs.set(id, data); return Promise.resolve(); },
    del: id => { docs.delete(id); return Promise.resolve(); },
  };
}

test('a session becomes small documents and comes back identical', () => {
  const s = session();
  const docs = toDocs(s, SAVED);
  assert.ok(docs.has('ws.meta'));
  assert.equal([...docs.keys()].filter(k => k.startsWith('ws.f.')).length, s.ws.files.size);
  for (const [id, d] of docs) {
    assert.match(id, /^ws\.[a-z0-9._-]+$/);
    assert.ok(JSON.stringify(d).length <= 100000, id);
  }
  const back = fromDocs(docs, { today: '2026-01-02' });
  assert.deepEqual([...back.ws.files], [...s.ws.files]);
  assert.deepEqual([back.ws.registry, back.ws.changeSets, back.ws.history, back.ws.trash, back.ws.config],
                   [s.ws.registry, s.ws.changeSets, s.ws.history, s.ws.trash, s.ws.config]);
  assert.deepEqual([...back.ws.byId.keys()], [...s.ws.byId.keys()]);
  assert.deepEqual([back.source, back.suggestions, back.guideDone], ['own', s.suggestions, true]);
});

test('documents survive a JSON round trip, as the database stores them', () => {
  const s = session();
  const stored = new Map([...toDocs(s, SAVED)].map(([id, d]) => [id, JSON.parse(JSON.stringify(d))]));
  assert.deepEqual([...fromDocs(stored, { today: '2026-01-02' }).ws.files], [...s.ws.files]);
});

test('a file longer than one document is split and rejoined', () => {
  const big = { ws: openWorkspace({ files: new Map([['b/SKILL.md', '# B\n\n' + 'word '.repeat(60000)]]), today: 't' }), source: 'own', suggestions: [], guideDone: false };
  const docs = toDocs(big, { savedAt: 't' });
  assert.ok([...docs.keys()].filter(k => k.startsWith('ws.f.')).length >= 3);
  for (const d of docs.values()) assert.ok(JSON.stringify(d).length <= 100000);
  assert.equal(fromDocs(docs, { today: 't' }).ws.files.get('b/SKILL.md'), big.ws.files.get('b/SKILL.md'));
});

test('one landing rewrites only the documents it touched', () => {
  const s = session();
  const docs = toDocs(s, SAVED);
  const next = toDocs({ ...s, ws: landOneMore(s.ws) }, { savedAt: '2026-01-03T00:00:00Z' });
  const d = diffDocs(docs, next);
  // the changed file is written under a new name and its old copy removed after meta
  assert.equal(d.set.filter(([id]) => id.startsWith('ws.f.')).length, 1);
  assert.deepEqual(d.del.filter(id => id.startsWith('ws.f.')).length, 1);
  assert.ok(d.del.every(id => !next.has(id)));
  assert.ok(d.set.some(([id]) => id === 'ws.meta') && d.set.some(([id]) => id.startsWith('ws.h.h2.')) && d.set.some(([id]) => id.startsWith('ws.cs.cs2.')));
  assert.deepEqual(diffDocs(docs, docs), { set: [], del: [] });
  assert.deepEqual(diffDocs(docs, new Map()).del.sort(), [...docs.keys()].sort());
});

test('nothing stored is null; a missing or damaged document is an error that says which', () => {
  assert.equal(fromDocs(new Map(), { today: 't' }), null);
  const docs = toDocs(session(), SAVED);
  const gone = [...docs.keys()].find(k => k.startsWith('ws.f.'));
  const holed = new Map(docs); holed.delete(gone);
  assert.throws(() => fromDocs(holed, { today: 't' }), e => e instanceof StoreError && e.code === 'incomplete' && e.missing.length === 1 && e.missing[0] === gone);
  const bad = new Map(docs).set('ws.meta', { ...docs.get('ws.meta'), config: { landing: 'sideways' } });
  assert.throws(() => fromDocs(bad, { today: 't' }), e => e.code === 'damaged');
  assert.throws(() => fromDocs(new Map([['ws.meta', { v: 99 }]]), { today: 't' }), e => e.code === 'damaged');
});

test('the store saves meta last, stops at the first refusal, and gives up waiting after ten seconds', async t => {
  const docs = toDocs(session(), SAVED);
  const mem = createStore(null);
  assert.equal(mem.kind, 'memory');
  assert.deepEqual(await mem.load(), new Map());
  await mem.save(diffDocs(new Map(), docs));

  const good = fakeBackend();
  const store = createStore(good, 'db');
  await store.save(diffDocs(new Map(), docs));
  assert.equal(good.order[good.order.length - 1], 'ws.meta');
  assert.deepEqual(await store.load(), docs);
  assert.equal(store.kind, 'db');

  const trash = [...docs.keys()].find(k => k.startsWith('ws.trash.'));
  const refusing = fakeBackend({ failOn: trash });
  await assert.rejects(() => createStore(refusing, 'db').save(diffDocs(new Map(), docs)), e => e.code === 'write_failed' && e.doc === trash);
  assert.equal(refusing.docs.has('ws.meta'), false);

  t.mock.timers.enable({ apis: ['setTimeout'] });
  const slow = createStore(fakeBackend({ never: true }), 'db').load();
  const outcome = assert.rejects(() => slow, e => e.code === 'timeout');
  t.mock.timers.tick(10000);
  await outcome;
});

test('the database backend talks to the per-person collection only', async () => {
  const calls = [];
  const stored = new Map([['ws.meta', { v: 1 }], ['other.thing', { x: 1 }]]);
  const db = { collection: path => { calls.push(path); return {
    get: async () => ({ docs: [...stored].map(([id, data]) => ({ id, exists: true, data: () => data })) }),
    doc: id => ({ set: async data => { stored.set(id, data); }, delete: async () => { stored.delete(id); } }) }; } };
  const backend = dbBackend(db, 'u_1');
  assert.deepEqual(await backend.list(), [['ws.meta', { v: 1 }]]);            // documents that are not ours are ignored
  await backend.set('ws.trash', { items: [] });
  await backend.del('ws.meta');
  assert.deepEqual([[...stored.keys()].sort(), [...new Set(calls)]], [['other.thing', 'ws.trash'], ['data/users/u_1']]);
});

/** Write the documents of `next` that differ, as a save does, but stop before ws.meta. */
function stoppedBeforeMeta(prev, next) {
  const out = new Map(prev);
  for (const [id, data] of diffDocs(prev, next).set) if (id !== 'ws.meta') out.set(id, data);
  return out;
}

test('a save that stops before meta leaves the previous workspace whole, for single and split files', () => {
  const text = n => '# B\n\n' + `line ${n} `.repeat(n);
  const at = files => ({ ws: openWorkspace({ files: new Map(files), today: 't' }), source: 'own', suggestions: [], guideDone: false });
  const before = at([['b/SKILL.md', text(30000)], ['b/references/small.md', '# S\n\n- old\n']]);
  const after = at([['b/SKILL.md', text(22000)], ['b/references/small.md', '# S\n\n- new\n']]);
  const prev = toDocs(before, { savedAt: '1' });
  assert.ok([...prev.keys()].filter(k => k.startsWith('ws.f.')).length >= 4, 'the big file is split');
  const half = stoppedBeforeMeta(prev, toDocs(after, { savedAt: '2' }));
  const back = fromDocs(half, { today: 't' });
  assert.equal(back.ws.files.get('b/SKILL.md'), before.ws.files.get('b/SKILL.md'));
  assert.equal(back.ws.files.get('b/references/small.md'), '# S\n\n- old\n');
});

test('no document is over 256 KiB in UTF-8, even for a file of Chinese text', () => {
  const zh = '中文的规则写在这里。'.repeat(8900);                         // about 89,000 characters, 267 KB in UTF-8
  const s = { ws: openWorkspace({ files: new Map([['z/SKILL.md', '# 中\n\n' + zh]]), today: 't' }), source: 'own', suggestions: [], guideDone: false };
  const docs = toDocs(s, { savedAt: 't' });
  for (const [id, d] of docs) assert.ok(new TextEncoder().encode(JSON.stringify(d)).length <= 200 * 1024, id);
  assert.equal(fromDocs(docs, { today: 't' }).ws.files.get('z/SKILL.md'), s.ws.files.get('z/SKILL.md'));
});

test('a part never ends inside an emoji, so each document survives UTF-8', () => {
  for (const pad of ['', 'x', 'xx']) {                              // move the cut points across the pairs
    const text = '# E\n\n' + pad + 'a😀'.repeat(70000);
    const s = { ws: openWorkspace({ files: new Map([['e/SKILL.md', text]]), today: 't' }), source: 'own', suggestions: [], guideDone: false };
    const docs = toDocs(s, { savedAt: 't' });
    for (const d of docs.values()) if (typeof d.json === 'string') assert.ok(!/[\ud800-\udbff]$/.test(d.json) && !/^[\udc00-\udfff]/.test(d.json), `a part is cut inside a pair (pad ${pad.length})`);
    const viaUtf8 = new Map([...docs].map(([id, d]) => [id, JSON.parse(new TextDecoder().decode(new TextEncoder().encode(JSON.stringify(d))))]));
    assert.equal(fromDocs(viaUtf8, { today: 't' }).ws.files.get('e/SKILL.md'), text, `pad ${pad.length}`);
  }
});

test('review fix: a saved candidates document of the wrong shape opens as no candidates', async () => {
  const s = { ws: landedDemo(), source: 'own', suggestions: [], guideDone: false, threads: [], candidates: [] };
  for (const items of ['x', [null], [{ id: 'c1' }], { a: 1 }]) {
    const docs = toDocs(s, SAVED);
    const key = [...docs.keys()].find(k => k.startsWith('ws.candidates'));
    docs.set(key, { ...docs.get(key), items });
    assert.deepEqual(fromDocs(docs).candidates, [], JSON.stringify(items));
  }
});

test('P7: the folder a workspace is the copy of is kept with it; anything else in its place is dropped', () => {
  const ws = landedDemo();
  const back = folder => fromDocs(new Map([...toDocs({ ws, source: 'own', suggestions: [], guideDone: true, threads: [], folder })].map(([id, d]) => [id, JSON.parse(JSON.stringify(d))])), { today: '2026-01-05' }).folder;
  assert.deepEqual(back({ root: '~/skills/notes', base: '~/skills' }), { root: '~/skills/notes', base: '~/skills', single: false });
  assert.deepEqual(back({ root: '~/skills/notes', base: '~/skills', single: true }), { root: '~/skills/notes', base: '~/skills', single: true }, 'review I2: a one-skill folder is remembered as one');
  assert.equal(back(null), null);
  assert.equal(back(undefined), null);
  assert.equal(back({ root: '~/x', base: 5 }), null);
  assert.equal(back({ root: 'x'.repeat(1001), base: '~' }), null);
  assert.equal(back({ root: '~/a\nb', base: '~' }), null);
});

test('the skills chosen from one place, and the folders opened before, are kept; odd values are dropped', () => {
  const ws = landedDemo();
  const back = extra => fromDocs(new Map([...toDocs({ ws, source: 'own', suggestions: [], guideDone: true, threads: [], ...extra })].map(([id, d]) => [id, JSON.parse(JSON.stringify(d))])), { today: '2026-01-05' });
  assert.deepEqual(back({ folder: { root: '~/s', base: '~/s', only: ['a', 'b'] } }).folder, { root: '~/s', base: '~/s', single: false, only: ['a', 'b'] });
  assert.deepEqual(back({ folder: { root: '~/s', base: '~/s', only: ['a', 7, '../x', ''] } }).folder, { root: '~/s', base: '~/s', single: false, only: ['a'] });
  assert.deepEqual(back({ folder: { root: '~/s', base: '~/s' } }).folder, { root: '~/s', base: '~/s', single: false });
  const many = Array.from({ length: 14 }, (_, i) => `/Users/me/r${i}`);
  assert.deepEqual(back({ recent: ['/Users/me/a', 5, '', 'x\u0000y', '/Users/me/a', ...many] }).recent, ['/Users/me/a', ...many.slice(0, 9)]);
  assert.deepEqual(back({}).recent, []);
});
