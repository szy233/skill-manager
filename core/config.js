// What a workspace's owner has declared about it. Nothing here applies unless it is declared:
// a skill with no config has no protected text, no guarded files and no records.

import { skillDirs, shortNameFor, measureBudgets, escapeRegex } from './graph.js';

export class ConfigError extends Error {
  constructor(field, message) {
    super(`config.${field}: ${message}`);
    this.name = 'ConfigError';
    this.field = field;
  }
}

const DEFAULT_NUMBERS = '(^|/)(params|parameters|thresholds|limits|constants)\\.md$';
const REF_TYPES = ['read', 'number', 'constraint', 'handoff', 'artifact', 'mention'];

const isObject = v => v !== null && typeof v === 'object' && !Array.isArray(v);

function list(raw, field, check) {
  const v = raw[field];
  if (v === undefined) return [];
  if (!Array.isArray(v)) throw new ConfigError(field, 'must be a list');
  if (check === regex && v.length > MAX_PATTERNS) throw new ConfigError(field, `holds more than ${MAX_PATTERNS} patterns`);
  v.forEach((item, i) => check(item, `${field}[${i}]`));
  return v.map(item => (isObject(item) ? { ...item } : item));
}
const str = (v, field) => { if (typeof v !== 'string' || !v) throw new ConfigError(field, 'must be a non-empty string'); };
const MAX_PATTERN = 200, MAX_PATTERNS = 50;
const MAX_OPEN_ENDED = 6;
const CLASS_START = /^(?:\\[wWdDsS]|\.|\[)/;
/**
 * Whether a pattern has a shape that can make matching take far too long, and which:
 *   "nested"  a repeated group that itself holds a repetition — (a+)+, (\d*)*, ((ab)+c){2,}
 *   "overlap" a repeated group whose alternatives can match the same text — (a|aa)+, (\d|\w)+, (.|x)*
 *   "many"    more than six open-ended repetitions — \w*\w*\w*\w*\w*\w*\w*
 * or null. A config can come from someone else's bundle. This is a scanner over the pattern's
 * text, not a proof: it refuses some harmless patterns of these shapes, and a pattern can be slow
 * in ways it does not see. Whoever opens a file from a stranger should also bound the time.
 */
export function canHang(pattern) {
  const frames = [{ repeats: false, alts: [''] }];
  let openEnded = 0;
  const repeatAt = i => {
    const c = pattern[i];
    if (c === '*' || c === '+') return 'open';
    const brace = c === '{' ? /^\{\d*(,\d*)?\}/.exec(pattern.slice(i)) : null;
    return brace ? (/,\}$/.test(brace[0]) ? 'open' : 'counted') : null;
  };
  for (let i = 0; i < pattern.length; i++) {
    const c = pattern[i], top = frames[frames.length - 1];
    if (c === '\\') { top.alts[top.alts.length - 1] += pattern.slice(i, i + 2); i++; continue; }
    if (c === '[') {
      let j = i + 1;
      while (j < pattern.length && pattern[j] !== ']') j += pattern[j] === '\\' ? 2 : 1;
      top.alts[top.alts.length - 1] += pattern.slice(i, j + 1);
      i = j; continue;
    }
    if (c === '(') {
      // what follows "(?" names the kind of group; it is not part of what the group matches
      const kind = /^\((\?(?::|=|!|<=|<!|<[A-Za-z_][A-Za-z0-9_]*>))/.exec(pattern.slice(i));
      if (kind) i += kind[1].length;
      frames.push({ repeats: false, alts: [''] });
      continue;
    }
    if (c === ')' && frames.length > 1) {
      const group = frames.pop(), outer = frames[frames.length - 1];
      const repeated = repeatAt(i + 1) !== null;
      const overlap = group.alts.length > 1 && group.alts.some((a, x) => a === '' || CLASS_START.test(a) || group.alts.some((b, y) => x !== y && b.startsWith(a)));
      if (repeated && group.repeats) return 'nested';
      if (repeated && overlap) return 'overlap';
      outer.repeats = outer.repeats || group.repeats || repeated;
      outer.alts[outer.alts.length - 1] += '()';
      continue;
    }
    if (c === '|') { top.alts.push(''); continue; }
    const kind = repeatAt(i);
    if (kind) { top.repeats = true; if (kind === 'open' && ++openEnded > MAX_OPEN_ENDED) return 'many'; }
    top.alts[top.alts.length - 1] += c;
  }
  return null;
}
const HANG = {
  nested: 'a repeated group that itself holds a repetition',
  overlap: 'a repeated group whose alternatives overlap',
  many: `more than ${MAX_OPEN_ENDED} open-ended repetitions`,
};
const regex = (v, field) => {
  str(v, field);
  if (v.length > MAX_PATTERN) throw new ConfigError(field, `is a pattern longer than ${MAX_PATTERN} characters`);
  try { new RegExp(v); } catch { throw new ConfigError(field, `is not a valid pattern: ${v}`); }
  const shape = canHang(v);
  if (shape) throw new ConfigError(field, `is a pattern that can take far too long to match (${HANG[shape]}); write it another way: ${v}`);
};
const oneOf = (v, field, options) => { if (!options.includes(v)) throw new ConfigError(field, `must be one of ${options.join(', ')}`); };
const obj = (v, field) => { if (!isObject(v)) throw new ConfigError(field, 'must be an object'); };

/** Fill every missing field and check every given one. Normalizing a normalized config changes nothing. */
export function normalizeConfig(raw = {}) {
  if (!isObject(raw)) throw new ConfigError('', 'must be an object');
  const skills = {};
  if (raw.skills !== undefined) {
    obj(raw.skills, 'skills');
    for (const [dir, v] of Object.entries(raw.skills)) {
      obj(v, `skills.${dir}`);
      str(v.short, `skills.${dir}.short`);
      skills[dir] = { short: v.short };
    }
  }
  const landing = raw.landing === undefined ? 'direct' : raw.landing;
  oneOf(landing, 'landing', ['direct', 'export']);
  const count = raw.count === undefined ? 'mixed' : raw.count;
  oneOf(count, 'count', ['mixed', 'wc']);

  const guarded = list(raw, 'guarded', regex);
  const config = {
    version: 1,
    skills,
    landing,
    count,
    records: list(raw, 'records', str),
    protected: list(raw, 'protected', (p, f) => { obj(p, f); str(p.skill, `${f}.skill`); str(p.file, `${f}.file`); str(p.heading, `${f}.heading`); }),
    guarded,
    numbers: raw.numbers === undefined ? [...guarded, DEFAULT_NUMBERS] : list(raw, 'numbers', regex),
    budgets: list(raw, 'budgets', (b, f) => {
      obj(b, f); str(b.key, `${f}.key`); regex(b.match, `${f}.match`);
      if (!Number.isFinite(b.cap) || b.cap < 0) throw new ConfigError(`${f}.cap`, 'must be a number');
    }).map(b => ({ key: b.key, label: typeof b.label === 'string' ? b.label : b.key, cap: b.cap, match: b.match })),
    artifacts: list(raw, 'artifacts', str),
    expandFences: list(raw, 'expandFences', str),
    ruleRefs: list(raw, 'ruleRefs', (r, f) => { obj(r, f); regex(r.pattern, `${f}.pattern`); str(r.skill, `${f}.skill`); str(r.heading, `${f}.heading`); oneOf(r.type, `${f}.type`, REF_TYPES); }),
    refRules: list(raw, 'refRules', (r, f) => { obj(r, f); regex(r.pattern, `${f}.pattern`); oneOf(r.type, `${f}.type`, REF_TYPES); }),
  };
  for (const field of ['budgets', 'ruleRefs', 'refRules']) if (config[field].length > MAX_PATTERNS) throw new ConfigError(field, `holds more than ${MAX_PATTERNS} patterns`);
  const keys = config.budgets.map(b => b.key);
  if (new Set(keys).size !== keys.length) throw new ConfigError('budgets', 'keys must be unique');
  return config;
}

/**
 * The config for files that came with none: every folder with a SKILL.md is a skill, and each
 * skill gets one budget over its markdown, capped at its size now plus ten percent.
 */
export function defaultConfig(files) {
  const base = normalizeConfig({});
  const used = new Set();
  for (const dir of skillDirs(files)) {
    const first = shortNameFor(dir, base);
    let short = first;
    for (let k = 2; used.has(short); k++) short = `${first}-${k}`;
    used.add(short);
    base.skills[dir] = { short };
    base.budgets.push({ key: short, label: dir, cap: 0, match: `^${escapeRegex(dir)}/.*\\.md$` });
  }
  for (const [i, b] of measureBudgets(files, base).entries()) base.budgets[i].cap = Math.ceil(b.now * 1.1);
  return base;
}
