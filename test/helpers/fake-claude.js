// In-memory stand-ins for the platform's database and the browser store, for the persist tests.

const never = () => new Promise(() => {});

/** A backend { list, get, set, del } over a Map. refuse: how many set() calls reject; hang: which calls never answer. */
export function memoryBackend({ refuse = 0, hang = [] } = {}) {
  const docs = new Map();
  let refusals = refuse;
  const b = {
    docs, writes: 0, hang: new Set(hang),
    list: () => (b.hang.has('list') ? never() : Promise.resolve([...docs].map(([id, d]) => [id, structuredClone(d)]))),
    get: id => (b.hang.has('get') ? never() : Promise.resolve(docs.has(id) ? structuredClone(docs.get(id)) : undefined)),
    set: (id, data) => {
      if (b.hang.has('set')) return never();
      if (refusals > 0) { refusals -= 1; return Promise.reject({ code: 'permission_denied', message: 'no' }); }
      b.writes += 1; docs.set(id, structuredClone(data)); return Promise.resolve();
    },
    del: id => { docs.delete(id); return Promise.resolve(); },
    refuseNext: n => { refusals = n; },
  };
  return b;
}

/** window.claude over a memoryBackend, for one user id (null: signed out). hangUse: use() never answers. */
export function fakeClaude(backend, { uid = 'u1', noDb = false, hangUse = false } = {}) {
  const snap = (id, d) => ({ id, exists: d !== undefined, data: () => d });
  const db = {
    collection: path => {
      if (path !== 'data/users/' + uid) throw new Error('wrong collection ' + path);
      return {
        get: async () => ({ docs: (await backend.list()).map(([id, d]) => snap(id, d)) }),
        doc: id => ({ get: async () => snap(id, await backend.get(id)), set: d => backend.set(id, d), delete: () => backend.del(id) }),
      };
    },
  };
  const user = { id: async () => uid };
  return { use: name => (hangUse ? never() : Promise.resolve(name === 'db' ? (noDb || !uid ? null : db) : name === 'user' ? (uid ? user : null) : null)) };
}
