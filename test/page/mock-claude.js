// A stand-in for the platform's `window.claude`, for the browser smoke test only.
// Documents live in localStorage so a reload sees them. Switches, read from location.hash:
//   #nodb       use("db") resolves null           (signed-out viewer)
//   #slowdb     reads never answer                 (unreachable store)
//   #failwrite  every set() rejects                (a viewer who may not write)
//   #slowread   reads answer after 1.5 s           (a slow database)
//   #nosample   use("sample") resolves null        (a view that cannot call Claude)
//   #nodownload use("downloads") resolves null
//   #desktop    use("desktop") is the installed app: an in-memory disk with ~/skills/reading-notes (from the
//               example), window.__disk; the folder dialog answers window.__folderPick (unset: cancelled)
//   #desktop-installable  use("desktop") has only install, state "available"; request sets window.__installRequested
//   #desktop-denied       the app, but every file call is refused (EPERM) and the permission reads "denied"
// `sample` answers from window.__replies, set by the test: { text } | { error: { code } } | { hang: true },
// each optionally with delayMs. `downloads` records into window.__saved; window.__downloadAnswer = a code
// makes it reject with that code.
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
  window.__sampleCalls = 0; window.__sampleInputs = []; window.__sampleOpts = []; window.__saved = [];
  const sample = Object.assign(async (input, opts = {}) => {
    window.__sampleCalls += 1;
    window.__sampleInputs.push(input);
    window.__sampleOpts.push({ modelTier: opts.modelTier, cache: opts.cache, tools: (opts.tools || []).map(t => t.name) });
    const step = (window.__replies || []).shift() || { error: { code: 'failed', message: 'mock: no reply scripted' } };
    const cancelled = { code: 'cancelled', message: 'mock: aborted' };
    const aborted = new Promise((_, reject) => { if (opts.signal) opts.signal.addEventListener('abort', () => reject(cancelled)); });
    aborted.catch(() => {});                                   // not every step waits on it
    if (opts.signal && opts.signal.aborted) throw cancelled;
    if (step.hang) return aborted;
    // ignoreAbort: a platform that does not reject when the page aborts, and answers anyway
    if (step.delayMs) await (step.ignoreAbort ? new Promise(r => setTimeout(r, step.delayMs)) : Promise.race([new Promise(r => setTimeout(r, step.delayMs)), aborted]));
    if (step.error) throw step.error;
    const text = typeof step.text === 'string' ? step.text : JSON.stringify(step.text);
    if (opts.onText) opts.onText({ text, delta: text });
    return { text, truncated: false };
  }, { limits: async () => ({ images: false }) });
  const downloads = Object.freeze({
    save: async ({ filename, data }) => {
      if (window.__downloadAnswer) throw { code: window.__downloadAnswer, message: 'mock' };
      const bytes = typeof data === 'string' ? new TextEncoder().encode(data) : data instanceof Blob ? new Uint8Array(await data.arrayBuffer()) : new Uint8Array(data.buffer || data);
      window.__saved.push({ filename, bytes });
      return { status: 'saved' };
    },
  });
  // ---- the desktop app ----
  async function desktop() {
    const installable = flag('desktop-installable');
    const install = { state: async () => (installable ? 'available' : 'unavailable'), request: async () => { window.__installRequested = true; return 'installed'; } };
    if (!flag('desktop')) return { install };
    if (installable) return { install };
    const disk = window.__disk = window.__disk || new Map();
    if (!disk.size) {
      const bundle = JSON.parse(await (await fetch('app/example.json')).text());
      for (const [path, f] of Object.entries(bundle.files)) if (typeof f.text === 'string') disk.set('~/skills/' + path, f.text);
    }
    window.__dirs = window.__dirs || new Set();
    window.__trashed = window.__trashed || [];
    window.__installState = 'installed';
    const deniedAtStart = flag('desktop-denied');
    const denied0 = () => deniedAtStart || window.__denyNow === true;          // window.__denyNow: refuse from now on
    const no = p => Promise.reject(new Error('EPERM: not allowed: ' + p));
    const norm = p => String(p).replace(/\/+$/, '');
    const isDir = p => window.__dirs.has(norm(p)) || [...disk.keys()].some(k => k.startsWith(norm(p) + '/'));
    const fs = {
      readFile: async (p, enc) => { if (denied0()) return no(p); if (!disk.has(norm(p))) throw new Error('ENOENT: ' + p); const t = disk.get(norm(p)); return enc === 'utf8' ? t : new TextEncoder().encode(t); },
      writeFile: async (p, data) => { if (denied0()) return no(p); disk.set(norm(p), typeof data === 'string' ? data : new TextDecoder().decode(data)); },
      readdir: async p => {
        if (denied0()) return no(p);
        if (!isDir(p)) throw new Error('ENOENT: ' + p);
        const names = new Map();
        for (const k of [...disk.keys(), ...window.__dirs]) if (k.startsWith(norm(p) + '/')) {
          const name = k.slice(norm(p).length + 1).split('/')[0], full = norm(p) + '/' + name;
          names.set(name, { name, isFile: disk.has(full), isDirectory: !disk.has(full), isSymbolicLink: false });
        }
        return [...names.values()];
      },
      stat: async p => { if (denied0()) return no(p); if (!disk.has(norm(p)) && !isDir(p)) throw new Error('ENOENT: ' + p); return { size: (disk.get(norm(p)) || '').length, isFile: disk.has(norm(p)), isDirectory: !disk.has(norm(p)), isSymbolicLink: false }; },
      exists: async p => { if (denied0()) return no(p); return disk.has(norm(p)) || isDir(p); },
      mkdir: async p => { if (denied0()) return no(p); window.__dirs.add(norm(p)); },
    };
    return {
      install: { state: async () => 'installed', request: async () => 'installed' },
      fs,
      shell: { trashItem: async p => { window.__trashed.push(p); disk.delete(norm(p)); }, showItemInFolder: async p => { window.__shown = p; } },
      os: { platform: async () => 'darwin', homedir: async () => '/Users/me' },
      childProcess: { exec: async (cmd, options) => { if (window.__onExec && !/choose folder|FolderBrowserDialog/.test(cmd)) return window.__onExec(cmd, options); window.__pickCommand = cmd; return window.__folderPick ? { stdout: window.__folderPick + '\n', code: 0 } : { stdout: '', code: 1 }; } },
      permissions: { state: async () => (denied0() ? 'denied' : 'granted'), manage: async () => { window.__managed = true; } },
      window: { setOptions: async o => { window.__windowOptions = o; return { applied: 'now', reloading: false, options: o }; } },
      app: { dock: { setIcon: async url => { window.__dockIcon = url; return { written: true }; } } },
    };
  }


  window.claude = Object.freeze({
    use: name => (name === 'desktop' ? desktop() : Promise.resolve(
      name === 'db' ? (flag('nodb') ? null : db) : name === 'user' ? user
      : name === 'sample' ? (flag('nosample') ? null : sample) : name === 'downloads' ? (flag('nodownload') ? null : downloads) : null)),
  });
})();
