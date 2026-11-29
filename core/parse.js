// One file of a skill → a tree: file → sections → units (a rule, or a block of prose, table or code).

import { countWords } from './words.js';
import { parseFrontmatter } from './frontmatter.js';
import { parseBlocks, slug, stripMd, shortLabel, itemLabel, isHeadingLine, isFenceLine } from './markdown.js';

const basename = path => path.split('/').pop();
const stripCr = line => line.replace(/\r$/, '');

function node(id, name, kind, extra) {
  return { id, name, kind, children: [], ...extra };
}

function blockName(kind, text) {
  if (kind === 'item') return itemLabel(text);
  if (kind === 'table') {
    const cells = text.split('\n')[0].trim().replace(/^\|+|\|+$/g, '').split('|').map(c => c.trim());
    return cells.slice(0, 3).filter(Boolean).map(stripMd).join(' / ');
  }
  if (kind === 'code') return shortLabel(text.includes('\n') ? text.split('\n')[1] : '', 5);
  return shortLabel(text, 6);
}

function fixExtents(n) {
  for (const c of n.children) fixExtents(c);
  if (n.children.length) n.lines[1] = Math.max(n.lines[1], ...n.children.map(c => c.lines[1]));
}

/** A heading with exactly one content block and no sub-headings becomes that block. */
function collapse(n) {
  for (const c of n.children) collapse(c);
  if (n.kind === 'section' && n.children.length === 1) {
    const only = n.children[0];
    if (!only.children.length && (only.kind === 'rule' || only.kind === 'block')) {
      n.text = only.text;
      n.span = only.span;
      n.words = only.words;
      n.bkind = only.bkind;
      n.children = [];
      n.lines[1] = only.lines[1];
    }
  }
}

function parseScript(path, text, base) {
  const lines = text.split('\n');
  let doc = '';
  let label = '';
  if (path.endsWith('.py')) {
    const m = /"""([\s\S]*?)"""/.exec(text);
    doc = m ? m[1].trim() : '';
    label = doc || `${lines.length} lines of code`;
  }
  return node(base, basename(path), 'script', {
    file: path, lines: [1, lines.length], text: label, span: [1, lines.length], words: Math.max(countWords(doc), 40),
  });
}

/**
 * Parse one file. `base` is the ID prefix for everything in it ("x:doc").
 * Returns { node, meta }: the file's tree and its frontmatter values.
 */
export function parseFile({ path, text, base, expandFences = false }) {
  const fname = basename(path);
  if (!fname.endsWith('.md')) return { node: parseScript(path, text, base), meta: {} };

  const { meta, bodyStart } = parseFrontmatter(text);
  const lines = text.split('\n').map(stripCr);
  if (lines[0].startsWith('\ufeff')) lines[0] = lines[0].slice(1);     // a byte-order mark is not part of the title
  for (let i = 0; i < bodyStart; i++) lines[i] = '';

  let root = null;
  let stack = [];                      // [level, node]
  const counters = new Map();
  const ensureRoot = () => {
    if (!root) {
      root = node(base, fname, 'file', { title: fname, file: path, lines: [1, 1], untitled: true });
      stack = [[1, root]];
    }
  };

  for (const b of parseBlocks(lines, { expandFences })) {
    if (b.t === 'heading') {
      if (b.level === 1 && !root) {
        root = node(base, fname === 'SKILL.md' ? b.title : fname, 'file', { title: stripMd(b.title), file: path, lines: [b.line, b.line] });
        stack = [[1, root]];
        continue;
      }
      ensureRoot();
      while (stack.length && stack[stack.length - 1][0] >= b.level) stack.pop();
      const parent = stack.length ? stack[stack.length - 1][1] : root;
      const stem = parent.id + '/' + slug(b.title);
      let sid = stem;
      for (let k = 2; counters.has(sid); k++) sid = `${stem}-${k}`;
      counters.set(sid, 0);
      const h = node(sid, stripMd(b.title), 'section', { file: path, lines: [b.line, b.line], level: b.level });
      parent.children.push(h);
      stack.push([b.level, h]);
      continue;
    }
    ensureRoot();
    const parent = stack[stack.length - 1][1];
    const last = parent.children[parent.children.length - 1];
    // Consecutive paragraphs are one unit — but only across blank lines: a rule line or a fence
    // marker between them is not theirs, and a rewrite of the unit must not delete it.
    const gapIsBlank = last && last.span && lines.slice(last.span[1], b.start - 1).every(l => !l.trim());
    if (b.kind === 'prose' && last && last.bkind === 'prose' && gapIsBlank) {
      last.text += '\n\n' + b.text;
      last.lines[1] = b.end;
      last.span[1] = b.end;
      last.words = countWords(last.text);
      last.name = blockName('prose', last.text);
      continue;
    }
    const idx = (counters.get(parent.id) || 0) + 1;
    counters.set(parent.id, idx);
    parent.children.push(node(`${parent.id}#${idx}`, blockName(b.kind, b.text), b.kind === 'item' ? 'rule' : 'block', {
      bkind: b.kind, file: path, lines: [b.start, b.end], text: b.text, span: [b.start, b.end], words: countWords(b.text),
    }));
  }
  if (!root) root = node(base, fname, 'file', { title: fname, file: path, lines: [1, 1], untitled: true });
  fixExtents(root);
  collapse(root);
  return { node: root, meta };
}

/**
 * Body lines that no unit owns: not blank, not a rule line, not a heading, not a fence marker,
 * and outside every span. An empty result means every line of the file can be reached by an edit.
 */
export function uncoveredLines(text, fileNode) {
  const covered = new Set();
  (function mark(n) {
    if (n.span) for (let l = n.span[0]; l <= n.span[1]; l++) covered.add(l);
    for (const c of n.children) if (c.file === fileNode.file) mark(c);
  })(fileNode);
  const { bodyStart } = parseFrontmatter(text);
  const out = [];
  text.split('\n').map(stripCr).forEach((line, i) => {
    const ln = i + 1;
    if (ln <= bodyStart || covered.has(ln)) return;
    if (!line.trim() || line.trim() === '---' || isHeadingLine(line) || isFenceLine(line)) return;
    out.push(ln);
  });
  return out;
}
