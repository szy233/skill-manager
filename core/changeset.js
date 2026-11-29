// The change set: the one format in which a proposed edit travels between the page, a conversation
// and a repository. A model writes it; code checks it (validate.js) and applies it (apply.js).

export class ReplyError extends Error {
  constructor(message) { super(message); this.name = 'ReplyError'; }
}

export const FORMAT = 'skill-bubble/changeset@1';
export const OPS = ['rewrite', 'merge', 'add', 'retire', 'move', 'rename_term'];
const STATUSES = ['draft', 'landed', 'exported', 'discarded'];
const OP_STRINGS = ['target', 'into', 'parent', 'from', 'to', 'new_text', 'why_new'];

/** The first balanced {...} in a model's reply, parsed. Code fences and prose around it are ignored. */
export function parseModelReply(text) {
  if (typeof text !== 'string') throw new ReplyError('the reply is not text');
  const start = text.indexOf('{');
  if (start < 0) throw new ReplyError('the reply holds no JSON object');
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
      try { return JSON.parse(text.slice(start, i + 1)); }
      catch (e) { throw new ReplyError('the JSON object in the reply does not parse: ' + e.message); }
    }
  }
  throw new ReplyError('the JSON object in the reply is not closed');
}

const isObject = v => v !== null && typeof v === 'object' && !Array.isArray(v);
const arr = v => (Array.isArray(v) ? v : []);
const strings = v => arr(v).filter(x => typeof x === 'string');
const pairs = (v, key) => arr(v).filter(x => isObject(x) && typeof x[key] === 'string')
  .map(x => ({ [key]: x[key], why: typeof x.why === 'string' ? x.why : '' }));

function normalizeOp(o) {
  const op = { id: typeof o.id === 'string' ? o.id : null, op: typeof o.op === 'string' ? o.op : '' };
  for (const k of OP_STRINGS) if (typeof o[k] === 'string') op[k] = o[k];
  op.why = typeof o.why === 'string' ? o.why : '';
  if (Array.isArray(o.coverage)) op.coverage = o.coverage;
  if (Array.isArray(o.dropped)) op.dropped = o.dropped;
  if (typeof o.loosens === 'boolean') op.loosens = o.loosens;
  if (isObject(o.evidence)) op.evidence = o.evidence;
  return op;
}

/**
 * Turn whatever a model (or an earlier version of this tool) produced into a well-formed change set.
 * Never throws: wrong types become empty, unknown fields are dropped. Whether the ops make sense is
 * validate's job. Each op gets an id ("op1", "op2", …) unless it already has one.
 */
export function normalizeChangeSet(raw, { id, source, suggestion, created } = {}) {
  const r = isObject(raw) ? raw : {};
  const ops = arr(r.ops).filter(isObject).map(normalizeOp);
  const used = new Set(ops.map(o => o.id).filter(Boolean));
  let n = 0;
  for (const o of ops) {
    if (o.id) continue;
    do { n++; } while (used.has(`op${n}`));
    o.id = `op${n}`;
    used.add(o.id);
  }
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
    status: STATUSES.includes(r.status) ? r.status : 'draft',
  };
}
