// One turn of the conversation: send, read the reply, and hand it to the kernel.
// Whatever `sample` or the model does, runTurn resolves — a failure is a turn that says so.

import { parseModelReply, normalizeChangeSet } from '../core/changeset.js';
import { stampChangeSet } from '../core/validate.js';
import { buildInput, tools, INPUT_LIMIT, PromptError } from './prompt.js';
import { addAssistantTurn, carryDecisions, draftOf, withDraft, nextChangeSetId } from './threads.js';

export const ERROR_CODES = ['no_sample', 'not_granted', 'rate_limited', 'too_large', 'bad_reply', 'refused', 'cancelled', 'session_expired', 'failed'];
export const MAX_OPS = 60;
const MAX_OP_TEXT = 60000;     // characters; an op whose new text is longer is not a unit edit
const MAX_SAID = 2000, MAX_QUESTIONS = 5, REPAIR_QUOTE = 4000;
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
 * Run the thread's next turn. The thread's last turn is the person's.
 * Resolves { base, ws, thread, outcome }: `base` is the workspace given (the caller applies the
 * result only if that is still the one on screen), `ws` holds the new draft if there is one, and
 * outcome is "draft" | "asking" | "nothing" | "error".
 */
export async function runTurn({ sample, ws, thread, now = () => new Date().toISOString(), signal, onProgress }) {
  const fail = code => ({ base: ws, ws, thread: addAssistantTurn(thread, { text: '', at: now(), error: code }), outcome: 'error' });
  if (typeof sample !== 'function') return fail('no_sample');

  let input;
  try { input = buildInput({ ws, thread }); } catch (e) { return fail(e instanceof PromptError ? 'too_large' : 'failed'); }
  const opts = { modelTier: thread.tier, cache: false, signal, onText: ({ text }) => { if (onProgress) onProgress({ chars: String(text || '').length }); } };
  if (input.mode === 'catalogue') opts.tools = tools(ws);

  const started = Date.now();
  let reply;
  try {
    const { text } = await sample(input.messages, opts);
    try { reply = parseModelReply(text); }
    catch {
      const quote = String(text || '').slice(0, REPAIR_QUOTE);
      if (input.bytes + bytes(quote) + bytes(REPAIR) > INPUT_LIMIT) return fail('bad_reply');
      const again = await sample([...input.messages, { role: 'assistant', content: quote || '(nothing)' }, { role: 'user', content: REPAIR }], opts);
      try { reply = parseModelReply(again.text); } catch { return fail('bad_reply'); }
    }
  } catch (e) { return fail(codeOf(e, signal)); }
  if (reply === null || typeof reply !== 'object' || Array.isArray(reply)) reply = {};

  // What cannot be a unit edit is set aside and counted, never cut to fit.
  const offered = Array.isArray(reply.ops) ? reply.ops : [];
  const sized = offered.filter(o => !(o && typeof o.new_text === 'string' && o.new_text.length > MAX_OP_TEXT));
  const dropped = { extra: Math.max(0, sized.length - MAX_OPS), long: offered.length - sized.length };

  const cs = stampChangeSet(ws, normalizeChangeSet({ ...reply, ops: sized.slice(0, MAX_OPS) },
    { id: nextChangeSetId(thread), source: 'human', suggestion: thread.turns[0].text, created: now() }));
  const said = {
    text: clip(reply.say) || clip(cs.understanding), at: now(),
    ask: (Array.isArray(reply.ask) ? reply.ask : []).filter(q => typeof q === 'string' && q.trim()).slice(0, MAX_QUESTIONS).map(clip),
    ms: Date.now() - started, mode: input.mode,
    ...(dropped.extra || dropped.long ? { dropped } : {}),
  };
  const previous = draftOf(thread, ws);
  const hasMore = cs.blocked.length || cs.remaining.length || cs.for_memory.length;

  if (cs.ops.length || (!previous && !said.ask.length && hasMore)) {
    // a list to review — or, with no ops, the reasons there are none
    const next = { ...addAssistantTurn(thread, { ...said, csId: cs.id }), decisions: carryDecisions(previous, thread.decisions, cs) };
    return { base: ws, ws: withDraft(ws, thread, cs), thread: next, outcome: cs.ops.length ? 'draft' : 'nothing' };
  }
  return { base: ws, ws, thread: addAssistantTurn(thread, said), outcome: said.ask.length ? 'asking' : 'nothing' };
}
