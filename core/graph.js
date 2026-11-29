// A set of files → one graph: root → skill → sections and files → units.

import { parseFile } from './parse.js';
import { parseFrontmatter } from './frontmatter.js';
import { countWords, bodyOf } from './words.js';
import { slug } from './markdown.js';

export const TEXT_EXTENSIONS = new Set(['py', 'sh', 'js', 'ts', 'json', 'yaml', 'yml', 'txt', 'csv']);

const basename = path => path.split('/').pop();
const extension = path => (basename(path).includes('.') ? basename(path).split('.').pop().toLowerCase() : '');
export const escapeRegex = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** A unit is a piece of skill text an edit can replace. Scripts carry a docstring but are not units. */
export const isUnit = n => n.text != null && n.kind !== 'script';

export function walk(node, fn, parent = null) {
  fn(node, parent);
  for (const c of node.children || []) walk(c, fn, node);
}

/** The folders that hold a SKILL.md, sorted. A skill folder inside another skill's folder is part of the outer skill. */
export function skillDirs(files) {
  const dirs = [];
  for (const path of files.keys()) if (path.endsWith('/SKILL.md')) dirs.push(path.slice(0, -'/SKILL.md'.length));
  return dirs.filter(d => !dirs.some(outer => d.startsWith(outer + '/'))).sort();
}

/** The skill folder a path belongs to: the deepest one that contains it. */
function ownerDir(path, dirs) {
  let best = null;
  for (const d of dirs) if (path.startsWith(d + '/') && (best === null || d.length > best.length)) best = d;
  return best;
}

/**
 * A SKILL.md at the root (a zip made from inside the skill folder) moves, with everything beside it,
 * into a folder named after the skill.
 */
export function normalizeFiles(files) {
  const rootSkill = files.get('SKILL.md');
  if (typeof rootSkill !== 'string') return files;
  const name = parseFrontmatter(rootSkill).meta.name;
  const dir = name && slug(name) !== 'x' ? slug(name) : 'skill';
  return new Map([...files].map(([path, value]) => [`${dir}/${path}`, value]));
}

export function shortNameFor(dir, config) {
  return (config.skills[dir] && config.skills[dir].short) || slug(basename(dir), 24);
}

function setLayers(fileNode, layer, protectedHeadings) {
  (function visit(n, current) {
    if (n.kind === 'section' && protectedHeadings.some(h => n.name.startsWith(h))) current = 'protected';
    n.layer = current;
    for (const c of n.children) visit(c, current);
  })(fileNode, layer);
}

/** Build the graph. IDs here are the parser's own path IDs (pids); see anchors.js for the stable ones. */
export function buildGraph(files, config) {
  const dirs = skillDirs(files);
  const guarded = config.guarded.map(p => new RegExp(p));
  const tree = { id: 'root', name: 'skills', kind: 'root', children: [] };

  for (const dir of dirs) {
    const short = shortNameFor(dir, config);
    const skillPath = `${dir}/SKILL.md`;
    const skillText = files.get(skillPath);
    if (typeof skillText !== 'string') continue;
    const heads = file => config.protected.filter(p => p.skill === dir && `${dir}/${p.file}` === file).map(p => p.heading);
    const flag = fileNode => walk(fileNode, n => { n.guarded = guarded.some(r => r.test(n.file)); });

    const { node: skillMd, meta } = parseFile({ path: skillPath, text: skillText, base: `${short}:skill`,
                                                expandFences: config.expandFences.includes('SKILL.md') });
    setLayers(skillMd, 'open', heads(skillPath));
    const skill = { id: short, name: basename(dir), kind: 'skill', title: skillMd.title, description: meta.description || '',
                    file: skillPath, lines: skillMd.lines, untitled: skillMd.untitled === true, layer: 'open', children: [] };
    if (meta.description != null) {
      const span = parseFrontmatter(skillText).spans.description;
      skill.children.push({ id: `${short}:skill#description`, name: 'description', kind: 'block', bkind: 'frontmatter',
                            file: skillPath, lines: [...span], span: [...span], text: meta.description,
                            words: countWords(meta.description), layer: 'open', children: [] });
    }
    skill.children.push(...skillMd.children);
    flag(skill);

    const taken = new Set(['skill']);
    const others = [...files.keys()].filter(p => p !== skillPath && ownerDir(p, dirs) === dir).sort();
    for (const path of others) {
      const text = files.get(path);
      const ext = extension(path);
      if (typeof text !== 'string' || (ext !== 'md' && !TEXT_EXTENSIONS.has(ext))) continue;
      const bare = basename(path).slice(0, basename(path).length - (ext ? ext.length + 1 : 0));
      let stem = bare;
      for (let k = 1; taken.has(stem); k++) stem = `${bare}~${ext}${k > 1 ? k : ''}`;
      taken.add(stem);
      const { node: fileNode } = parseFile({ path, text, base: `${short}:${stem}`,
                                             expandFences: config.expandFences.includes(basename(path)) });
      setLayers(fileNode, config.records.includes(basename(path)) ? 'record' : 'open', heads(path));
      flag(fileNode);
      skill.children.push(fileNode);
    }
    tree.children.push(skill);
  }

  const byPid = new Map();
  walk(tree, n => byPid.set(n.id, n));
  return { tree, byPid };
}

/** Current size of each budget group: the body of every text file whose path matches. */
export function measureBudgets(files, config) {
  return config.budgets.map(b => {
    const re = new RegExp(b.match);
    let now = 0;
    for (const [path, text] of files) if (typeof text === 'string' && re.test(path)) now += countWords(bodyOf(text), config.count);
    return { key: b.key, label: b.label, cap: b.cap, now };
  });
}
