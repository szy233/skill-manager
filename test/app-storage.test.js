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
  assert.deepEqual(d.del, []);
  assert.equal(d.set.filter(([id]) => id.startsWith('ws.f.')).length, 1);
  assert.ok(d.set.some(([id]) => id === 'ws.meta') && d.set.some(([id]) => id === 'ws.h.h2') && d.set.some(([id]) => id === 'ws.cs.cs2'));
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

  const refusing = fakeBackend({ failOn: 'ws.trash' });
  await assert.rejects(() => createStore(refusing, 'db').save(diffDocs(new Map(), docs)), e => e.code === 'write_failed' && e.doc === 'ws.trash');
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
