// Cross-references: which unit points at which file, section, rule or skill, and what the pointer is for.
// Resolution is a port of resolve_refs in the private repo's tools/parse_skills.py; the typing is new.

import { walk } from './graph.js';

const EXTENSIONS = 'md|py|sh|json|js|ts|yaml|yml|txt|csv';
// A match may only start where a name could start (not in the middle of a run of letters), and each
// part of a path has a length limit, so a long run such as an inline base64 image is scanned in linear time.
const FILE_REF = new RegExp(
  '(?<![A-Za-z0-9_-])((?:[A-Za-z0-9_.-]{1,120}/){0,16})([A-Za-z0-9_-]{1,160}\\.(?:' + EXTENSIONS + '))`?\\)?(?:\\s*(?:§\\s*([0-9]+[a-z]?)))?', 'g');
const ARTIFACT_NAME = /^[A-Z][A-Z0-9_]+\.md$/;
const READ_CUE = /\b(read|see|load|open|follow|consult|refer to)\b|读|见|按|参考/i;

const basename = path => path.split('/').pop();
const escapeRegex = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** The start and end offsets of the clause that holds `index`: clauses end at a newline or after . ; 。 ； */
function clauseAt(text, index) {
  let start = 0;
  const re = /\n|[.;](?=\s|$)|[。；]/g;
  let m;
  while ((m = re.exec(text))) {
    const end = m.index + m[0].length;
    if (end <= index) start = end;
    else return [start, end];
  }
  return [start, text.length];
}

function sectionIn(fileNode, num) {
  const pat = new RegExp('^§?' + escapeRegex(num) + '[.\\s]');
  let found = null;
  walk(fileNode, n => { if (!found && n.kind === 'section' && n.file === fileNode.file && pat.test(n.name)) found = n; });
  if (found) return found;
  const base = /^\d+/.exec(num);
  return base && base[0] !== num ? sectionIn(fileNode, base[0]) : null;
}

function nthItem(section, k) {
  const items = section.children.filter(c => c.bkind === 'item' || c.kind === 'rule');
  return k > 0 && k <= items.length ? items[k - 1] : section;
}

/**
 * Attach `refs` to every node whose text points somewhere, and `refsIn` to every target.
 * Returns { fileRefs, resolved, unresolved }.
 */
export function resolveRefs(tree, config) {
  const skills = tree.children.filter(n => n.kind === 'skill');
  const dirOf = s => s.file.slice(0, -'/SKILL.md'.length);
  const filesOf = new Map();          // skill id → [{ path, node }]
  const skillOf = new Map();          // node id → skill node
  const all = [];
  for (const s of skills) {
    const list = [];
    walk(s, n => {
      skillOf.set(n.id, s);
      all.push(n);
      if (n.kind === 'skill' || n.kind === 'file' || n.kind === 'script') list.push({ path: n.file, node: n });
    });
    filesOf.set(s.id, list);
  }
  const artifacts = new Set(config.artifacts);
  const numbers = config.numbers.map(p => new RegExp(p));
  const refRules = config.refRules.map(r => ({ re: new RegExp(r.pattern, 'i'), type: r.type }));
  const ruleRefs = [];
  for (const r of config.ruleRefs) {
    const skill = skills.find(s => dirOf(s) === r.skill);
    if (!skill) continue;
    let section = null;
    walk(skill, n => { if (!section && n.kind === 'section' && n.file === skill.file && n.name.startsWith(r.heading)) section = n; });
    if (section) ruleRefs.push({ re: new RegExp(r.pattern, 'gi'), section, type: r.type });
  }

  const findFile = (skill, folders, fname) => {
    const same = filesOf.get(skill.id).filter(f => basename(f.path) === fname);
    if (!same.length) return null;
    const exact = folders && same.find(f => f.path.endsWith('/' + folders + fname));
    return (exact || same[0]).node;
  };

  const stats = { fileRefs: 0, resolved: 0, unresolved: new Set() };

  for (const n of all) {
    if (!n.text) continue;
    const own = skillOf.get(n.id);
    const text = n.text;
    const found = [];                 // { at, to, via, raw, ruleType }

    for (const m of text.matchAll(FILE_REF)) {
      const fname = m[2];
      if (artifacts.has(fname)) { found.push({ at: m.index, to: null, via: 'artifact', raw: fname }); continue; }
      stats.fileRefs++;
      const segments = m[1].split('/').filter(Boolean);
      let named = null, rest = segments;
      for (let i = segments.length - 1; i >= 0 && !named; i--) {
        named = skills.find(s => basename(dirOf(s)) === segments[i]) || null;
        if (named) rest = segments.slice(i + 1);
      }
      const folders = rest.length ? rest.join('/') + '/' : '';
      const candidates = named ? [named] : [own, ...skills.filter(s => s !== own)];
      let target = null;
      for (const s of candidates) { target = findFile(s, folders, fname); if (target) break; }
      if (!target) {
        if (ARTIFACT_NAME.test(fname)) found.push({ at: m.index, to: null, via: 'artifact', raw: fname });
        else if (fname !== 'SKILL.md') stats.unresolved.add(fname);
        continue;
      }
      stats.resolved++;
      let via = 'file';
      if (m[3]) {
        const s = sectionIn(target, m[3]);
        if (s) { target = s; via = 'section'; }
      }
      found.push({ at: m.index, to: target.id, via, raw: m[0], file: target.file });
    }
    for (const r of ruleRefs) {
      r.re.lastIndex = 0;
      for (const m of text.matchAll(r.re)) {
        const target = nthItem(r.section, parseInt(m[1], 10));
        found.push({ at: m.index, to: target.id, via: 'rule', raw: m[0], file: target.file, ruleType: r.type });
      }
    }
    for (const s of skills) {
      if (s === own) continue;
      const re = new RegExp('`' + escapeRegex(basename(dirOf(s))) + '`', 'g');
      for (const m of text.matchAll(re)) found.push({ at: m.index, to: s.id, via: 'skill', raw: m[0], file: s.file });
    }

    found.sort((a, b) => a.at - b.at);
    const refs = [];
    const seen = new Set();
    for (const f of found) {
      const key = f.to === null ? 'artifact:' + f.raw : f.to;
      if (seen.has(key)) continue;
      if (f.to !== null && (f.to === n.id || n.id.startsWith(f.to + '/') || n.id.startsWith(f.to + '#'))) continue;
      seen.add(key);
      const [start, end] = clauseAt(text, f.at);
      const clause = text.slice(start, end);
      let type;
      const rule = refRules.find(r => r.re.test(clause));
      if (f.via === 'artifact') type = 'artifact';
      else if (f.via === 'skill') type = 'handoff';
      else if (rule) type = rule.type;
      else if (f.via === 'rule') type = f.ruleType;
      else if (numbers.some(r => r.test(f.file))) type = 'number';
      else if (READ_CUE.test(text.slice(start, f.at))) type = 'read';
      else type = 'mention';
      refs.push({ to: f.to, type, via: f.via, raw: f.raw });
    }
    if (refs.length) n.refs = refs;
  }

  const byId = new Map(all.map(n => [n.id, n]));
  for (const n of all) {
    for (const r of n.refs || []) {
      if (r.to === null) continue;
      const target = byId.get(r.to);
      (target.refsIn = target.refsIn || []).push(n.id);
    }
  }
  return { fileRefs: stats.fileRefs, resolved: stats.resolved, unresolved: [...stats.unresolved].sort() };
}
