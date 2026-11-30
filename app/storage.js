// A person's workspace, kept as small documents so that one landing rewrites only what it touched.
//
// Every piece — a file, the registry entries of one file, a change set, a history entry — is one
// item. An item that fits is one document holding the value itself; a larger one is cut into parts
// that hold slices of its JSON. A document's name carries a short hash of its content, so a changed
// item is written under a new name and never over the old one. `ws.meta` lists every item and is
// written after them, and old documents are removed only after it: a save that stops anywhere leaves
// the previous workspace whole.

import { sane } from './candidates.js';
import { exportBundle, importBundle, BUNDLE_FORMAT } from '../core/bundle.js';
import { sha1Hex } from '../core/sha1.js';

export class StoreError extends Error {
  constructor(code, message, extra = {}) { super(message); this.name = 'StoreError'; this.code = code; Object.assign(this, extra); }
}

const WHOLE_BYTES = 180000;     // a value whose JSON is longer than this in UTF-8 is cut into parts
const SLICE = 45000;            // UTF-16 units of JSON per part: at most 135 KB in UTF-8, 90 KB if every character is escaped
                                // (the database takes 256 KiB per document)
const LOAD_TIMEOUT_MS = 10000;
const SAFE_ID = /^[a-z0-9_-]+$/;

const key = text => sha1Hex(text).slice(0, 12);
const safe = id => (SAFE_ID.test(id) ? id : 'x' + key(String(id)));
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

const utf8Length = text => new TextEncoder().encode(text).length;

/** Slices of at most SLICE units that never separate the two halves of a surrogate pair. */
function slices(text) {
  const out = [];
  for (let at = 0; at < text.length;) {
    let end = Math.min(at + SLICE, text.length);
    const last = text.charCodeAt(end - 1);
    if (end < text.length && last >= 0xd800 && last <= 0xdbff) end -= 1;
    out.push(text.slice(at, end));
    at = end;
  }
  return out;
}

/** Store one item under `base` plus a hash of its content, whole or in parts; returns its entry for the meta list. */
function put(docs, base, value) {
  const json = JSON.stringify(value);
  const id = `${base}.${sha1Hex(json).slice(0, 8)}`;
  if (utf8Length(json) <= WHOLE_BYTES) { docs.set(id, value); return { id, parts: 0 }; }
  const pieces = slices(json);
  pieces.forEach((piece, k) => docs.set(`${id}.${k + 1}`, { part: k + 1, of: pieces.length, json: piece }));
  return { id, parts: pieces.length };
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

/** A folder link as stored: { root, base }, two paths of at most 1,000 characters, or null. */
const okPath = x => typeof x === 'string' && x.length > 0 && x.length <= 1000 && !/[\u0000-\u001f]/.test(x);
const okName = x => typeof x === 'string' && x.length > 0 && x.length <= 200 && x !== '.' && x !== '..' && !/[\/\\\u0000-\u001f]/.test(x);
const folderOf = f => {
  if (!(f && typeof f === 'object' && [f.root, f.base].every(okPath))) return null;
  const only = Array.isArray(f.only) ? [...new Set(f.only.filter(okName))].slice(0, 50) : [];
  return { root: f.root, base: f.base, single: f.single === true, ...(only.length ? { only } : {}) };   // only: the skills chosen from one place
};
/** The folders opened before, newest first: at most 10 paths. */
const recentOf = r => (Array.isArray(r) ? [...new Set(r.filter(okPath))].slice(0, 10) : []);

/** A governed repository's export as stored: { dir, command, file }, short strings, or null. */
const exporterOf = x => (x && typeof x === 'object' && [x.dir, x.command, x.file].every(v => typeof v === 'string' && v.length > 0 && v.length <= 1000 && !/[\u0000-\u001f]/.test(v)) ? { dir: x.dir, command: x.command, file: x.file } : null);

/** Session { ws, source, suggestions, guideDone, threads } → documents. */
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
    folder: folderOf(session.folder),
    exporter: exporterOf(session.exporter),
    recent: recentOf(session.recent),                   // folders opened in the app before, searched for skills              // a governed repository whose own command writes the bundle                     // P7: the folder on the computer this workspace is the copy of
    config: b.config, files, registry,
    changeSets: b.changeSets.map(cs => put(docs, `ws.cs.${safe(cs.id)}`, cs)),
    history: b.history.map(h => put(docs, `ws.h.${safe(h.id)}`, h)),
    trash: put(docs, 'ws.trash', { items: b.trash }),
    suggestions: put(docs, 'ws.suggestions', { items: session.suggestions || [] }),
    threads: (session.threads || []).map(t => put(docs, `ws.t.${safe(t.id)}`, t)),
    candidates: put(docs, 'ws.candidates', { items: session.candidates || [] }),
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
  const threads = all(meta.threads);
  const candidates = meta.candidates ? take(docs, meta.candidates, missing) : { items: [] };
  if (missing.length) throw new StoreError('incomplete', `parts of the saved workspace are missing: ${missing.join(', ')}`, { missing });

  const bundle = {
    format: BUNDLE_FORMAT, config: meta.config, changeSets, history, trash: trash.items,
    files: Object.fromEntries(files.map(({ path, ...rest }) => [path, rest])),
    registry: { version: 1, nodes: Object.assign({}, ...groups.map(g => g.nodes)) },
  };
  let ws;
  try { ws = importBundle(JSON.stringify(bundle), { today }); }
  catch (e) { throw new StoreError('damaged', `the saved workspace does not open: ${e.message}`); }
  return { ws, source: meta.source === 'own' ? 'own' : 'example', suggestions: suggestions.items || [], guideDone: meta.guideDone === true, threads, candidates: sane(candidates && candidates.items), folder: folderOf(meta.folder), exporter: exporterOf(meta.exporter), recent: recentOf(meta.recent) };
}

/** What to write and what to delete to turn `prev` into `next`. */
export function diffDocs(prev, next) {
  const set = [];
  for (const [id, data] of next) if (!prev.has(id) || !same(prev.get(id), data)) set.push([id, data]);
  return { set, del: [...prev.keys()].filter(id => !next.has(id)) };
}

/** Settle with `promise`, or reject StoreError('timeout') after `ms`. */
export function within(promise, ms, what) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new StoreError('timeout', `${what} did not answer in time`)), ms);
    Promise.resolve(promise).then(v => { clearTimeout(timer); resolve(v); }, e => { clearTimeout(timer); reject(e); });
  });
}

/**
 * A store over a backend { list(): Promise<[id, data][]>, get?(id), set(id, data), del(id) }.
 * Every call gives up after `timeoutMs`. With no backend it keeps nothing: the page works for this visit only.
 */
export function createStore(backend, kind = 'db', { timeoutMs = LOAD_TIMEOUT_MS } = {}) {
  if (!backend) return { kind: 'memory', load: async () => new Map(), save: async () => {}, peek: async () => null };
  const store = {
    kind,
    /** Every document of the saved workspace. Rejects StoreError('timeout') when the backend does not answer. */
    load() {
      return within(backend.list(), timeoutMs, 'the saved workspace').then(
        pairs => new Map(pairs.filter(([id]) => id.startsWith('ws.'))),
        e => { throw e instanceof StoreError ? e : new StoreError('read_failed', `the saved workspace could not be read: ${e && e.message}`, { cause: e }); });
    },
    /** When the workspace saved here now was saved (its ws.meta savedAt), or null when there is none. */
    async peek() {
      try {
        const meta = backend.get ? await within(backend.get('ws.meta'), timeoutMs, 'the saved workspace') : (await store.load()).get('ws.meta');
        return (meta && meta.savedAt) || null;
      } catch (e) { throw e instanceof StoreError ? e : new StoreError('read_failed', `the saved workspace could not be read: ${e && e.message}`, { cause: e }); }
    },
    /** One document at a time, `ws.meta` last, deletions after it. Stops at the first refusal or silence. */
    async save({ set, del }) {
      const ordered = [...set.filter(([id]) => id !== 'ws.meta'), ...set.filter(([id]) => id === 'ws.meta')];
      for (const [id, data] of ordered) {
        try { await within(backend.set(id, data), timeoutMs, `saving ${id}`); }
        catch (e) { throw new StoreError('write_failed', `could not save ${id}`, { doc: id, cause: e }); }
      }
      for (const id of del) {
        try { await within(backend.del(id), timeoutMs, `removing ${id}`); }
        catch (e) { throw new StoreError('write_failed', `could not remove ${id}`, { doc: id, cause: e }); }
      }
    },
  };
  return store;
}

/** The artifact database, in the viewer's own private collection. */
export function dbBackend(db, userId) {
  const mine = () => db.collection('data/users/' + userId);
  return {
    list: async () => (await mine().get()).docs.filter(d => d.exists && d.id.startsWith('ws.')).map(d => [d.id, d.data()]),
    get: async id => { const snap = await mine().doc(id).get(); return snap.exists ? snap.data() : undefined; },
    set: (id, data) => mine().doc(id).set(data),
    del: id => mine().doc(id).delete(),
  };
}
