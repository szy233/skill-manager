// Handing a suggestion to a conversation and knowing what came back for it. Pure.

import { buildInput } from './prompt.js';
import { kindOf } from './threads.js';
import { safeName } from './pack.js';
import { T } from './text.js';
import { printOf } from '../core/validate.js';

/** Only the person's own open suggestion travels: what Claude started itself, and restores, stay in the page. */
export const canHandOff = thread => Boolean(thread) && thread.state === 'open' && kindOf(thread) === 'suggestion' && !thread.restores;

/** The words of a thread, for the file: who said what, nothing else. */
export const turnsOf = thread => thread.turns
  .filter(t => (t.role === 'user' || t.role === 'assistant') && !t.error && typeof t.text === 'string' && t.text.trim())
  .map(t => ({ role: t.role, text: t.text }));

export const handoffFilename = (ws, id) => `${safeName((ws.tree.children[0] || {}).name || 'skill')}-${String(id).slice(1, 5)}.handoff.json`;

const wellFormed = h => Boolean(h) && typeof h === 'object' && typeof h.id === 'string' && h.id && typeof h.at === 'string';
const handoffsOf = thread => (Array.isArray(thread && thread.handoffs) ? thread.handoffs.filter(wellFormed) : []);

/** A fingerprint of every unit and section as it is now: taken at a handoff, it tells later which ops are stale. */
export function printsOf(ws) {
  const out = {};
  for (const [id, n] of ws.byId) if (n.kind !== 'root') out[id] = printOf(n);
  return out;
}

/** Remember a handoff. Only the newest keeps its prints, so a thread does not grow with every handoff. */
export function withHandoff(thread, { id, at, prints }) {
  const earlier = handoffsOf(thread).map(({ prints: _dropped, ...h }) => h);
  return { ...thread, handoffs: [...earlier, { id, at, ...(prints ? { prints } : {}) }] };
}
/** Mark a handoff answered; its prints have done their work. */
export function withAnswer(thread, handoffId, at) {
  return { ...thread, handoffs: handoffsOf(thread).map(h => (h.id === handoffId ? { id: h.id, at: h.at, answered: true, taken: at } : h)) };
}
/** The prints taken at a handoff, or undefined. */
export const printsFor = (thread, handoffId) => { const h = handoffsOf(thread).find(x => x.id === handoffId); return h && h.prints && typeof h.prints === 'object' ? h.prints : undefined; };

/**
 * Where an answer belongs: { thread, handoffId } or { problem }. An answer that names a handoff goes
 * to the thread that made it; a pasted reply, which names none, answers the latest open handoff of
 * the thread the person is in.
 */
export function takeFor(threads, taken, currentId) {
  const mine = threads.filter(t => t && kindOf(t) === 'suggestion' && !t.restores);
  if (taken.handoffId) {
    const thread = mine.find(t => handoffsOf(t).some(h => h.id === taken.handoffId));
    if (!thread) return { problem: 'unknown_handoff' };
    if (thread.state !== 'open') return { problem: 'thread_closed' };
    const list = handoffsOf(thread);
    if (list.find(h => h.id === taken.handoffId).answered === true) return { problem: 'already_taken' };
    // Handed off again since: that answer was written without the turns the later handoff carries.
    if (list[list.length - 1].id !== taken.handoffId) return { problem: 'superseded' };
    return { thread, handoffId: taken.handoffId };
  }
  const thread = mine.find(t => t.id === currentId);
  const open = thread && thread.state === 'open' ? [...handoffsOf(thread)].reverse().find(h => h.answered !== true) : null;
  return open ? { thread, handoffId: open.id } : { problem: 'no_open_handoff' };
}
/** The latest handoff of a thread: { id, at, answered, count }, or null when it was never handed off. */
export function handoffState(thread) {
  const list = handoffsOf(thread);
  if (!list.length) return null;
  const last = list[list.length - 1];
  return { id: last.id, at: last.at, answered: last.answered === true, count: list.length };
}

/**
 * What the person pastes into the conversation beside the file. With the companion skill: two
 * lines. Without it: everything the page itself would send — the rules, the reply format, the
 * skill with its unit ids, the suggestion and the talk so far — so that the file is not even
 * needed; null when the skill is too large to paste.
 */
export function handoffText({ withSkill, ws, thread }) {
  if (withSkill) return T.handoff.withSkill;
  let input;
  try { input = buildInput({ ws, thread }); } catch { return null; }
  if (input.mode !== 'full') return null;
  const said = input.messages.map((m, i) => (i === 0 ? m.content : `${m.role === 'assistant' ? 'YOUR EARLIER REPLY' : 'THE OWNER'}:\n${m.content}`)).join('\n\n');
  return `${T.handoff.plainLead}\n\n${said}\n\nReply with only one JSON object in the format above, in a code block, and nothing else: the owner pastes it back into the page.`;
}
