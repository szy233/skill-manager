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
/**
 * Whether a pattern has a shape that can make matching take exponential time: a repeated group
 * that itself holds a repetition — (a+)+, (\d*)*, ((ab)+c){2,} — or a repeated group whose
 * alternatives overlap — (a|aa)+. A config can come from someone else's bundle; this is a
 * scanner over the pattern's text, not a proof.
 */
export function canHang(pattern) {
  const frames = [{ repeats: false, alts: [''] }];
  const repeatAt = i => {
    const c = pattern[i];
    if (c === '*' || c === '+') return true;
    return c === '{' && /^\{\d*(,\d*)?\}/.test(pattern.slice(i));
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
    if (c === '(') { frames.push({ repeats: false, alts: [''] }); continue; }
    if (c === ')' && frames.length > 1) {
      const group = frames.pop(), outer = frames[frames.length - 1];
      const repeated = repeatAt(i + 1);
      const overlap = group.alts.length > 1 && group.alts.some((a, x) => a === '' || group.alts.some((b, y) => x !== y && b.startsWith(a)));
      if (repeated && (group.repeats || overlap)) return true;
      outer.repeats = outer.repeats || group.repeats || repeated;
      outer.alts[outer.alts.length - 1] += '()';
      continue;
    }
    if (c === '|') { top.alts.push(''); continue; }
    if (repeatAt(i)) top.repeats = true;
    top.alts[top.alts.length - 1] += c;
  }
  return false;
}
const regex = (v, field) => {
  str(v, field);
  if (v.length > MAX_PATTERN) throw new ConfigError(field, `is a pattern longer than ${MAX_PATTERN} characters`);
  try { new RegExp(v); } catch { throw new ConfigError(field, `is not a valid pattern: ${v}`); }
  if (canHang(v)) throw new ConfigError(field, `is a pattern that can take forever to match (a repeated group inside a repeated group): ${v}`);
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
