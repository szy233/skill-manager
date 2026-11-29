// The change set: the one format in which a proposed edit travels between the page, a conversation
// and a repository. A model writes it; code checks it (validate.js) and applies it (apply.js).

export class ReplyError extends Error {
  constructor(message) { super(message); this.name = 'ReplyError'; }
}

export const FORMAT = 'skill-bubble/changeset@1';
export const OPS = ['rewrite', 'merge', 'add', 'retire', 'move', 'rename_term'];
const STATUSES = ['draft', 'landed', 'exported', 'discarded'];
const OP_STRINGS = ['target', 'into', 'parent', 'from', 'to', 'new_text', 'why_new'];

/** The JSON object that starts at text[start], or undefined when none parses from there. */
const CUT = Symbol('cut off');
/** The object that starts at `start`: parsed, undefined when that span is not JSON, CUT when it never closes. */
function objectAt(text, start) {
  let depth = 0, inString = false, escaped = false;
  for (let i = start; i < text.length; i++) {
    const c = text[i];
    if (inString) {
      if (escaped) escaped = false;
      else if (c === '\\') escaped = true;
      else if (c === '"') inString = false;
    } else if (c === '"') inString = true;
    else if (c === '{') depth++;
    else if (c === '}' && --depth === 0) {
      try { return JSON.parse(text.slice(start, i + 1)); } catch { return undefined; }
    }
  }
  return CUT;
}

/** The first JSON object in a model's reply. Code fences, prose and stray braces around it are ignored. */
export function parseModelReply(text) {
  if (typeof text !== 'string') throw new ReplyError('the reply is not text');
  for (let start = text.indexOf('{'); start >= 0; start = text.indexOf('{', start + 1)) {
    const found = objectAt(text, start);
    // An object that never closes was cut off: what lies inside it is a fragment, not the reply.
    if (found === CUT) throw new ReplyError('the reply is cut off: its JSON object never closes');
    if (found !== undefined && found !== null && typeof found === 'object') return found;
  }
  throw new ReplyError('the reply holds no JSON object that parses');
}

const isObject = v => v !== null && typeof v === 'object' && !Array.isArray(v);
const arr = v => (Array.isArray(v) ? v : []);
const strings = v => arr(v).filter(x => typeof x === 'string');
const pairs = (v, key) => arr(v).filter(x => isObject(x) && typeof x[key] === 'string')
  .map(x => ({ [key]: x[key], why: typeof x.why === 'string' ? x.why : '' }));

const MAX_ROWS = 200, MAX_FIELD = 2000, MAX_EVIDENCE_UNITS = 50;
const clip = v => (typeof v === 'string' ? v.slice(0, MAX_FIELD) : '');
/** Table rows as objects of strings: anything that is not an object is dropped, anything that is not a string is ''. */
const rows = (list, keys) => list.filter(isObject).slice(0, MAX_ROWS).map(r => Object.fromEntries(keys.map(k => [k, clip(r[k])])));

function buildOp(o, trusted) {
  const op = { id: trusted && typeof o.id === 'string' && o.id ? o.id : null, op: typeof o.op === 'string' ? o.op : '' };
  for (const k of OP_STRINGS) if (typeof o[k] === 'string') op[k] = o[k];
  op.why = typeof o.why === 'string' ? o.why : '';
  // Where each point of a merged unit went, and what was deliberately not carried over.
  if (Array.isArray(o.coverage)) op.coverage = rows(o.coverage, ['from', 'said', 'now']);
  if (Array.isArray(o.dropped)) op.dropped = rows(o.dropped, ['from', 'said', 'why']);
  if (typeof o.loosens === 'boolean') op.loosens = o.loosens;
  if (isObject(o.evidence)) {
    op.evidence = { type: clip(o.evidence.type), units: strings(o.evidence.units).slice(0, MAX_EVIDENCE_UNITS).map(clip) };
    if (typeof o.evidence.note === 'string') op.evidence.note = clip(o.evidence.note);
  }
  if (trusted && isObject(o.seen)) {
    op.seen = {};
    for (const k of ['target', 'into', 'parent']) if (typeof o.seen[k] === 'string') op.seen[k] = o.seen[k];
  }
  return op;
}

function build(raw, { id, source, suggestion, created }, trusted) {
  const r = isObject(raw) ? raw : {};
  const ops = arr(r.ops).filter(isObject).map(o => buildOp(o, trusted));
  // Ids decide which ops a person accepted, so they are unique or they are replaced.
  const ids = ops.map(o => o.id);
  if (ids.some(x => !x) || new Set(ids).size !== ids.length) ops.forEach((o, i) => { o.id = `op${i + 1}`; });
  return {
    format: FORMAT,
    id: id ?? (typeof r.id === 'string' ? r.id : ''),
    created: created ?? (typeof r.created === 'string' ? r.created : ''),
    source: (source ?? r.source) === 'ai' ? 'ai' : 'human',
    suggestion: suggestion ?? (typeof r.suggestion === 'string' ? r.suggestion : ''),
    understanding: typeof r.understanding === 'string' ? r.understanding : '',
    ops,
    check: strings(r.check),
    blocked: pairs(r.blocked, 'target'),
    remaining: strings(r.remaining),
    for_memory: pairs(r.for_memory, 'text'),
    confidence: ['high', 'medium', 'low'].includes(r.confidence) ? r.confidence : null,
    handoff: r.handoff === true,
    status: trusted && STATUSES.includes(r.status) ? r.status : 'draft',
  };
}

/**
 * Turn what a model wrote into a well-formed change set. Never throws: wrong types become empty and
 * unknown fields are dropped. Nothing the model says about ids or status is kept — ops are numbered
 * "op1", "op2", … in order and the set is a draft. Whether the ops make sense is validate's job.
 */
export function normalizeChangeSet(raw, meta = {}) {
  return build(raw, meta, false);
}

/**
 * Read back a change set this tool stored earlier (in a bundle, in a database). Its op ids, its
 * status and its stamps are kept; anything malformed is repaired as normalizeChangeSet would.
 */
export function reviveChangeSet(raw) {
  return build(raw, {}, isObject(raw) && raw.format === FORMAT);
}
