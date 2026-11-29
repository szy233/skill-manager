// Handing a suggestion to a conversation and knowing what came back for it. Pure.

import { buildInput } from './prompt.js';
import { kindOf } from './threads.js';
import { safeName } from './pack.js';
import { T } from './text.js';

/** Only the person's own open suggestion travels: what Claude started itself, and restores, stay in the page. */
export const canHandOff = thread => Boolean(thread) && thread.state === 'open' && kindOf(thread) === 'suggestion' && !thread.restores;

/** The words of a thread, for the file: who said what, nothing else. */
export const turnsOf = thread => thread.turns
  .filter(t => (t.role === 'user' || t.role === 'assistant') && !t.error && typeof t.text === 'string' && t.text.trim())
  .map(t => ({ role: t.role, text: t.text }));

export const handoffFilename = (ws, id) => `${safeName((ws.tree.children[0] || {}).name || 'skill')}-${String(id).slice(1, 5)}.handoff.json`;

const wellFormed = h => Boolean(h) && typeof h === 'object' && typeof h.id === 'string' && h.id && typeof h.at === 'string';
const handoffsOf = thread => (Array.isArray(thread && thread.handoffs) ? thread.handoffs.filter(wellFormed) : []);

export function withHandoff(thread, { id, at }) {
  return { ...thread, handoffs: [...handoffsOf(thread), { id, at }] };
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
