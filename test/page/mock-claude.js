// A stand-in for the platform's `window.claude`, for the browser smoke test only.
// Documents live in localStorage so a reload sees them. Switches, read from location.hash:
//   #nodb       use("db") resolves null           (signed-out viewer)
//   #slowdb     reads never answer                 (unreachable store)
//   #failwrite  every set() rejects                (a viewer who may not write)
//   #slowread   reads answer after 1.5 s           (a slow database)
(() => {
  const flag = name => location.hash.includes(name);
  const KEY = 'mock-claude-db';
  const load = () => { try { return JSON.parse(localStorage.getItem(KEY) || '{}'); } catch { return {}; } };
  const save = all => localStorage.setItem(KEY, JSON.stringify(all));
  const never = new Promise(() => {});
  const refuse = message => Promise.reject({ code: 'invalid_argument', message });
  const SEGMENT = /^[A-Za-z0-9_\-.~:@+]+$/;
  const check = (path, even) => {
    const parts = path.split('/');
    if (parts.length % 2 !== (even ? 0 : 1) || parts.some(p => !SEGMENT.test(p) || p === '.' || p === '..')) throw new TypeError('bad path: ' + path);
  };
  const snapshot = (id, data) => ({ id, exists: data !== undefined, data: () => data, metadata: { fromCache: false, hasPendingWrites: false } });
  const doc = path => {
    check(path, true);
    const id = path.split('/').pop();
    return {
      id, path,
      get: () => (flag('slowdb') ? never : Promise.resolve(snapshot(id, load()[path]))),
      set: data => {
        if (flag('failwrite')) return refuse('mock: this viewer may not write');
        if (new TextEncoder().encode(JSON.stringify(data)).length > 256 * 1024) return refuse('mock: document over 256 KiB');
        const all = load(); all[path] = JSON.parse(JSON.stringify(data)); save(all);
        return Promise.resolve();
      },
      delete: () => { const all = load(); delete all[path]; save(all); return Promise.resolve(); },
    };
  };
  const collection = path => {
    check(path, false);
    return {
      path,
      doc: id => doc(path + '/' + id),
      get: () => {
        if (flag('slowdb')) return never;
        const all = load();
        const late = value => (flag('slowread') ? new Promise(r => setTimeout(() => r(value), 1500)) : Promise.resolve(value));
        const docs = Object.keys(all).filter(k => k.startsWith(path + '/') && !k.slice(path.length + 1).includes('/')).sort()
          .map(k => snapshot(k.slice(path.length + 1), all[k]));
        return late({ docs, size: docs.length, empty: docs.length === 0 });
      },
    };
  };
  const db = Object.freeze({ doc, collection });
  const user = Object.freeze({ id: async () => 'u_test', isOwner: async () => true, canEdit: async () => true, can: async () => true });
  window.claude = Object.freeze({
    use: name => Promise.resolve(name === 'db' ? (flag('nodb') ? null : db) : name === 'user' ? user : null),
  });
})();
