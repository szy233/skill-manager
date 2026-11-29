// What leaves the page: one skill as an archive, or — for a governed workspace — the change list
// for its owner's own flow. Nothing here writes to the workspace.

import { exportBundle } from '../core/bundle.js';
import { skillRelations } from '../core/relations.js';
import { validate } from '../core/validate.js';

const dirOf = skill => (skill.file.endsWith('/SKILL.md') ? skill.file.slice(0, -'/SKILL.md'.length) : '');
const inDir = (path, dir) => dir === '' || path.startsWith(dir + '/');

/** A name that is safe as a file name on any system: letters, digits, CJK, dot, dash, underscore; at most 80. */
export function safeName(name) {
  const cleaned = String(name).replace(/[^A-Za-z0-9._一-鿿-]+/g, '-').replace(/\.{2,}/g, '.').replace(/^[-.]+|[-.]+$/g, '').slice(0, 80);
  return cleaned || 'skill';
}

/** Every file of one skill, each path starting with the skill's folder: { name, files: [{ path, data }] }. */
export function skillFiles(ws, skillId) {
  const skill = ws.byId.get(skillId);
  if (!skill || skill.kind !== 'skill') return null;
  const dir = dirOf(skill);
  // In the archive the skill's own folder is the top: whatever sat above it in the workspace is dropped.
  const folder = dir === '' ? safeName(skill.name) : dir.split('/').pop();
  const files = [...ws.files].filter(([path]) => inDir(path, dir)).map(([path, data]) => ({ path: `${folder}/${dir === '' ? path : path.slice(dir.length + 1)}`, data }));
  return { name: skill.name, files };
}

/** The skills `skillId` refers to, in workspace order: what has to be installed with it. */
export function companionsOf(ws, skillId) {
  const to = new Set(skillRelations(ws).links.filter(l => l.from === skillId).map(l => l.to));
  return ws.tree.children.filter(s => to.has(s.id)).map(s => s.id);
}

/** The files as one zip archive. */
export async function archive(files) {
  const JSZip = globalThis.JSZip;
  if (!JSZip) throw new Error('the archive library did not load');
  const zip = new JSZip();
  for (const f of files) zip.file(f.path, f.data);
  return zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
}

/** The skills a landing (or its undo) changed files of. */
export function changedSkills(ws, entry) {
  const paths = Object.keys((entry && entry.after) || {});
  return ws.tree.children.filter(s => s.kind === 'skill' && paths.some(p => inDir(p, dirOf(s)))).map(s => s.id);
}

/**
 * The export for a governed workspace: a bundle whose copy of the change set holds the ops the
 * person accepted, plus the ops code held for the owner (protected or guarded text — the owner's
 * flow lists those and decides). Rejected, undecided and void ops are left out and named in `leftOut`;
 * `accepted` lists the ids the person accepted (both are notes the kernel ignores). Other threads'
 * drafts are not included. No file is changed.
 * Returns { filename, text, changeSet } or null when there is no such change set.
 */
export function exportAccepted(ws, csId, decisions = {}, { now, tool } = {}) {
  const cs = ws.changeSets.find(c => c.id === csId);
  if (!cs) return null;
  const found = validate(ws, cs).ops;
  const kept = (op, i) => (found[i].status === 'ok' && decisions[op.id] === 'accept') || (found[i].status === 'held' && decisions[op.id] !== 'reject');
  const ops = cs.ops.filter(kept);
  // What stays behind is named, not carried: which op, where it pointed, and why it is not in the list.
  const leftOut = cs.ops.map((op, i) => (kept(op, i) ? null : {
    id: op.id, op: op.op, ...Object.fromEntries(['target', 'into', 'parent', 'from', 'to'].filter(k => op[k]).map(k => [k, op[k]])),
    reason: found[i].status === 'void' ? found[i].issues[0].code : decisions[op.id] === 'reject' ? 'rejected' : 'undecided',
  })).filter(Boolean);
  const accepted = ops.filter(op => decisions[op.id] === 'accept').map(op => op.id);     // the rest of `ops` are held for the owner
  const changeSet = { ...cs, ops, status: 'exported', accepted, ...(leftOut.length ? { leftOut } : {}) };
  // Other suggestions' drafts are unreviewed work: they stay in the page. What already landed or was exported is history and goes along.
  const sets = ws.changeSets.filter(c => c.id === csId || c.status === 'landed' || c.status === 'exported').map(c => (c.id === csId ? changeSet : c));
  const text = exportBundle({ ...ws, changeSets: sets }, { now, tool });
  const names = ws.tree.children.filter(s => s.kind === 'skill').map(s => s.name);
  return { filename: `${safeName(names.join('-'))}-changes.json`, text, changeSet };
}

/** Offer a file through the platform. Resolves "saved" | "declined" | "busy" | "unavailable"; never throws. */
export async function save(downloads, { filename, data }) {
  if (!downloads || typeof downloads.save !== 'function') return 'unavailable';
  try { await downloads.save({ filename, data }); return 'saved'; }
  catch (e) { return e && e.code === 'declined' ? 'declined' : e && e.code === 'rate_limited' ? 'busy' : 'unavailable'; }
}
