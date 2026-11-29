// Candidates: things about a skill's shape that code or Claude noticed and the person did not ask
// about. A candidate is evidence and a sentence — it costs nothing until the person opens it.
// Pure: every function returns new values.

import { sha1Hex } from '../core/sha1.js';
import { resolveId } from '../core/workspace.js';
import { checkEvidence } from '../core/validate.js';
import { T } from './text.js';

const EXPIRY_DAYS = 30, MAX_SHOWN = 3, MAX_ASIDES = 2, MAX_NOTE = 300;
const daysBetween = (a, b) => Math.round((Date.parse(b.slice(0, 10)) - Date.parse(a.slice(0, 10))) / 86400000);

const STATES = ['open', 'dismissed', 'taken', 'expired'];
const isText = v => typeof v === 'string' && v.length > 0;
const wellFormed = c => Boolean(c) && typeof c === 'object' && isText(c.id) && isText(c.fingerprint) && isText(c.created) && !Number.isNaN(Date.parse(c.created.slice(0, 10))) &&
  typeof c.note === 'string' && STATES.includes(c.state) && Boolean(c.evidence) && typeof c.evidence === 'object' && isText(c.evidence.type) &&
  Array.isArray(c.evidence.units) && c.evidence.units.length > 0 && c.evidence.units.every(isText);
/** Candidates as they come back from storage: anything of the wrong shape is left out, nothing is trusted. */
export const sane = list => (Array.isArray(list) ? list.filter(wellFormed) : []);

/** What a finding rests on, as one string: its type, its units, and what those units say now. Null if a unit is gone. */
export function fingerprintOf(ws, evidence) {
  const nodes = evidence.units.map(id => resolveId(ws, id));
  if (!nodes.length || nodes.some(n => !n)) return null;
  const ids = nodes.map(n => n.id).sort();
  const text = ids.map(id => ws.byId.get(id).text ?? '').join('\u0000');
  return `${evidence.type}|${ids.join(',')}|${sha1Hex(text).slice(0, 12)}`;
}

function candidate(ws, origin, evidence, note, today) {
  const fingerprint = fingerprintOf(ws, evidence);
  return fingerprint ? { id: 'c' + sha1Hex(fingerprint).slice(0, 10), origin, evidence, note, fingerprint, created: today, state: 'open' } : null;
}

/** One candidate per similar group, broken reference and long unit that code found. */
export function fromSignals(ws, signals, today) {
  const out = [];
  for (const g of signals.similar) out.push(candidate(ws, 'checkup', { type: 'similar', units: g.units, ratio: g.ratio, crossSkill: g.crossSkill }, T.candidates.similar(g.units.length, Math.round(g.ratio * 100), g.crossSkill), today));
  for (const b of signals.brokenRefs) out.push(candidate(ws, 'checkup', { type: 'broken_ref', units: [b.unit], raw: b.raw }, T.candidates.brokenRef(b.raw), today));
  for (const l of signals.long) out.push(candidate(ws, 'checkup', { type: 'long', units: [l.id], words: l.words }, T.candidates.long(l.words), today));
  return out.filter(Boolean);
}

/** What Claude noticed in passing while analysing a suggestion: at most two, each resting on real units. */
export function fromNoticed(ws, noticed, today) {
  const out = [];
  for (const n of Array.isArray(noticed) ? noticed : []) {
    if (out.length === MAX_ASIDES) break;
    if (!n || typeof n !== 'object' || checkEvidence(ws, n) !== null) continue;
    const note = typeof n.note === 'string' && n.note.trim() ? n.note.trim().slice(0, MAX_NOTE) : T.candidates.aside;
    const c = candidate(ws, 'aside', { type: n.type, units: n.units.slice(0, 50) }, note, today);
    if (c) out.push(c);
  }
  return out;
}

/**
 * The list to keep: what is still true of the workspace, plus what is new.
 * A candidate lives as long as its units say what they said when it was found; so a finding the
 * person turned down stays turned down, and returns only as a new finding once the text changes.
 * An open candidate nobody acted on for 30 days becomes "expired": it is kept, unseen, so that the
 * same finding does not return the next time code looks; it too ends when the text changes.
 */
export function reconcile(existing, incoming, { ws, today }) {
  const kept = sane(existing).filter(c => fingerprintOf(ws, c.evidence) === c.fingerprint)
    .map(c => (c.state === 'open' && daysBetween(c.created, today) > EXPIRY_DAYS ? { ...c, state: 'expired' } : c));
  const have = new Set(kept.map(c => c.fingerprint));
  const added = [];
  for (const c of incoming) if (!have.has(c.fingerprint)) { have.add(c.fingerprint); added.push(c); }
  return [...kept, ...added];
}

const rank = c => (c.evidence.type === 'similar' ? (c.evidence.crossSkill ? 0 : 1) : c.evidence.type === 'broken_ref' ? 2 : c.origin === 'aside' ? 3 : 4);
/** The few to put in front of the person: open ones only, the most telling first. */
export function shown(candidates) {
  return sane(candidates).filter(c => c.state === 'open')
    .sort((a, b) => rank(a) - rank(b) || (b.evidence.ratio || 0) - (a.evidence.ratio || 0))
    .slice(0, MAX_SHOWN);
}

/** Who proposed how much, and how much of it is in the skill now. */
export function tally(ws) {
  const out = { human: { proposed: 0, landed: 0 }, ai: { proposed: 0, landed: 0 } };
  const side = source => (source === 'ai' ? out.ai : out.human);
  for (const cs of ws.changeSets) side(cs.source).proposed += cs.ops.length;
  for (const entry of ws.history) if (!entry.undone) side(entry.source).landed += entry.applied.length;
  return out;
}
