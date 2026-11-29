// One turn of the conversation: send, read the reply, and hand it to the kernel.
// Whatever `sample` or the model does, runTurn resolves — a failure is a turn that says so.

import { resolveId } from '../core/workspace.js';
import { parseModelReply, normalizeChangeSet } from '../core/changeset.js';
import { stampChangeSet } from '../core/validate.js';
import { buildInput, tools, INPUT_LIMIT, PromptError } from './prompt.js';
import { addAssistantTurn, carryDecisions, draftOf, withDraft, nextChangeSetId, kindOf } from './threads.js';

export const ERROR_CODES = ['no_sample', 'not_granted', 'rate_limited', 'too_large', 'bad_reply', 'truncated', 'refused', 'cancelled', 'session_expired', 'failed'];
export const MAX_OPS = 60;
export const MAX_OP_TEXT = 60000;     // characters; an op whose new text is longer is not a unit edit
const MAX_SAID = 2000, MAX_QUESTIONS = 5, REPAIR_QUOTE = 4000, MAX_ASIDES = 2;
const REPAIR = 'That was not a JSON object I could read. Reply again with ONE JSON object in the format described, and nothing else.';

const PLATFORM = {
  not_granted: 'not_granted', rate_limited: 'rate_limited', refused: 'refused', cancelled: 'cancelled',
  prompt_too_large: 'too_large', session_expired: 'session_expired', invalid_json: 'bad_reply',
  sampling_disabled: 'no_sample', capability_disabled: 'no_sample', capability_removed: 'no_sample', unavailable: 'no_sample',
};
const codeOf = (e, signal) => (signal && signal.aborted ? 'cancelled' : PLATFORM[e && e.code] || 'failed');
const clip = v => (typeof v === 'string' ? v.slice(0, MAX_SAID) : '');
const bytes = text => new TextEncoder().encode(text).length;

/**
 * The reply as an object, or null. parseModelReply takes the first JSON object it can read, which
 * for a cut-off or slightly broken reply is one of the ops inside it; a reply is only what has a
 * reply's fields.
 */
function readReply(text) {
  let found;
  try { found = parseModelReply(text); } catch { return null; }
  return isReply(found) ? found : null;
}
/** Whether a parsed object is a reply at all: it has at least one of the fields a reply is made of. */
export const isReply = found => Boolean(found) && typeof found === 'object' && !Array.isArray(found)
  && (Array.isArray(found.ops) || typeof found.say === 'string' || Array.isArray(found.ask) || typeof found.understanding === 'string');

/** `promise`, or a rejection as soon as the signal aborts: stopping must not wait for the platform. */
function untilAborted(promise, signal) {
  if (!signal) return promise;
  const cancelled = { code: 'cancelled', message: 'stopped' };
  if (signal.aborted) return Promise.reject(cancelled);
  return new Promise((resolve, reject) => {
    signal.addEventListener('abort', () => reject(cancelled), { once: true });
    Promise.resolve(promise).then(resolve, reject);
  });
}

/**
 * Run the thread's next turn. The thread's last turn is the person's.
 * Resolves { base, ws, thread, outcome, noticed }: `base` is the workspace given (the caller applies the
 * result only if that is still the one on screen), `ws` holds the new draft if there is one, and
 * outcome is "draft" | "asking" | "nothing" | "error".
 */
export async function runTurn({ sample, ws, thread, now = () => new Date().toISOString(), signal, onProgress, signals }) {
  const fail = code => ({ base: ws, ws, thread: addAssistantTurn(thread, { text: '', at: now(), error: code }), outcome: 'error', noticed: [] });
  const kind = kindOf(thread);
  if (thread.restores) return { base: ws, ws, thread, outcome: 'nothing', noticed: [] };   // the page's own draft from the trash: nothing to ask
  if (typeof sample !== 'function') return fail('no_sample');

  let input;
  try { input = buildInput({ ws, thread, signals }); } catch (e) { return fail(e instanceof PromptError && e.code === 'too_large' ? 'too_large' : 'failed'); }
  const opts = { modelTier: thread.tier, cache: false, signal, onText: ({ text }) => { if (onProgress) onProgress({ chars: String(text || '').length }); } };
  if (input.mode === 'catalogue') opts.tools = tools(ws);

  const started = Date.now();
  const ask = async messages => {
    const answer = await untilAborted(sample(messages, opts), signal);
    if (signal && signal.aborted) throw { code: 'cancelled', message: 'stopped' };
    return answer || {};
  };
  let reply;
  try {
    const first = await ask(input.messages);
    if (first.truncated === true) return fail('truncated');
    reply = readReply(first.text);
    if (!reply) {
      const quote = String(first.text || '').slice(0, REPAIR_QUOTE);
      if (input.bytes + bytes(quote) + bytes(REPAIR) > INPUT_LIMIT) return fail('bad_reply');
      const again = await ask([...input.messages, { role: 'assistant', content: quote.trim() || '(nothing)' }, { role: 'user', content: REPAIR }]);
      if (again.truncated === true) return fail('truncated');
      reply = readReply(again.text);
      if (!reply) return fail('bad_reply');
    }
  } catch (e) { return fail(codeOf(e, signal)); }

  return { base: ws, ...adoptReply({ ws, thread, reply, now, ms: Date.now() - started, mode: input.mode }) };
}

/**
 * Take a reply into a thread: the one path for a reply the page asked for and for an answer that
 * came back from a conversation (`via: "conversation"`). The reply is read as untrusted: its ops
 * are normalised, counted against the limits and stamped here; who proposed the list is decided by
 * the thread, never by the reply. `prints` are the fingerprints taken when the suggestion was
 * handed off: with them, an op on a unit that has changed since is stale.
 * Returns { ws, thread, outcome, noticed }; outcome "not_a_reply" changes nothing.
 */
export function adoptReply({ ws, thread, reply, now = () => new Date().toISOString(), via, prints, ms, mode }) {
  if (!isReply(reply)) return { ws, thread, outcome: 'not_a_reply', noticed: [] };
  const kind = kindOf(thread);
  // What cannot be a unit edit is set aside and counted, never cut to fit.
  const offered = Array.isArray(reply.ops) ? reply.ops : [];
  const sized = offered.filter(o => !(o && typeof o.new_text === 'string' && o.new_text.length > MAX_OP_TEXT));
  const dropped = { extra: Math.max(0, sized.length - MAX_OPS), long: offered.length - sized.length };

  const stamped = stampChangeSet(ws, normalizeChangeSet({ ...reply, ops: sized.slice(0, MAX_OPS) },
    { id: nextChangeSetId(thread), source: kind === 'suggestion' ? 'human' : 'ai', suggestion: thread.turns[0].text, created: now() }));
  const cs = prints && typeof prints === 'object' ? { ...stamped, ops: stamped.ops.map(op => {
    const seen = { ...op.seen };
    for (const key of ['target', 'into', 'parent']) { const n = resolveId(ws, op[key]); if (n && typeof prints[n.id] === 'string') seen[key] = prints[n.id]; }
    return { ...op, seen };
  }) } : stamped;
  // What it saw in passing, for the candidates list: the caller checks each against the workspace.
  const noticed = kind === 'suggestion' && Array.isArray(reply.noticed) ? reply.noticed.filter(n => n && typeof n === 'object' && !Array.isArray(n)).slice(0, MAX_ASIDES) : [];
  const said = {
    text: clip(reply.say) || clip(cs.understanding), at: now(),
    ask: (Array.isArray(reply.ask) ? reply.ask : []).filter(q => typeof q === 'string' && q.trim()).slice(0, MAX_QUESTIONS).map(clip),
    ...(ms !== undefined ? { ms } : {}), ...(mode ? { mode } : {}), ...(via ? { via } : {}),
    ...(dropped.extra || dropped.long ? { dropped } : {}),
  };
  const previous = draftOf(thread, ws);
  const hasMore = cs.blocked.length || cs.remaining.length || cs.for_memory.length;

  if (cs.ops.length || (!previous && !said.ask.length && hasMore)) {
    // a list to review — or, with no ops, the reasons there are none
    const next = { ...addAssistantTurn(thread, { ...said, csId: cs.id }), decisions: carryDecisions(previous, thread.decisions, cs) };
    return { ws: withDraft(ws, thread, cs), thread: next, outcome: cs.ops.length ? 'draft' : 'nothing', noticed };
  }
  return { ws, thread: addAssistantTurn(thread, said), outcome: said.ask.length ? 'asking' : 'nothing', noticed };
}
