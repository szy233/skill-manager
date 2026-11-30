// The seventh op, add_file: a whole new file — a new skill's SKILL.md, or a new reference file. The
// kernel reads it into units the way it reads any file, so the person sees it unit by unit, can drop
// any of them, and is told which ones repeat a unit the workspace already has.

import { openWorkspace } from './workspace.js';
import { skillDirs, isUnit, walk, shortNameFor, escapeRegex, measureBudgets } from './graph.js';
import { parseFrontmatter } from './frontmatter.js';
import { findSignals } from './signals.js';
import { sha1Hex } from './sha1.js';

export const MAX_SEGMENTS = 8;
const BAD_CHAR = /[\u0000-\u001f\\:*?"<>|]/;
const JUNK_FOLDERS = new Set(['node_modules', '__pycache__', '__MACOSX']);

/** A new file's text as it is written: one newline at the end. */
export const fileText = text => String(text).replace(/\n*$/, '\n');
/** The key a unit of a new file is dropped or kept by: its text, fingerprinted. */
export const unitKey = text => sha1Hex(String(text)).slice(0, 12);
const dirOf = path => path.slice(0, path.lastIndexOf('/'));
const isSkillFile = path => path.endsWith('/SKILL.md');

/**
 * What is wrong with where an add_file would write, or null:
 *   bad_path   not a relative path of at most eight parts inside a folder, ending .md, or a skill inside a skill
 *   exists     a file there already, or an earlier add_file in the same set writes it
 *   no_skill   not inside a skill, and no SKILL.md for its folder in the same set
 */
export function pathProblem(ws, cs, op) {
  const path = op.path;
  if (typeof path !== 'string' || !path) return 'bad_path';
  const parts = path.split('/');
  if (parts.length < 2 || parts.length > MAX_SEGMENTS || parts.some(p => !p || p === '.' || p === '..' || BAD_CHAR.test(p))) return 'bad_path';
  if (!path.endsWith('.md')) return 'bad_path';
  // folders a reader skips (dot folders, node_modules …): what is written there would vanish on the next read
  if (parts.some(p => p.startsWith('.') || JUNK_FOLDERS.has(p))) return 'bad_path';
  // under something that is a file
  for (let i = 1; i < parts.length; i++) if (ws.files.has(parts.slice(0, i).join('/'))) return 'bad_path';
  const earlier = cs.ops.slice(0, cs.ops.indexOf(op)).filter(o => o.op === 'add_file');
  if (ws.files.has(path) || earlier.some(o => o.path === path)) return 'exists';
  // on a disk that ignores case (macOS, Windows) this is the same file
  const lower = path.toLowerCase();
  if ([...ws.files.keys()].some(k => k.toLowerCase() === lower) || earlier.some(o => String(o.path).toLowerCase() === lower)) return 'exists';
  const dirs = skillDirs(ws.files);
  const inSkill = dirs.find(d => path.startsWith(d + '/'));
  if (isSkillFile(path)) {
    if (inSkill) return 'bad_path';                                    // a SKILL.md inside a skill is not a skill
    if (dirs.some(d => d.startsWith(dirOf(path) + '/'))) return 'bad_path';   // nor one that would swallow skills below it
    return null;
  }
  if (inSkill) return null;
  const made = cs.ops.filter(o => o.op === 'add_file' && typeof o.path === 'string' && isSkillFile(o.path)).map(o => dirOf(o.path));
  return made.some(d => path.startsWith(d + '/')) ? null : 'no_skill';
}

/** The add_file op that makes the SKILL.md a new file depends on, or null when it is in a skill that exists (or is itself a SKILL.md). */
export function skillOpFor(ws, cs, op) {
  if (typeof op.path !== 'string' || isSkillFile(op.path) || skillDirs(ws.files).some(d => op.path.startsWith(d + '/'))) return null;
  return cs.ops.find(o => o.op === 'add_file' && typeof o.path === 'string' && isSkillFile(o.path) && op.path.startsWith(dirOf(o.path) + '/')) || null;
}

/** A new SKILL.md names its own folder and says what the skill is for. */
export function skillFileProblem(op) {
  if (!isSkillFile(op.path)) return null;
  const { meta } = parseFrontmatter(String(op.new_text));
  const folder = dirOf(op.path).split('/').pop();
  return meta && meta.name === folder && typeof meta.description === 'string' && meta.description.trim() ? null : 'bad_skill_file';
}

/**
 * The units of a new file, in order: [{ key, name, text, words, span, fixed }]. `fixed` marks the
 * description, which a skill cannot do without. Read as the kernel reads any file in a skill folder.
 */
export function fileUnits(path, text) {
  const files = new Map([[path, fileText(text)]]);
  if (!isSkillFile(path)) files.set(`${path.split('/')[0]}/SKILL.md`, '---\nname: x\ndescription: x\n---\n# x\n');
  let ws;
  try { ws = openWorkspace({ files, today: '1970-01-01' }); } catch { return []; }
  const out = [];
  walk(ws.tree, n => {
    if (!isUnit(n) || n.kind === 'section' || n.file !== path || typeof n.text !== 'string') return;
    out.push({ key: unitKey(n.text), name: n.name, text: n.text, words: n.words || 0, span: n.span ? [...n.span] : null, fixed: n.bkind === 'frontmatter' });
  });
  return out;
}

/** The config once these files are there: a skill folder that is new gets its entry and its own budget, its words × 1.1. */
export function withNewSkills(config, before, after) {
  const old = new Set(skillDirs(before));
  const fresh = skillDirs(after).filter(d => !old.has(d));
  if (!fresh.length) return config;
  const next = structuredClone(config);
  const shorts = new Set([...skillDirs(before)].map(d => shortNameFor(d, config)));
  const keys = new Set(next.budgets.map(b => b.key));
  for (const dir of fresh) {
    const first = shortNameFor(dir, next);
    let short = first;
    for (let k = 2; shorts.has(short); k++) short = `${first}-${k}`;
    shorts.add(short);
    next.skills[dir] = { ...(next.skills[dir] || {}), short };
    let key = short;
    for (let k = 2; keys.has(key); k++) key = `${short}-${k}`;
    keys.add(key);
    const group = { key, label: dir, cap: 0, match: `^${escapeRegex(dir)}/.*\\.md$` };
    group.cap = Math.ceil(measureBudgets(after, { ...next, budgets: [group] })[0].now * 1.1);
    next.budgets.push(group);
  }
  return next;
}
const cache = new WeakMap();
/**
 * Which units of the set's new files repeat a unit the workspace has: Map(opId → Map(key → [{ id, ratio }])).
 * The new files are read into a scratch copy of the workspace (same registry, so existing units keep
 * their ids) and the P4 similarity pass runs over the whole of it.
 */
export function duplicatesOf(ws, cs, ops = cs.ops.filter(o => o.op === 'add_file')) {
  const adds = ops.filter(o => typeof o.path === 'string' && typeof o.new_text === 'string' && o.new_text.trim());
  const out = new Map(adds.map(o => [o.id, new Map()]));
  if (!adds.length) return out;
  const sig = JSON.stringify(adds.map(o => [o.id, o.path, o.new_text]));
  if (!cache.has(ws)) cache.set(ws, new Map());
  const memo = cache.get(ws);
  if (memo.has(sig)) return memo.get(sig);
  const merged = new Map([...ws.files, ...adds.map(o => [o.path, fileText(o.new_text)])]);
  let scratch;
  try { scratch = openWorkspace({ files: merged, config: withNewSkills(ws.config, ws.files, merged), registry: ws.registry, today: '1970-01-01' }); }
  catch { memo.set(sig, out); return out; }
  const opOf = new Map(adds.map(o => [o.path, o.id]));
  for (const g of findSignals(scratch).similar) {
    const fresh = g.units.filter(id => opOf.has(scratch.byId.get(id)?.file));
    const old = g.units.filter(id => !opOf.has(scratch.byId.get(id)?.file));
    if (!fresh.length || !old.length) continue;
    for (const id of fresh) {
      const n = scratch.byId.get(id), byKey = out.get(opOf.get(n.file)), key = unitKey(n.text);
      const near = byKey.get(key) || [];
      for (const o of old) if (!near.some(x => x.id === o)) near.push({ id: o, ratio: g.ratio });
      byKey.set(key, near);
    }
  }
  memo.set(sig, out);
  return out;
}

/** The units of one add_file, each with the existing units it repeats and whether the person kept it. */
export function newFileUnits(ws, op, cs) {
  const near = duplicatesOf(ws, cs).get(op.id) || new Map();
  const kept = new Set(op.keep || []);
  return fileUnits(op.path, op.new_text).map(u => ({ ...u, near: near.get(u.key) || [], kept: kept.has(u.key) }));
}

const withOp = (cs, opId, fn) => {
  const at = cs.ops.findIndex(o => o.id === opId && o.op === 'add_file');
  if (at < 0) throw new Error(`no add_file op ${opId}`);
  return { ...cs, ops: cs.ops.map((o, i) => (i === at ? fn(o) : o)) };
};

/** The set with those units cut out of that op's new text: the person's choice, recorded in `dropped_units`. */
export function dropUnits(cs, opId, keys) {
  return withOp(cs, opId, op => {
    const units = fileUnits(op.path, op.new_text);
    const gone = units.filter(u => keys.includes(u.key));
    if (gone.some(u => u.fixed)) throw new Error('the description cannot be dropped: a skill needs it');
    const lines = fileText(op.new_text).split('\n');
    const cut = new Set();
    for (const u of gone) if (u.span) for (let l = u.span[0]; l <= u.span[1]; l++) cut.add(l);
    const kept = lines.filter((_, i) => !cut.has(i + 1)).join('\n').replace(/\n{3,}/g, '\n\n');
    return { ...op, new_text: fileText(kept), dropped_units: [...new Set([...(op.dropped_units || []), ...gone.map(u => u.key)])] };
  });
}

/** The set with those units kept although they repeat existing ones: the person's choice. */
export const keepUnits = (cs, opId, keys) => withOp(cs, opId, op => ({ ...op, keep: [...new Set([...(op.keep || []), ...keys])] }));
