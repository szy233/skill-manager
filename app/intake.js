// What a person dropped onto the page → the files of one or more skills, or a bundle, or a clear no.
// Pure: the caller turns a dropped folder or an opened archive into entries { path, bytes }.

import { TEXT_EXTENSIONS } from '../core/graph.js';
import { BUNDLE_FORMAT } from '../core/bundle.js';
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

function clean(entries) {
  const out = [];
  for (const entry of entries) {
    const path = String(entry.path).replace(/\\/g, '/').replace(/^(\.\/|\/)+/, '');
    const segments = path.split('/');
    const name = segments[segments.length - 1];
    if (!name || name === '.DS_Store' || name.startsWith('._') || segments.some(s => JUNK_SEGMENTS.has(s))) continue;
    out.push({ path, bytes: entry.bytes });
  }
  return out;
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
 * Returns { ok: true, kind: "files", files, notes } | { ok: true, kind: "bundle", text, notes }
 *       | { ok: false, code: "empty" | "no_skill" | "too_big", message }.
 */
export function readEntries(entries) {
  const all = clean(entries);
  if (!all.length) return { ok: false, code: 'empty', message: T.intake.empty };

  if (all.length === 1 && extension(all[0].path).toLowerCase() === 'json') {
    const text = decode(all[0].bytes);
    try { if (text && JSON.parse(text).format === BUNDLE_FORMAT) return { ok: true, kind: 'bundle', text, notes: [] }; } catch { /* not a bundle */ }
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
