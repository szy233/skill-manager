// A handoff: a bundle that takes one suggestion out of the page — the skill's files and IDs, the
// suggestion, the conversation so far — and the answer that comes back for it. Whoever reads one
// treats it as data: nothing in a handoff or an answer decides who proposed a list, whether it is
// accepted, or what the receiving side's history says.

import { exportBundle, importBundle, BundleError } from './bundle.js';
import { parseModelReply } from './changeset.js';

export const HANDOFF_FORMAT = 'skill-bubble/handoff@1';
export const ANSWER_FORMAT = 'skill-bubble/answer@1';
const MAX_BYTES = 20_000_000;

const isObject = v => v !== null && typeof v === 'object' && !Array.isArray(v);
const isText = v => typeof v === 'string' && v.length > 0;

function parse(text, maxBytes = MAX_BYTES) {
  if (typeof text !== 'string') throw new BundleError('this is not text');
  if (text.length > maxBytes) throw new BundleError(`this file is too large (${text.length} characters; the limit is ${maxBytes})`);
  try { return JSON.parse(text); } catch { return undefined; }
}

function wellFormedHandoff(h) {
  if (!isObject(h) || h.format !== HANDOFF_FORMAT || !isText(h.id)) return null;
  if (!isObject(h.suggestion) || !isText(h.suggestion.id) || typeof h.suggestion.text !== 'string') return null;
  const turns = (Array.isArray(h.turns) ? h.turns : [])
    .filter(t => isObject(t) && (t.role === 'user' || t.role === 'assistant') && typeof t.text === 'string')
    .map(t => ({ role: t.role, text: t.text }));
  return { format: HANDOFF_FORMAT, id: h.id, made: isText(h.made) ? h.made : null, tool: isText(h.tool) ? h.tool : null,
    suggestion: { id: h.suggestion.id, text: h.suggestion.text }, turns, draft: isText(h.draft) ? h.draft : null };
}

/**
 * The file that carries a suggestion out of the page: the workspace with only the named draft,
 * no history and no trash, plus the handoff itself.
 */
export function makeHandoff(ws, { id, suggestion, turns = [], draftId = null, now, tool } = {}) {
  const draft = draftId ? ws.changeSets.filter(c => c.id === draftId) : [];
  const handoff = wellFormedHandoff({ format: HANDOFF_FORMAT, id, made: now ?? new Date().toISOString(), tool, suggestion, turns, draft: draft.length ? draftId : null });
  if (!handoff) throw new BundleError('a handoff needs an id and a suggestion with an id and a text');
  const bundle = JSON.parse(exportBundle({ ...ws, changeSets: draft, history: [], trash: [] }, { now: handoff.made, tool }));
  return JSON.stringify({ ...bundle, handoff }, null, 1);
}

/** Open a handoff: the workspace it carries, and the handoff. Throws BundleError with a sentence. */
export function readHandoff(text, { today } = {}) {
  const raw = parse(text);
  if (raw === undefined) throw new BundleError('this is not a handoff: it is not JSON');
  const ws = importBundle(text, { today });
  if (raw.handoff === undefined) throw new BundleError('this bundle has no handoff: it was not made with 交给对话');
  const handoff = wellFormedHandoff(raw.handoff);
  if (!handoff) throw new BundleError('this bundle\'s handoff is damaged');
  return { ws, handoff };
}

/** The same file with the answer in it. `reply` is what the model wrote, as an object, left as it is. */
export function attachAnswer(text, reply, { now, tool } = {}) {
  if (!isObject(reply)) throw new BundleError('the reply must be a JSON object');
  const { handoff } = readHandoff(text);
  const raw = parse(text);
  return JSON.stringify({ ...raw, answer: { format: ANSWER_FORMAT, handoff: handoff.id, made: now ?? new Date().toISOString(), tool: isText(tool) ? tool : null, reply } }, null, 1);
}

/**
 * What a returned file or a pasted text holds: { handoffId, reply }. It reads a bundle with an
 * answer, an answer alone, or text that contains a reply object (then handoffId is null). The
 * bundle around an answer is not opened, and nothing but the handoff's id and the reply is returned.
 */
export function takeAnswer(text, { maxBytes = MAX_BYTES } = {}) {
  const raw = parse(text, maxBytes);
  const answer = isObject(raw) && isObject(raw.answer) ? raw.answer : isObject(raw) && raw.format === ANSWER_FORMAT ? raw : null;
  if (answer) {
    if (answer.format !== ANSWER_FORMAT) throw new BundleError('this file\'s answer is in a format this version does not read');
    if (!isObject(answer.reply)) throw new BundleError('this answer has no reply in it');
    if (!isText(answer.handoff)) throw new BundleError('this answer does not say which handoff it answers');
    return { handoffId: answer.handoff, reply: answer.reply };
  }
  if (isObject(raw) && (raw.handoff !== undefined || raw.format !== undefined)) throw new BundleError('this file has no answer in it yet');
  let reply;
  try { reply = parseModelReply(text); }
  catch (e) { throw new BundleError(/cut off/.test(e.message) ? 'this reply is cut off: its JSON never closes' : 'there is no answer in this: no JSON reply was found'); }
  if (!isObject(reply)) throw new BundleError('there is no answer in this: no JSON reply was found');
  return { handoffId: null, reply };
}
