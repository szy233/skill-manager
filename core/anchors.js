// Stable IDs, kept in a registry beside the skill text instead of inside it.
//
// The parser gives every node a path ID (pid) that changes when a heading is renamed or a rule moves.
// The registry maps each pid to a stable ID (sid) that follows its node through edits. A port of
// tools/anchors.py from the private repo, so an existing anchors.json keeps working. Binding order,
// for every sid already in the registry:
//   0. a pin from an edit the kernel itself made          → bound
//   1. same text fingerprint, same skill and kind         → bound (untouched or moved)
//   2. same location (pid)                                → bound, text edited
//   3. best text similarity ≥ 0.6, same skill and kind    → bound, rewritten
//   4. nothing                                            → orphan (kept, never reused)
// Nodes left unbound get new sids.

import { sha1Hex } from './sha1.js';
import { ratio } from './similarity.js';
import { walk } from './graph.js';

const FUZZY = 0.6;
const FUZZY_CANDIDATES = 5;
const STORED_TEXT = 1500;
const ANCHORED = new Set(['skill', 'file', 'script', 'section', 'rule']);

export const isAnchored = n => ANCHORED.has(n.kind);
export const emptyRegistry = () => ({ version: 1, nodes: {} });

const norm = s => (s || '').replace(/[`*_>#|]/g, ' ').replace(/\s+/g, ' ').trim().toLowerCase();

/** Heading or label plus the node's own words (not its sub-sections). */
export function ownText(n) {
  const parts = [n.name || ''];
  const blocks = () => n.children.filter(c => c.kind === 'block' && c.bkind !== 'frontmatter').map(c => c.text || '');
  if (n.kind === 'skill') parts.push(n.description || '', ...blocks());
  else if (n.text) parts.push(n.text);
  else parts.push(...blocks());
  return norm(parts.join('\n'));
}

export const fingerprint = n => sha1Hex(ownText(n)).slice(0, 16);

const skillOf = pid => pid.split(':')[0].split('/')[0].split('#')[0];

/** A readable sid from a pid: every slug after the first segment is cut to three words. */
export function newSid(pid, taken) {
  const cut = seg => {
    const at = seg.indexOf('#');
    const head = at < 0 ? seg : seg.slice(0, at);
    return head.split('-').slice(0, 3).join('-') + (at < 0 ? '' : seg.slice(at));
  };
  const [first, ...rest] = pid.replace(':', '.').split('/');
  const base = [first, ...rest.map(cut)].join('/');
  let sid = base;
  for (let k = 2; taken.has(sid); k++) sid = `${base}~${k}`;
  return sid;
}

// Words for the cheap first comparison: each CJK character is one, as in countWords.
const wordSet = txt => new Set(txt.match(/[\u4e00-\u9fff]|[^\s\u4e00-\u9fff]+/gu) || []);
function overlap(a, b) {
  let shared = 0;
  for (const w of a) if (b.has(w)) shared++;
  const union = a.size + b.size - shared;
  return union ? shared / union : 0;
}

/**
 * Bind every anchored node of `tree` to a sid, updating `registry` in place.
 * `pins` is [{ sid, path, line }]: the kernel's own record of where an edited unit now starts.
 * Returns { pidToSid, report }.
 */
export function bind(tree, registry, { today, pins = [] } = {}) {
  const reg = registry.nodes;
  const info = new Map();
  walk(tree, n => {
    if (n.kind !== 'root' && isAnchored(n)) info.set(n.id, { n, fp: fingerprint(n), txt: ownText(n), skill: skillOf(n.id) });
  });
  const pidToSid = new Map();
  const usedSids = new Set();
  const report = { untouched: [], moved: [], edited: [], rewritten: [], new: [], orphaned: [], revived: [] };
  const take = (pid, sid, how) => { pidToSid.set(pid, sid); usedSids.add(sid); report[how].push(sid); };
  const live = Object.entries(reg).filter(([, e]) => e.status !== 'retired');

  // 0. pins
  for (const pin of pins) {
    const e = reg[pin.sid];
    if (!e || e.status === 'retired' || usedSids.has(pin.sid)) continue;
    let best = null;
    for (const [pid, x] of info) {
      if (pidToSid.has(pid) || x.n.file !== pin.path || x.n.kind !== e.kind) continue;
      if (x.n.lines[0] <= pin.line && pin.line <= x.n.lines[1] && (!best || x.n.lines[0] >= info.get(best).n.lines[0])) best = pid;
    }
    if (best) take(best, pin.sid, info.get(best).fp === e.fp && best === e.key ? 'untouched' : 'edited');
  }
  // 1. exact fingerprint
  const byFp = new Map();
  for (const [pid, x] of info) {
    const k = `${x.skill}\u0000${x.n.kind}\u0000${x.fp}`;
    if (byFp.has(k)) byFp.get(k).push(pid); else byFp.set(k, [pid]);
  }
  // Entries still at their own location go first, so that of two identical units the one that
  // stayed keeps its ID and the other is free to be found missing.
  const sameText = e => (byFp.get(`${e.skill}\u0000${e.kind}\u0000${e.fp}`) || []).filter(p => !pidToSid.has(p));
  for (const [sid, e] of live) {
    if (!usedSids.has(sid) && e.status !== 'orphan' && sameText(e).includes(e.key)) take(e.key, sid, 'untouched');
  }
  for (const [sid, e] of live) {
    if (usedSids.has(sid)) continue;
    const cands = sameText(e);
    if (cands.length) take(cands[0], sid, cands[0] === e.key ? 'untouched' : 'moved');
  }
  // 2. same location. An orphan has no location any more: whatever now sits there is another node.
  for (const [sid, e] of live) {
    if (usedSids.has(sid) || e.status === 'orphan') continue;
    const x = info.get(e.key);
    if (x && !pidToSid.has(e.key) && x.n.kind === e.kind) take(e.key, sid, 'edited');
  }
  // 3. similarity, best pairs first. Only the few candidates that share the most words are compared in full.
  const unbound = [...info].filter(([pid]) => !pidToSid.has(pid)).map(([pid, x]) => ({ pid, x, words: wordSet(x.txt) }));
  const pairs = [];
  for (const [sid, e] of live) {
    if (usedSids.has(sid) || !e.txt) continue;
    const words = wordSet(e.txt);
    const close = [];
    for (const u of unbound) {
      if (u.x.skill !== e.skill || u.x.n.kind !== e.kind) continue;
      const o = overlap(words, u.words);
      if (o >= 0.2) close.push([o, u]);
    }
    close.sort((a, b) => b[0] - a[0]);
    for (const [, u] of close.slice(0, FUZZY_CANDIDATES)) {
      const r = ratio(e.txt, u.x.txt);
      if (r >= FUZZY) pairs.push([r, sid, u.pid]);
    }
  }
  pairs.sort((a, b) => b[0] - a[0] || (a[1] < b[1] ? 1 : a[1] > b[1] ? -1 : 0) || (a[2] < b[2] ? 1 : a[2] > b[2] ? -1 : 0));
  for (const [, sid, pid] of pairs) {
    if (usedSids.has(sid) || pidToSid.has(pid)) continue;
    take(pid, sid, 'rewritten');
  }
  // 4. orphans
  for (const [sid, e] of live) {
    if (usedSids.has(sid)) continue;
    if (e.status !== 'orphan') report.orphaned.push(sid);
    e.status = 'orphan';
    if (!e.orphaned) e.orphaned = today;
  }
  // new nodes
  const taken = new Set(Object.keys(reg));
  for (const pid of info.keys()) {
    if (pidToSid.has(pid)) continue;
    const sid = newSid(pid, taken);
    taken.add(sid);
    reg[sid] = { created: today };
    pidToSid.set(pid, sid);
    report.new.push(sid);
  }
  // refresh entries
  for (const [pid, sid] of pidToSid) {
    const x = info.get(pid), e = reg[sid];
    if (e.status === 'orphan') report.revived.push(sid);
    Object.assign(e, { key: pid, skill: x.skill, kind: x.n.kind, name: x.n.name, file: x.n.file, lines: [...x.n.lines],
                       fp: x.fp, txt: x.txt.slice(0, STORED_TEXT), status: 'live', seen: today });
    delete e.orphaned;
  }
  return { pidToSid, report };
}

/**
 * Rewrite every node ID, and every reference, to stable IDs. A block has no registry entry: its ID is
 * its nearest anchored ancestor's sid plus its own suffix. Returns the index of nodes by their new ID.
 */
export function remap(tree, pidToSid, reserved = []) {
  const newId = new Map();
  const used = new Set([...pidToSid.values(), ...reserved]);     // a block never takes an ID the registry holds, live or not
  (function visit(n, anchorPid, anchorSid) {
    const pid = n.id;
    let sid;
    if (pidToSid.has(pid)) {
      sid = pidToSid.get(pid);
      anchorPid = pid; anchorSid = sid;
    } else if (n.kind === 'root') {
      sid = pid;
    } else {
      const suffix = anchorPid && pid.startsWith(anchorPid) ? pid.slice(anchorPid.length) : '>' + pid.split('/').pop();
      const base = (anchorSid || '') + suffix.replace(/^:/, '.');
      sid = base;
      for (let k = 1; used.has(sid); k++) sid = `${base}~b${k > 1 ? k : ''}`;
      used.add(sid);
    }
    newId.set(pid, sid);
    for (const c of n.children) visit(c, anchorPid, anchorSid);
  })(tree, null, null);

  const byId = new Map();
  walk(tree, n => {
    n.id = newId.get(n.id);
    if (n.refs) for (const r of n.refs) if (r.to !== null) r.to = newId.get(r.to) || r.to;
    if (n.refsIn) n.refsIn = n.refsIn.map(t => newId.get(t) || t);
    byId.set(n.id, n);
  });
  return byId;
}
