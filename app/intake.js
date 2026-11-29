// What a person dropped onto the page → the files of one or more skills, or a bundle, or a clear no.
// Pure: the caller turns a dropped folder or an opened archive into entries { path, bytes }.

import { TEXT_EXTENSIONS } from '../core/graph.js';
import { BUNDLE_FORMAT } from '../core/bundle.js';
import { ANSWER_FORMAT } from '../core/handoff.js';
import { T } from './text.js';

const MAX_TOTAL = 8 * 1024 * 1024;
const MAX_BINARY = 2 * 1024 * 1024;
const JUNK_SEGMENTS = new Set(['__MACOSX', '.git', 'node_modules']);
const strict = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });

const basename = path => path.split('/').pop();
const dirname = path => (path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '');
const extension = path => (basename(path).includes('.') ? basename(path).split('.').pop() : '');
const decode = bytes => { try { return strict.decode(bytes); } catch { return null; } };
const some = names => names.slice(0, 3).join('、') + (names.length > 3 ? ` 等 ${names.length} 个文件` : '');

const cleanPath = path => String(path).replace(/\\/g, '/').replace(/^(\.\/|\/)+/, '');
/** Folders and files that are never part of a skill: system litter, version control, dependencies. */
export function isJunk(path) {
  const segments = cleanPath(path).split('/');
  const name = segments[segments.length - 1];
  return !name || name === '.DS_Store' || name.startsWith('._') || segments.some(s => JUNK_SEGMENTS.has(s));
}
export const isJunkFolder = name => JUNK_SEGMENTS.has(name);

function clean(entries) {
  return entries.filter(e => !isJunk(e.path)).map(e => ({ path: cleanPath(e.path), bytes: e.bytes }));
}

/**
 * Decide from names and declared sizes alone which entries of a listing [{ path, size }] are worth
 * reading: a lone file (it may be an archive or a bundle), or whatever sits in a folder holding a
 * SKILL.md. Returns { read: Set<path> } or the same too_big refusal readEntries gives.
 */
export function planReading(listing) {
  const live = listing.filter(e => !isJunk(e.path));
  if (live.length <= 1) return { read: new Set(live.map(e => e.path)) };
  const dirs = live.filter(e => basename(cleanPath(e.path)) === 'SKILL.md').map(e => dirname(cleanPath(e.path)));
  const inSkill = path => dirs.includes('') || dirs.some(d => cleanPath(path).startsWith(d + '/'));
  const chosen = live.filter(e => inSkill(e.path));
  const total = chosen.reduce((n, e) => n + (Number(e.size) || 0), 0);
  if (total > MAX_TOTAL) return { ok: false, code: 'too_big', message: T.intake.tooBig((total / 1024 / 1024).toFixed(1)) };
  return { read: new Set(chosen.map(e => e.path)) };
}

/** Directory prefix shared by every path in the list ('' when there is none). */
function commonDir(dirs) {
  let prefix = dirs[0].split('/');
  for (const d of dirs.slice(1)) {
    const parts = d.split('/');
    let i = 0;
    while (i < prefix.length && i < parts.length && prefix[i] === parts[i]) i++;
    prefix = prefix.slice(0, i);
  }
  return prefix.filter(Boolean).join('/');
}

/**
 * Returns { ok: true, kind: "files", files, notes } | { ok: true, kind: "bundle", text, notes } | { ok: true, kind: "answer", text, notes }
 *       | { ok: false, code: "empty" | "no_skill" | "too_big", message }.
 */
export function readEntries(entries) {
  const all = clean(entries);
  if (!all.length) return { ok: false, code: 'empty', message: T.intake.empty };

  if (all.length === 1 && extension(all[0].path).toLowerCase() === 'json') {
    const text = decode(all[0].bytes);
    try {
      const found = text ? JSON.parse(text) : null;
      const isObject = v => v !== null && typeof v === 'object' && !Array.isArray(v);
      // An answer from a conversation — alone, or riding in the bundle it answers — is never a skill to open.
      if (isObject(found) && (found.format === ANSWER_FORMAT || isObject(found.answer))) return { ok: true, kind: 'answer', text, notes: [] };
      if (isObject(found) && found.format === BUNDLE_FORMAT) return { ok: true, kind: 'bundle', text, notes: [] };
    } catch { /* not a bundle */ }
  }

  const skillDirs = all.filter(e => basename(e.path) === 'SKILL.md').map(e => dirname(e.path));
  if (!skillDirs.length) {
    const near = all.find(e => basename(e.path).toLowerCase() === 'skill.md');
    if (near) return { ok: false, code: 'no_skill', message: T.intake.wrongCase(basename(near.path)) };
    const top = [...new Set(all.map(e => e.path.split('/')[0]))];
    return { ok: false, code: 'no_skill', message: T.intake.noSkill(top.slice(0, 5).join('、') + (top.length > 5 ? ' 等' : '')) };
  }

  // Keep only what sits inside a skill folder, and drop the path above the shallowest one.
  const rootSkill = skillDirs.includes('');
  const inSkill = path => rootSkill || skillDirs.some(d => path.startsWith(d + '/'));
  const strip = rootSkill ? '' : commonDir(skillDirs.map(dirname));
  const kept = all.filter(e => inSkill(e.path));
  const notes = [];
  if (kept.length < all.length) notes.push(T.intake.leftOut(all.length - kept.length));

  const files = new Map();
  const upper = [], undecodable = [];
  let oversized = 0, total = 0;
  for (const { path, bytes } of kept) {
    const rel = strip ? path.slice(strip.length + 1) : path;
    const ext = extension(path);
    const textual = ext.toLowerCase() === 'md' || TEXT_EXTENSIONS.has(ext.toLowerCase());
    const text = textual ? decode(bytes) : null;
    if (text === null && !textual && bytes.length > MAX_BINARY) { oversized++; continue; }
    if (textual && text === null) undecodable.push(basename(path));
    if (ext !== ext.toLowerCase() && ext.toLowerCase() === 'md') upper.push(basename(path));
    total += bytes.length;
    files.set(rel, text === null ? bytes : text);
  }
  if (total > MAX_TOTAL) return { ok: false, code: 'too_big', message: T.intake.tooBig((total / 1024 / 1024).toFixed(1)) };
  if (oversized) notes.push(T.intake.oversized(oversized));
  if (upper.length) notes.push(T.intake.upperCase(some(upper)));
  if (undecodable.length) notes.push(T.intake.notUtf8(some(undecodable)));
  return { ok: true, kind: 'files', files, notes };
}
