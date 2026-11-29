// A person's workspace, kept as small documents so that one landing rewrites only what it touched.
//
// Every piece — a file, the registry entries of one file, a change set, a history entry — is one
// item. An item that fits is one document holding the value itself; a larger one is cut into parts
// that hold slices of its JSON. `ws.meta` lists every item and is always written last, so a save
// that stops halfway leaves the previous list in place.

import { exportBundle, importBundle, BUNDLE_FORMAT } from '../core/bundle.js';
import { sha1Hex } from '../core/sha1.js';

export class StoreError extends Error {
  constructor(code, message, extra = {}) { super(message); this.name = 'StoreError'; this.code = code; Object.assign(this, extra); }
}

const WHOLE_LIMIT = 90000;      // a value whose JSON is longer than this is cut into parts
const SLICE = 45000;            // characters of JSON per part; escaping can at most double it
const LOAD_TIMEOUT_MS = 10000;
const SAFE_ID = /^[a-z0-9_-]+$/;

const key = text => sha1Hex(text).slice(0, 12);
const safe = id => (SAFE_ID.test(id) ? id : 'x' + key(String(id)));
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

/** Store one item under `id`, whole or in parts; returns its entry for the meta list. */
function put(docs, id, value) {
  const json = JSON.stringify(value);
  if (json.length <= WHOLE_LIMIT) { docs.set(id, value); return { id, parts: 0 }; }
  const parts = Math.ceil(json.length / SLICE);
  for (let k = 0; k < parts; k++) docs.set(`${id}.${k + 1}`, { part: k + 1, of: parts, json: json.slice(k * SLICE, (k + 1) * SLICE) });
  return { id, parts };
}

/** Read one item back, noting in `missing` any document that is not there. */
function take(docs, entry, missing) {
  if (!entry.parts) {
    if (!docs.has(entry.id)) { missing.push(entry.id); return null; }
    return docs.get(entry.id);
  }
  let json = '';
  for (let k = 1; k <= entry.parts; k++) {
    const d = docs.get(`${entry.id}.${k}`);
    if (!d || typeof d.json !== 'string') { missing.push(`${entry.id}.${k}`); continue; }
    json += d.json;
  }
  if (missing.length) return null;
  try { return JSON.parse(json); } catch { throw new StoreError('damaged', `the saved copy of ${entry.id} does not read back`); }
}

/** Session { ws, source, suggestions, guideDone } → documents. */
export function toDocs(session, { savedAt } = {}) {
  const b = JSON.parse(exportBundle(session.ws, { now: savedAt, tool: null }));
  const docs = new Map();
  const files = Object.entries(b.files).map(([path, f]) => put(docs, `ws.f.${key(path)}`, { path, ...f }));

  const byFile = new Map();
  for (const [sid, entry] of Object.entries(b.registry.nodes)) {
    const file = entry.file || '';
    if (!byFile.has(file)) byFile.set(file, {});
    byFile.get(file)[sid] = entry;
  }
  const registry = [...byFile].map(([file, nodes]) => put(docs, `ws.r.${key(file)}`, { file, nodes }));

  const meta = {
    v: 1, source: session.source, savedAt: savedAt ?? null, guideDone: session.guideDone === true,
    config: b.config, files, registry,
    changeSets: b.changeSets.map(cs => put(docs, `ws.cs.${safe(cs.id)}`, cs)),
    history: b.history.map(h => put(docs, `ws.h.${safe(h.id)}`, h)),
    trash: put(docs, 'ws.trash', { items: b.trash }),
    suggestions: put(docs, 'ws.suggestions', { items: session.suggestions || [] }),
  };
  docs.set('ws.meta', meta);
  return docs;
}

/** Documents → Session, or null when nothing was ever saved. Throws StoreError: incomplete, damaged. */
export function fromDocs(docs, { today } = {}) {
  const meta = docs.get('ws.meta');
  if (!meta) return null;
  if (meta.v !== 1 || !Array.isArray(meta.files) || !Array.isArray(meta.registry)) {
    throw new StoreError('damaged', 'the saved workspace is in a form this version cannot read');
  }
  const missing = [];
  const all = list => (Array.isArray(list) ? list : []).map(e => take(docs, e, missing));
  const files = all(meta.files), groups = all(meta.registry), changeSets = all(meta.changeSets), history = all(meta.history);
  const trash = meta.trash ? take(docs, meta.trash, missing) : { items: [] };
  const suggestions = meta.suggestions ? take(docs, meta.suggestions, missing) : { items: [] };
  if (missing.length) throw new StoreError('incomplete', `parts of the saved workspace are missing: ${missing.join(', ')}`, { missing });

  const bundle = {
    format: BUNDLE_FORMAT, config: meta.config, changeSets, history, trash: trash.items,
    files: Object.fromEntries(files.map(({ path, ...rest }) => [path, rest])),
    registry: { version: 1, nodes: Object.assign({}, ...groups.map(g => g.nodes)) },
  };
  let ws;
  try { ws = importBundle(JSON.stringify(bundle), { today }); }
  catch (e) { throw new StoreError('damaged', `the saved workspace does not open: ${e.message}`); }
  return { ws, source: meta.source === 'own' ? 'own' : 'example', suggestions: suggestions.items || [], guideDone: meta.guideDone === true };
}

/** What to write and what to delete to turn `prev` into `next`. */
export function diffDocs(prev, next) {
  const set = [];
  for (const [id, data] of next) if (!prev.has(id) || !same(prev.get(id), data)) set.push([id, data]);
  return { set, del: [...prev.keys()].filter(id => !next.has(id)) };
}

/**
 * A store over a backend { list(): Promise<[id, data][]>, set(id, data), del(id) }.
 * With no backend it keeps nothing: the page works for this visit only.
 */
export function createStore(backend, kind = 'db') {
  if (!backend) return { kind: 'memory', load: async () => new Map(), save: async () => {} };
  return {
    kind,
    /** Every document of the saved workspace. Rejects StoreError('timeout') after ten seconds. */
    load() {
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new StoreError('timeout', 'the saved workspace did not answer in time')), LOAD_TIMEOUT_MS);
        backend.list().then(
          pairs => { clearTimeout(timer); resolve(new Map(pairs.filter(([id]) => id.startsWith('ws.')))); },
          e => { clearTimeout(timer); reject(new StoreError('read_failed', `the saved workspace could not be read: ${e && e.message}`, { cause: e })); });
      });
    },
    /** One document at a time, `ws.meta` last, deletions after it. Stops at the first refusal. */
    async save({ set, del }) {
      const ordered = [...set.filter(([id]) => id !== 'ws.meta'), ...set.filter(([id]) => id === 'ws.meta')];
      for (const [id, data] of ordered) {
        try { await backend.set(id, data); }
        catch (e) { throw new StoreError('write_failed', `could not save ${id}`, { doc: id, cause: e }); }
      }
      for (const id of del) {
        try { await backend.del(id); }
        catch (e) { throw new StoreError('write_failed', `could not remove ${id}`, { doc: id, cause: e }); }
      }
    },
  };
}

/** The artifact database, in the viewer's own private collection. */
export function dbBackend(db, userId) {
  const mine = () => db.collection('data/users/' + userId);
  return {
    list: async () => (await mine().get()).docs.filter(d => d.exists && d.id.startsWith('ws.')).map(d => [d.id, d.data()]),
    set: (id, data) => mine().doc(id).set(data),
    del: id => mine().doc(id).delete(),
  };
}
