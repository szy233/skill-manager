// Turn what the browser hands over — a drop, a folder picker, an archive — into entries
// { path, bytes } for intake.js. Everything here needs a browser; the decisions are in intake.js.

const bytesOf = async file => new Uint8Array(await file.arrayBuffer());
const isZip = bytes => bytes.length > 3 && bytes[0] === 0x50 && bytes[1] === 0x4b && bytes[2] === 0x03 && bytes[3] === 0x04;

/** A lone archive becomes the files inside it; anything else passes through. */
async function unpack(entries) {
  if (entries.length !== 1 || !isZip(entries[0].bytes)) return entries;
  if (!window.JSZip) throw new Error('the archive reader did not load');
  const zip = await window.JSZip.loadAsync(entries[0].bytes);
  const inside = Object.values(zip.files).filter(f => !f.dir);
  return Promise.all(inside.map(async f => ({ path: f.name, bytes: await f.async('uint8array') })));
}

/** Files chosen with a picker. A folder picker gives each file its path inside the folder. */
export async function entriesFromFiles(fileList) {
  const entries = await Promise.all([...fileList].map(async f => ({ path: f.webkitRelativePath || f.name, bytes: await bytesOf(f) })));
  return unpack(entries);
}

function readAll(reader) {
  return new Promise((resolve, reject) => {
    const all = [];
    const next = () => reader.readEntries(batch => { if (!batch.length) resolve(all); else { all.push(...batch); next(); } }, reject);
    next();
  });
}
async function walkEntry(entry, out) {
  if (entry.isFile) {
    const file = await new Promise((resolve, reject) => entry.file(resolve, reject));
    out.push({ path: entry.fullPath.replace(/^\//, ''), bytes: await bytesOf(file) });
  } else if (entry.isDirectory) {
    for (const child of await readAll(entry.createReader())) await walkEntry(child, out);
  }
}

/** Whatever was dropped on the page: folders are walked, loose files taken as they are. */
export async function entriesFromDrop(dataTransfer) {
  const roots = [...(dataTransfer.items || [])].map(item => (item.webkitGetAsEntry ? item.webkitGetAsEntry() : null)).filter(Boolean);
  if (!roots.length) return entriesFromFiles(dataTransfer.files || []);
  const out = [];
  for (const root of roots) await walkEntry(root, out);
  return unpack(out);
}
