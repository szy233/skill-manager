// Shorthand for building change sets in tests.
import { normalizeChangeSet } from '../../core/changeset.js';

export const meta = (id = 'cs1') => ({ id, source: 'human', suggestion: 'a suggestion', created: '2026-01-01T00:00:00Z' });
export const rw = (target, new_text) => ({ op: 'rewrite', target, new_text });
export const csOf = (ops, id = 'cs1', extra = {}) => normalizeChangeSet({ ops, ...extra }, meta(id));

// P4: an add says why nothing existing can take the point; a merge says where each point went.
export const add = (parent, new_text, why_new = 'no existing unit covers this') => ({ op: 'add', parent, new_text, why_new });
export const row = (from, said, now) => ({ from, said, now });
export const merge = (target, into, new_text, coverage, dropped) => ({ op: 'merge', target, into, new_text, coverage, ...(dropped ? { dropped } : {}) });
export const ev = (type, ...units) => ({ type, units });
/** A change set Claude proposed on its own initiative. */
export const aiOf = (ops, id = 'ai1', extra = {}) => normalizeChangeSet({ ops, ...extra }, { ...meta(id), source: 'ai' });
