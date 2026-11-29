// The change set: the one format in which a proposed edit travels between the page, a conversation
// and a repository. A model writes it; code checks it (validate.js) and applies it (apply.js).

export class ReplyError extends Error {
  constructor(message) { super(message); this.name = 'ReplyError'; }
}

export const FORMAT = 'skill-bubble/changeset@1';
export const OPS = ['rewrite', 'merge', 'add', 'retire', 'move', 'rename_term', 'add_file'];
const STATUSES = ['draft', 'landed', 'exported', 'discarded'];
const OP_STRINGS = ['target', 'into', 'parent', 'from', 'to', 'new_text', 'why_new', 'path'];
const WAYS = ['reference', 'adapt', 'new'];

/** The JSON object that starts at text[start], or undefined when none parses from there. */
const CUT = Symbol('cut off');
const MAX_STARTS = 50;           // how many "{" a reply may open before its object; prose rarely has three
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
  let tried = 0;
  for (let start = text.indexOf('{'); start >= 0; start = text.indexOf('{', start + 1)) {
    // Each try reads to the matching brace: without a limit, a text of braces costs its length squared.
    if (++tried > MAX_STARTS) break;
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
const MAX_NAME = 300, MAX_NEW_TEXT = 200000, MAX_UNDERSTANDING = 4000, MAX_LIST = 200;
const clip = v => (typeof v === 'string' ? v.slice(0, MAX_FIELD) : '');
/** Table rows as objects of strings: anything that is not an object is dropped, anything that is not a string is ''. */
const rows = (list, keys) => list.filter(isObject).slice(0, MAX_ROWS).map(r => Object.fromEntries(keys.map(k => [k, clip(r[k])])));

function buildOp(o, trusted) {
  const op = { id: trusted && typeof o.id === 'string' && o.id ? o.id : null, op: typeof o.op === 'string' ? o.op : '' };
  // What a model (or a file) wrote is cut to what a list can reasonably hold; what this tool stored is kept as it is.
  const cut = (v, k) => (trusted ? v : v.slice(0, k === 'new_text' ? MAX_NEW_TEXT : k === 'why_new' ? MAX_FIELD : MAX_NAME));
  for (const k of OP_STRINGS) if (typeof o[k] === 'string') op[k] = cut(o[k], k);
  op.why = typeof o.why === 'string' ? (trusted ? o.why : clip(o.why)) : '';
  // Where each point of a merged unit went, and what was deliberately not carried over.
  if (Array.isArray(o.coverage)) op.coverage = rows(o.coverage, ['from', 'said', 'now']);
  if (Array.isArray(o.dropped)) op.dropped = rows(o.dropped, ['from', 'said', 'why']);
  if (typeof o.loosens === 'boolean') op.loosens = o.loosens;
  // A new file: where each part of it comes from — a reference to a unit, a change to one, or new text.
  if (Array.isArray(o.routes)) {
    op.routes = o.routes.filter(r => isObject(r) && typeof r.what === 'string' && WAYS.includes(r.way)).slice(0, MAX_ROWS)
      .map(r => ({ what: clip(r.what), way: r.way, ...(typeof r.unit === 'string' ? { unit: r.unit.slice(0, MAX_NAME) } : {}), ...(typeof r.op === 'string' ? { op: r.op.slice(0, MAX_NAME) } : {}) }));
  }
  // What the person kept or dropped of a new file: theirs, never a model's.
  if (trusted) for (const k of ['keep', 'dropped_units']) if (Array.isArray(o[k])) op[k] = strings(o[k]).slice(0, MAX_ROWS);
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
    understanding: typeof r.understanding === 'string' ? (trusted ? r.understanding : r.understanding.slice(0, MAX_UNDERSTANDING)) : '',
    ops,
    check: trusted ? strings(r.check) : strings(r.check).slice(0, MAX_LIST).map(x => x.slice(0, MAX_NAME)),
    blocked: trusted ? pairs(r.blocked, 'target') : pairs(r.blocked, 'target').slice(0, MAX_LIST).map(x => ({ target: x.target.slice(0, MAX_NAME), why: clip(x.why) })),
    remaining: trusted ? strings(r.remaining) : strings(r.remaining).slice(0, MAX_LIST).map(clip),
    for_memory: trusted ? pairs(r.for_memory, 'text') : pairs(r.for_memory, 'text').slice(0, MAX_LIST).map(x => ({ text: clip(x.text), why: clip(x.why) })),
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
