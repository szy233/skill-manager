// Where a person's workspace is kept, and keeping it there.
//
// Two homes: the artifact's database (follows the person to any device) and the browser's own
// IndexedDB (this browser, this account). Every save goes to both, so the browser always holds the
// latest copy even when the database refuses — a visitor from outside the owner's organization can
// read the database but never write it. A visit opens whichever copy was saved last.
//
// Three rules keep saved work from being lost:
// - a saved copy that does not open is never written over until the person says so (held);
// - a database that did not answer the first read is not written this visit;
// - before writing, each home is asked when its copy was saved; if another tab saved since, nothing
//   is written until the person chooses (conflict).

import { createStore, dbBackend, toDocs, fromDocs, diffDocs, within, StoreError } from './storage.js';

export const TIMEOUT_MS = 10000;

/** IndexedDB for one account (`anon` when signed out) as a backend { list, get, set, del }, or null. */
export function idbBackend(account) {
  if (typeof indexedDB === 'undefined' || !indexedDB) return null;
  const open = () => new Promise((resolve, reject) => {
    const req = indexedDB.open('skill-manager:' + account, 1);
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
    get: id => run('readonly', store => { const out = { value: undefined }; const req = store.get(id); req.onsuccess = () => { out.value = req.result; }; return out; }),
    set: (id, data) => run('readwrite', store => { store.put(data, id); return {}; }),
    del: id => run('readwrite', store => { store.delete(id); return {}; }),
  };
}

async function readHome(store, today) {
  const docs = await store.load();
  const meta = docs.get('ws.meta');
  let session = null, error = null;
  try { session = fromDocs(docs, { today }); } catch (e) { error = e; }
  return { store, docs, savedAt: (meta && meta.savedAt) || null, session, error };
}

/**
 * Find the homes this visit can use and what they hold.
 * Returns { db, browser, session, from, error, dbUnreachable }: each home is { store, docs, savedAt,
 * session, error } or null; `session` is the newest copy that opens (on a tie, the database's) and
 * `from` names its home; `error` is set when a copy exists but none opens; `dbUnreachable` when the
 * database or the account did not answer, so the database is left alone this visit.
 */
export async function connect({ claude, openBrowser, today, timeoutMs = TIMEOUT_MS }) {
  let dbStore = null, account = null, dbUnreachable = false;
  if (claude) {
    try {
      const [dbNs, userNs] = await within(Promise.all([claude.use('db'), claude.use('user')]), timeoutMs, 'the platform');
      account = userNs ? await within(userNs.id(), timeoutMs, 'the account') : null;
      if (dbNs && account) dbStore = createStore(dbBackend(dbNs, account), 'db', { timeoutMs });
    } catch { dbUnreachable = true; }
  }
  let backend = null;
  try { backend = openBrowser ? openBrowser(account || 'anon') : null; } catch { backend = null; }
  const browserStore = backend ? createStore(backend, 'browser', { timeoutMs }) : null;

  let db = null, browser = null;
  if (dbStore) { try { db = await readHome(dbStore, today); } catch { dbUnreachable = true; } }
  if (browserStore) { try { browser = await readHome(browserStore, today); } catch { browser = null; } }

  const readable = [db, browser].filter(h => h && h.session).sort((a, b) => (b.savedAt || '').localeCompare(a.savedAt || ''));
  const best = readable[0] || null;
  const broken = best ? null : [db, browser].find(h => h && h.error);
  return { db, browser, session: best ? best.session : null, from: best ? best.store.kind : null, error: broken ? broken.error : null, dbUnreachable };
}

/**
 * A saver: call request() after any change; it resolves when that save is over. Saves run one at a
 * time and write only the documents that differ from what each home last held.
 * hooks: { read(): Session, onState({ kind, saving, failed, conflict, held }) }
 * kind: where the last save landed — 'db', 'browser', or 'memory' when there is nowhere.
 */
export function createSaver(found, { read, onState, timeoutMs = TIMEOUT_MS }) {
  void timeoutMs;
  const homes = [found.db, found.browser].filter(Boolean).map(h => ({ kind: h.store.kind, store: h.store, saved: h.docs, expected: h.savedAt }));
  let held = Boolean(found.error), conflict = false, failed = false, saving = 0, queue = Promise.resolve();
  let landed = homes.length ? homes[0].kind : 'memory', last = '';
  const tell = () => onState({ kind: landed, saving: saving > 0, failed, conflict, held });

  /** A save time later than any this saver has seen, so "saved since" can be told by comparing. */
  function stamp() {
    let t = new Date().toISOString();
    for (const seen of [last, ...homes.map(h => h.expected || '')]) if (t <= seen) t = new Date(Date.parse(seen) + 1).toISOString();
    last = t;
    return t;
  }

  async function save(force) {
    if (!homes.length || held || (conflict && !force)) return;
    const live = [];
    for (const home of homes) {
      let now;
      try { now = await home.store.peek(); } catch { continue; }       // cannot be read: not written this time
      if (now !== home.expected && !force) { conflict = true; return; }
      live.push(home);
    }
    if (force) {
      conflict = false;
      for (const home of live) { try { home.saved = await home.store.load(); } catch { /* written against what we had */ } }
    }
    const next = toDocs(read(), { savedAt: stamp() });
    let wrote = null;
    for (const home of live) {
      try {
        await home.store.save(diffDocs(home.saved, next));
        home.saved = next; home.expected = next.get('ws.meta').savedAt;
        wrote = wrote || home.kind;
      } catch { /* this home refused or fell silent; the other may still take it */ }
    }
    failed = !wrote;
    if (wrote) landed = wrote;
  }

  const run = force => {
    saving += 1; tell();
    queue = queue.then(() => save(force)).catch(() => { failed = true; }).then(() => { saving -= 1; tell(); });
    return queue;
  };
  return {
    kind: () => landed,
    isHeld: () => held,
    request() { if (!homes.length) { tell(); return queue; } return run(false); },
    /** The person agreed to write over a saved copy that does not open. */
    release() { held = false; return run(false); },
    /** The person chose this tab's content over what another tab saved. */
    overwrite() { return run(true); },
  };
}

export { StoreError };
