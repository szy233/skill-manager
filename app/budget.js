// A budget's cap, set by the person. Pure.

import { measureBudgets } from '../core/graph.js';

const MAX_CAP = 1000000;

/**
 * Read what was typed as a cap. { ok: true, cap, below } — `below` when the cap is under the current
 * size — or { ok: false, code: "not_a_number" | "too_small" | "too_large" }.
 */
export function checkCap(text, now) {
  const raw = String(text ?? '').trim().replace(/,/g, '');
  if (!/^[0-9]+$/.test(raw)) return { ok: false, code: 'not_a_number' };
  const cap = Number(raw);
  if (cap < 1) return { ok: false, code: 'too_small' };
  if (cap > MAX_CAP) return { ok: false, code: 'too_large' };
  return { ok: true, cap, below: cap < now };
}

/** The workspace with one group's cap changed. Nothing else moves: same files, ids, change sets, history. */
export function withCap(ws, key, cap) {
  if (!ws.config.budgets.some(b => b.key === key)) return ws;
  const config = { ...ws.config, budgets: ws.config.budgets.map(b => (b.key === key ? { ...b, cap } : b)) };
  return { ...ws, config, budgets: measureBudgets(ws.files, config) };
}
