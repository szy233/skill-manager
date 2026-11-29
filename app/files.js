// Turn what the browser hands over — a drop, a folder picker, an archive — into entries
// { path, bytes } for intake.js. Nothing is read before its name and declared size are checked:
// only a lone file, or the files inside a folder holding a SKILL.md, are read or inflated, and
// version control and dependency folders are not even walked.

import { planReading, isJunkFolder } from './intake.js';
import { T } from './text.js';

const NOTHING = new Uint8Array(0);
const MAX_ARCHIVE = 64 * 1024 * 1024;
const isZip = bytes => bytes.length > 3 && bytes[0] === 0x50 && bytes[1] === 0x4b && bytes[2] === 0x03 && bytes[3] === 0x04;
const bytesOf = async file => new Uint8Array(await file.arrayBuffer());
const tooBig = size => ({ ok: false, code: 'too_big', message: T.intake.tooBig((size / 1024 / 1024).toFixed(1)) });

/** items: [{ path, size, read() }] → entries, reading only what the plan keeps; or a refusal. */
async function readPlanned(items) {
  const plan = planReading(items);
  if (plan.ok === false) return plan;
  return Promise.all(items.map(async it => ({ path: it.path, bytes: plan.read.has(it.path) ? await it.read() : NOTHING })));
}

/** One item: an archive is opened and planned like a folder; anything else is read as it is. */
async function single(item) {
  if (item.size > MAX_ARCHIVE) return tooBig(item.size);
  const bytes = await item.read();
  if (!isZip(bytes)) return [{ path: item.path, bytes }];
  const JSZip = globalThis.JSZip;
  if (!JSZip) throw new Error('the archive reader did not load');
  const zip = await JSZip.loadAsync(bytes);
  const inside = Object.values(zip.files).filter(f => !f.dir);
  return readPlanned(inside.map(f => ({
    path: f.name,
    size: (f._data && f._data.uncompressedSize) || 0,                // declared in the archive, known before inflating
    read: () => f.async('uint8array'),
  })));
}

const plan = items => (items.length === 1 ? single(items[0]) : readPlanned(items));

/** Files chosen with a picker. A folder picker gives each file its path inside the folder. */
export function entriesFromFiles(fileList) {
  return plan([...fileList].map(f => ({ path: f.webkitRelativePath || f.name, size: f.size, read: () => bytesOf(f) })));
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
    const file = await new Promise((resolve, reject) => entry.file(resolve, reject));   // a handle: nothing read yet
    out.push({ path: entry.fullPath.replace(/^\//, ''), size: file.size, read: () => bytesOf(file) });
  } else if (entry.isDirectory && !isJunkFolder(entry.name)) {
    for (const child of await readAll(entry.createReader())) await walkEntry(child, out);
  }
}

/** Whatever was dropped on the page: folders are walked, loose files taken as they are. */
export async function entriesFromDrop(dataTransfer) {
  const roots = [...(dataTransfer.items || [])].map(item => (item.webkitGetAsEntry ? item.webkitGetAsEntry() : null)).filter(Boolean);
  if (!roots.length) return entriesFromFiles(dataTransfer.files || []);
  const items = [];
  for (const root of roots) await walkEntry(root, items);
  return plan(items);
}
