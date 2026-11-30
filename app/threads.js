// A thread: one suggestion, the conversation about it, the current draft change set and the
// person's decision on each op. Pure: every function returns a new value.

/** @typedef {{ role: 'user'|'assistant', text: string, at: string, ask?: string[], csId?: string, ms?: number, mode?: string, error?: string }} Turn */

const KINDS = ['suggestion', 'tidy', 'candidate'];
/** What a thread is about: the person's suggestion, a tidy pass, or one finding. A thread saved before kinds existed is a suggestion. */
export const kindOf = thread => (KINDS.includes(thread.kind) ? thread.kind : 'suggestion');

/**
 * kind "suggestion": the person's own words. "tidy" and "candidate" are Claude proposing on its own
 * initiative — their change sets carry source "ai" and are held to stricter checks. A candidate
 * thread keeps the evidence of its finding.
 */
export function newThread(suggestion, { tier = 'default', kind = 'suggestion', evidence } = {}) {
  return {
    id: 't' + suggestion.id, suggestionId: suggestion.id, tier: tier === 'complex' ? 'complex' : 'default',
    kind: KINDS.includes(kind) ? kind : 'suggestion', ...(evidence ? { evidence } : {}),
    turns: [{ role: 'user', text: suggestion.text, at: suggestion.at }],
    csId: null, decisions: {}, state: 'open',
  };
}

export const addUserTurn = (thread, text, at) => ({ ...thread, turns: [...thread.turns, { role: 'user', text, at }] });

/** Append what Claude answered. A turn that carries a draft makes it the thread's current one. */
export function addAssistantTurn(thread, turn) {
  return { ...thread, turns: [...thread.turns, { role: 'assistant', ...turn }], csId: turn.csId ?? thread.csId };
}

const OP_FIELDS = ['op', 'target', 'into', 'parent', 'from', 'to', 'new_text'];
// The stamps are part of what an op is: the same words about a unit that has changed since are a new op.
const opKey = op => JSON.stringify([...OP_FIELDS.map(k => op[k] ?? null), op.seen ?? null]);

/** Decisions for a revised list: an op that is word for word the op it was, on text that has not changed, keeps its decision. */
export function carryDecisions(prevCs, prevDecisions, nextCs) {
  if (!prevCs) return {};
  const decided = new Map(prevCs.ops.filter(o => prevDecisions[o.id]).map(o => [opKey(o), prevDecisions[o.id]]));
  const out = {};
  for (const op of nextCs.ops) if (decided.has(opKey(op))) out[op.id] = decided.get(opKey(op));
  return out;
}

export function decide(thread, opId, decision) {
  const decisions = { ...thread.decisions };
  if (decision === 'accept' || decision === 'reject') decisions[opId] = decision; else delete decisions[opId];
  return { ...thread, decisions };
}

/** Accept every op code found nothing wrong with; what the person already rejected stays rejected. */
export function acceptAll(thread, verdict) {
  const decisions = { ...thread.decisions };
  for (const op of verdict.ops) if (op.status === 'ok' && decisions[op.id] !== 'reject') decisions[op.id] = 'accept';
  return { ...thread, decisions };
}

/** The workspace without this thread's draft. A workspace is a value: its change sets are swapped, nothing is re-parsed. */
export function withoutDraft(ws, thread) {
  if (!thread.csId) return ws;
  const kept = ws.changeSets.filter(c => !(c.id === thread.csId && c.status === 'draft'));
  return kept.length === ws.changeSets.length ? ws : { ...ws, changeSets: kept };
}

/** The workspace with `cs` as this thread's draft, in place of its previous one. */
export function withDraft(ws, thread, cs) {
  return { ...ws, changeSets: [...withoutDraft(ws, thread).changeSets, cs] };
}

export const draftOf = (thread, ws) => (thread.csId ? ws.changeSets.find(c => c.id === thread.csId && c.status === 'draft') || null : null);

/**
 * "new" | "asking" | "draft" | "landed" | "exported" | "dropped".
 * "exported" is a label, not an end: the list stays open, can be exported again, and a revised list is a draft again.
 */
export function threadStatus(thread, ws) {
  if (thread.state !== 'open') return thread.state;
  const draft = draftOf(thread, ws);
  if (draft) return thread.exported === draft.id ? 'exported' : 'draft';
  const last = [...thread.turns].reverse().find(t => t.role === 'assistant' && !t.error);
  return last && last.ask && last.ask.length ? 'asking' : 'new';
}

/** The id for this thread's next change set: cs-<thread>-<n>. */
export function nextChangeSetId(thread) {
  const n = thread.turns.filter(t => t.csId).length + 1;
  return `cs-${thread.id}-${n}`.toLowerCase().replace(/[^a-z0-9_-]/g, '-');
}

/**
 * The session without one past suggestion: its record, its conversation and its unlanded draft go;
 * what it landed stays in the history (and can still be undone there). Pure; an unknown id changes nothing.
 */
export function forgetSuggestion(session, suggestionId) {
  if (!session.suggestions.some(s => s.id === suggestionId)) return session;
  const gone = session.threads.filter(t => t.suggestionId === suggestionId);
  const ws = gone.reduce((w, t) => withoutDraft(w, t), session.ws);
  return {
    ...session,
    ws,
    suggestions: session.suggestions.filter(s => s.id !== suggestionId),
    threads: session.threads.filter(t => t.suggestionId !== suggestionId),
    threadId: gone.some(t => t.id === session.threadId) ? null : session.threadId,
  };
}
