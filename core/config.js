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
  v.forEach((item, i) => check(item, `${field}[${i}]`));
  return v.map(item => (isObject(item) ? { ...item } : item));
}
const str = (v, field) => { if (typeof v !== 'string' || !v) throw new ConfigError(field, 'must be a non-empty string'); };
const regex = (v, field) => {
  str(v, field);
  try { new RegExp(v); } catch { throw new ConfigError(field, `is not a valid pattern: ${v}`); }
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
