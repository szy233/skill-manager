// An in-memory stand-in for the platform's `desktop` capability: fs, shell, os, childProcess.
// Paths are kept as written ('~/x/y'); folders exist when a file lies under them or mkdir made them.
const enc = new TextEncoder(), dec = new TextDecoder('utf-8', { ignoreBOM: true });

export function fakeDesktop({ files = {}, platform = 'darwin', home = '/Users/me', failWrite = null, failRead = null, failTrash = false, folderPick = null, onExec = null } = {}) {
  const disk = new Map(Object.entries(files).map(([p, v]) => [p, typeof v === 'string' ? enc.encode(v) : v]));
  const dirs = new Set(), links = new Set(), trash = [];
  const norm = p => String(p).replace(/\/+$/, '');
  const isDir = p => dirs.has(norm(p)) || [...disk.keys()].some(k => k.startsWith(norm(p) + '/'));
  const err = (code, p) => new Error(`${code}: ${p}`);
  const fs = {
    writes: 0,
    async readFile(p, encoding) { if (failRead && failRead(norm(p))) throw err(failRead(norm(p)), p); const v = disk.get(norm(p)); if (!v) throw err(isDir(p) ? 'EISDIR' : 'ENOENT', p); return encoding === 'utf8' ? dec.decode(v) : v.slice(); },
    async writeFile(p, data) {
      if (failWrite && failWrite(norm(p), fs.writes)) throw err('EACCES', p);
      fs.writes++;
      disk.set(norm(p), typeof data === 'string' ? enc.encode(data) : data);
    },
    async readdir(p) {
      if (!isDir(p)) throw err('ENOENT', p);
      const names = new Map();
      for (const k of [...disk.keys(), ...dirs]) if (k.startsWith(norm(p) + '/')) {
        const name = k.slice(norm(p).length + 1).split('/')[0];
        const full = norm(p) + '/' + name;
        names.set(name, { name, isFile: disk.has(full), isDirectory: !disk.has(full), isSymbolicLink: links.has(full) });
      }
      return [...names.values()];
    },
    async stat(p) { const v = disk.get(norm(p)); if (!v && !isDir(p)) throw err('ENOENT', p); return { size: v ? v.length : 0, isFile: Boolean(v), isDirectory: !v, isSymbolicLink: false, mode: 0, mtimeMs: 0, ctimeMs: 0, birthtimeMs: 0 }; },
    async exists(p) { return disk.has(norm(p)) || isDir(p); },
    async mkdir(p) { dirs.add(norm(p)); },
  };
  const shell = {
    async trashItem(p) { if (failTrash) throw err('ENOTSUP', 'no Trash on this volume'); if (!disk.has(norm(p))) throw err('ENOENT', p); trash.push([norm(p), disk.get(norm(p))]); disk.delete(norm(p)); },
    async showItemInFolder() {},
  };
  const os = { platform: async () => platform, homedir: async () => home };
  const commands = [];
  const childProcess = { async exec(cmd, options) { commands.push(cmd); if (onExec) return onExec(cmd, options, { disk, enc }); return folderPick === null ? { stdout: '', stderr: 'User canceled.', code: 1, signal: null, truncated: false } : { stdout: folderPick + '\n', stderr: '', code: 0, signal: null, truncated: false }; } };
  return {
    fs, shell, os, childProcess, disk, trash, commands,
    text: p => (disk.has(p) ? dec.decode(disk.get(p)) : undefined),
    link: p => links.add(norm(p)),
  };
}
