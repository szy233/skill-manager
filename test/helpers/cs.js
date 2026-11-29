// Shorthand for building change sets in tests.
import { normalizeChangeSet } from '../../core/changeset.js';

export const meta = (id = 'cs1') => ({ id, source: 'human', suggestion: 'a suggestion', created: '2026-01-01T00:00:00Z' });
export const rw = (target, new_text) => ({ op: 'rewrite', target, new_text });
export const csOf = (ops, id = 'cs1', extra = {}) => normalizeChangeSet({ ops, ...extra }, meta(id));
