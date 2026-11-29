// The trash: what landings removed, and bringing one piece back as a change to review. Pure.
// Trash items can come from a bundle someone else made, so nothing in them is taken on trust.

import { normalizeChangeSet } from '../core/changeset.js';
import { T } from './text.js';

const HEADING = /^#{1,6}\s/;
const text = v => typeof v === 'string' && v.trim().length > 0;
const wellFormed = t => Boolean(t) && typeof t === 'object' && text(t.sid) && text(t.path) && text(t.text);
export const trashKey = t => `${t.entry}:${t.sid}`;

/**
 * What the trash shows, newest first: [{ key, sid, path, text, date, suggestion, canRestore }].
 * `restored` lists the keys already brought back; they are left out. `canRestore` is false when the file is gone.
 */
export function trashList(ws, { restored = [] } = {}) {
  const back = new Set(restored);
  return ws.trash.filter(wellFormed).filter(t => !back.has(trashKey(t))).reverse().map(t => ({
    key: trashKey(t), sid: t.sid, path: t.path, text: t.text, date: typeof t.date === 'string' ? t.date : '',
    suggestion: (ws.changeSets.find(c => c.id === t.by) || {}).suggestion || '',
    canRestore: typeof ws.files.get(t.path) === 'string',
  }));
}

/**
 * A change set in the person's name that adds the removed text back: after the unit that preceded it
 * if that is still in the same file, else at the end of what held it, else at the top level of its
 * file. A removed section always returns under what held it, never inside another section.
 * null when its file is gone. The result is not stamped; it is reviewed and landed like any list.
 */
export function restoreDraft(ws, item, { id, now }) {
  if (!wellFormed(item) || typeof ws.files.get(item.path) !== 'string') return null;
  const here = sid => {
    const n = typeof sid === 'string' ? ws.byId.get(sid) : null;
    return n && n.file === item.path && n.kind !== 'root' && n.bkind !== 'frontmatter' ? n : null;
  };
  const body = item.text.replace(/\s+$/, '');
  const isSection = HEADING.test(body);
  const before = isSection ? null : here(item.after);
  const top = () => [...ws.byId.values()].find(n => n.file === item.path && (n.kind === 'skill' || n.kind === 'file')) || null;
  const after = before && before.span && before.kind !== 'section' ? before : null;
  const parent = after || here(item.parent) || top();
  if (!parent) return null;
  // Say where it goes, and never claim the original place unless that is what it is.
  const name = n => { const s = String(n.name || n.id); return s.length > 40 ? s.slice(0, 40) + '…' : s; };
  const hasSections = parent.children && parent.children.some(c => c.kind === 'section' && c.file === item.path);
  const place = after ? (item.adjacent === true ? T.trash.placeExact(name(after)) : T.trash.placeAfter(name(after)))
    : isSection ? T.trash.placeFirst(name(parent))
    : parent.span || !hasSections ? T.trash.placeEnd(name(parent)) : T.trash.placeBody(name(parent));
  const first = body.split('\n')[0];
  return normalizeChangeSet(
    { understanding: T.trash.understanding, ops: [{ op: 'add', parent: parent.id, new_text: body, why: T.trash.why(typeof item.date === 'string' ? item.date : '', place), why_new: T.trash.reason }] },
    { id, source: 'human', suggestion: `${T.trash.reason}：${first.length > 60 ? first.slice(0, 60) + '…' : first}`, created: now });
}

/**
 * The keys of the trash items that are back in the skill: a restore thread has landed, its landing
 * stands, and the list that landed still holds the add of that very text.
 */
export function restoredKeys(ws, threads) {
  const out = [];
  for (const t of Array.isArray(threads) ? threads : []) {
    if (!t || typeof t.restores !== 'string' || t.state !== 'landed') continue;
    const cs = ws.changeSets.find(c => c.id === t.csId && c.status === 'landed');
    const item = ws.trash.find(x => wellFormed(x) && trashKey(x) === t.restores);
    const entry = cs && ws.history.find(e => e.changeSet === cs.id && !e.undone);
    if (!cs || !item || !entry) continue;
    const text = item.text.replace(/\s+$/, '');
    if (cs.ops.some(o => o.op === 'add' && o.new_text === text && Array.isArray(entry.applied) && entry.applied.includes(o.id))) out.push(t.restores);
  }
  return out;
}
