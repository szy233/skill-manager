// Where a person's workspace is kept, and keeping it there.
// Three homes, best first: the artifact's database (follows the person to any device), the browser's
// own IndexedDB (this browser only — what a visitor who may not write to the database gets), and
// nowhere (this visit only).

import { createStore, dbBackend, toDocs, fromDocs, diffDocs } from './storage.js';

/** IndexedDB as a backend { list, set, del }, or null when the browser has none. */
export function idbBackend() {
  if (typeof indexedDB === 'undefined' || !indexedDB) return null;
  const open = () => new Promise((resolve, reject) => {
    const req = indexedDB.open('skill-manager', 1);
    req.onupgradeneeded = () => req.result.createObjectStore('docs');
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  const run = async (mode, work) => {
    const db = await open();
    try {
      return await new Promise((resolve, reject) => {
        const tx = db.transaction('docs', mode);
        const result = work(tx.objectStore('docs'));
        tx.oncomplete = () => resolve(result.value);
        tx.onerror = tx.onabort = () => reject(tx.error);
      });
    } finally { db.close(); }
  };
  return {
    list: () => run('readonly', store => {
      const out = { value: [] };
      const keys = store.getAllKeys(), values = store.getAll();
      values.onsuccess = () => { out.value = keys.result.map((k, i) => [k, values.result[i]]); };
      return out;
    }),
    set: (id, data) => run('readwrite', store => { store.put(data, id); return {}; }),
    del: id => run('readwrite', store => { store.delete(id); return {}; }),
  };
}

/**
 * Find the stores this visit can use and read what was saved.
 * Returns { store, browser, docs, session, error }: the store to save to (kind "db", "browser" or
 * "memory"), the browser store if there is one, the documents the chosen store holds, the session
 * found (null when nothing was saved anywhere), and — when a saved workspace could not be opened —
 * the StoreError.
 */
export async function connect({ today } = {}) {
  let db = null;
  try {
    const claude = window.claude;
    const [dbNs, userNs] = claude ? await Promise.all([claude.use('db'), claude.use('user')]) : [null, null];
    const uid = userNs ? await userNs.id() : null;
    if (dbNs && uid) db = createStore(dbBackend(dbNs, uid), 'db');
  } catch { db = null; }
  const idb = idbBackend();
  const browser = idb ? createStore(idb, 'browser') : null;

  // The best home that answers is where saving goes. The session is read from the first home that
  // holds one: a visitor whose saves the database refused has theirs in the browser, under an empty database.
  let home = null;
  for (const store of [db, browser]) {
    if (!store) continue;
    let docs;
    try { docs = await store.load(); } catch { continue; }           // silent or unreadable: try the next home
    home = home || { store, docs };
    let session;
    try { session = fromDocs(docs, { today }); }
    catch (error) { return { ...home, browser, session: null, error }; }
    if (session) return { ...home, browser, session, error: null };
  }
  return home ? { ...home, browser, session: null, error: null }
    : { store: createStore(null), browser: null, docs: new Map(), session: null, error: null };
}

/**
 * A saver: call request() after any change. Saves run one at a time, each writing only the
 * documents that differ from what was last saved. When the database refuses, the saver moves to
 * the browser's storage for the rest of the visit.
 * hooks: { read(): Session, onState({ kind, saving, failed }) }
 */
export function createSaver({ store, browser, docs }, { read, onState }) {
  let active = store, saved = docs, queue = Promise.resolve(), waiting = 0, failed = false, used = false;
  const tell = () => onState({ kind: active.kind, saving: waiting > 0, failed, used });
  async function save() {
    const next = toDocs(read(), { savedAt: new Date().toISOString() });
    try {
      await active.save(diffDocs(saved, next));
    } catch (e) {
      if (active.kind !== 'db' || !browser) throw e;
      active = browser;                                             // the database said no: keep the work here
      saved = await browser.load().catch(() => new Map());
      await active.save(diffDocs(saved, next));
    }
    saved = next;
  }
  return {
    kind: () => active.kind,
    request() {
      if (active.kind === 'memory') return;
      waiting += 1; tell();
      queue = queue.then(save).then(() => { failed = false; used = true; }, () => { failed = true; }).then(() => { waiting -= 1; tell(); });
    },
  };
}
