// Turn ops into line edits on the stored files. Unit-level only: every edit replaces, removes or
// inserts the lines of one unit, and every other byte of the file stays as it was.
// No policy lives here — validate.js decides which ops are allowed to reach this point.

import { resolveId } from './workspace.js';
import { descriptionLine, parseFrontmatter } from './frontmatter.js';
import { walk, isUnit } from './graph.js';
import { isAnchored } from './anchors.js';

export class ApplyError extends Error {
  constructor(code, message, opId) { super(message); this.name = 'ApplyError'; this.code = code; this.opId = opId; }
}

const LIST_MARKER = /^([-*]|\d+\.)\s/;
const textLines = t => t.replace(/\r\n/g, '\n').replace(/^\n+|\n+$/g, '').split('\n');
const escapeRegex = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** A file as editable lines that remember their own line ending. */
function openFile(text) {
  const raw = text.split('\n');
  const crlf = raw.length > 1 && raw[0].endsWith('\r');
  const lines = raw.map(l => ({ t: l.replace(/\r$/, ''), cr: l.endsWith('\r') }));
  lines[lines.length - 1].cr = crlf;          // the last line would carry one if it were not last
  return { lines, crlf, endsWithNewline: raw[raw.length - 1] === '' };
}
const closeFile = f => f.lines.map((l, i) => l.t + (i < f.lines.length - 1 && l.cr ? '\r' : '')).join('\n');

/** The term as a whole word: not flanked by a letter, digit or underscore. */
export const termPattern = term => new RegExp('(?<![A-Za-z0-9_])' + escapeRegex(term) + '(?![A-Za-z0-9_])', 'g');

/**
 * Every place a rename would change: one entry per line that holds the term, with the node that owns
 * the line. Only the body of files that belong to a skill is scanned, never records; of the
 * frontmatter only the description's value counts (entry.description is then true).
 * validate judges a rename by exactly this list, and applyOps edits exactly these lines.
 */
export function renameScan(ws, from) {
  const re = termPattern(from);
  const has = s => { re.lastIndex = 0; return re.test(s); };
  const hits = [];
  walk(ws.tree, container => {
    if (container.kind !== 'skill' && container.kind !== 'file') return;
    const path = container.file;
    const text = ws.files.get(path);
    if (typeof text !== 'string' || !path.endsWith('.md') || container.layer === 'record') return;
    const owner = ln => {
      let n = container;
      for (let next = n; next; ) {
        n = next;
        next = n.children.find(c => c.file === path && c.bkind !== 'frontmatter' && c.lines[0] <= ln && ln <= c.lines[1]);
      }
      return n;
    };
    const desc = container.children.find(c => c.bkind === 'frontmatter');
    if (desc && has(desc.text)) hits.push({ path, node: desc, description: true });
    const { bodyStart } = parseFrontmatter(text);
    text.split('\n').forEach((line, i) => { if (i >= bodyStart && has(line)) hits.push({ path, index: i, node: owner(i + 1) }); });
  });
  return hits;
}

/**
 * Apply ops to the workspace's files.
 * Returns { files (changed and created paths only), pins, added, removed }:
 *   pins     [{ sid, path, line }]  where each rewritten, merged-into or moved unit now starts
 *   added    [{ opId, path, line }] where each new unit starts
 *   removed  [{ sid, path, text, also, after, parent, adjacent }]  each retired or merged-away unit, with the anchored IDs inside it
 *            and where it was: the id that held it, the anchored unit before it (null when none),
 *            and whether that unit stood right before it
 */
export function applyOps(ws, ops) {
  const open = new Map();
  const fileOf = path => {
    if (!open.has(path)) {
      const text = ws.files.get(path);
      if (typeof text !== 'string') throw new ApplyError('unsupported_target', `${path} is not a text file`);
      open.set(path, { ...openFile(text), original: text, edits: [] });
    }
    return open.get(path);
  };
  const need = (op, key, { allowContainer = false } = {}) => {
    const n = resolveId(ws, op[key]);
    if (!n) throw new ApplyError('unknown_id', `${op.op}: no unit ${op[key]}`, op.id);
    const container = n.kind === 'file' || n.kind === 'skill';
    if (n.kind === 'root' || n.kind === 'script' || (container && !allowContainer)) {
      throw new ApplyError('unsupported_target', `${op.op}: ${n.id} is a whole ${n.kind}`, op.id);
    }
    return n;
  };
  const isBlank = (f, ln) => ln < 1 || ln > f.lines.length || f.lines[ln - 1].t.trim() === '';
  // past the last line of content: beyond the file, or on the empty piece after a final newline
  const atEnd = (f, ln) => ln > f.lines.length || (ln === f.lines.length && f.endsWithNewline);

  const removed = [];
  // Where a removed unit was: what held it, and the nearest anchored unit before it in the same file.
  let up = null;
  const placeOf = n => {
    if (!up) { up = new Map(); walk(ws.tree, c => { for (const k of c.children || []) up.set(k, c); }); }
    const p = up.get(n);
    if (!p || p.kind === 'root') return { after: null, parent: null, adjacent: false };
    const at = p.children.indexOf(n);
    let after = null, adjacent = false;
    for (let i = at - 1; i >= 0 && after === null; i--) {
      const c = p.children[i];
      if (isAnchored(c) && c.file === n.file && c.bkind !== 'frontmatter') { after = c.id; adjacent = i === at - 1; }
    }
    return { after, parent: p.id, adjacent };
  };
  const marks = [];                                   // { path, edit } in op order, for pins and added

  const replace = (op, n, newText) => {
    if (!n.span) throw new ApplyError('unsupported_target', `${op.op}: ${n.id} has sub-sections; edit the units inside it`, op.id);
    const lines = n.bkind === 'frontmatter' ? [descriptionLine(newText)] : textLines(newText);
    const edit = { start: n.span[0], end: n.span[1], body: lines, lead: 0, pin: n.id };
    fileOf(n.file).edits.push(edit);
    marks.push({ path: n.file, edit });
  };
  const remove = (op, n, record) => {
    if (n.bkind === 'frontmatter') throw new ApplyError('unsupported_target', `${op.op}: the description cannot be removed`, op.id);
    const f = fileOf(n.file);
    const [start, end] = n.kind === 'section' ? n.lines : n.span;
    const stored = f.lines.slice(start - 1, end).map(l => l.t).join('\n');
    f.edits.push({ start, end, body: [], lead: 0 });
    if (record) {
      const also = [];
      walk(n, c => { if (c !== n && isAnchored(c)) also.push(c.id); });
      removed.push({ sid: n.id, path: n.file, text: n.kind === 'section' ? stored : n.text, also, ...placeOf(n) });
    }
    return stored;
  };
  const insert = (op, parent, newText, pin) => {
    if (parent.bkind === 'frontmatter') throw new ApplyError('unsupported_target', `${op.op}: nothing can be placed inside the frontmatter`, op.id);
    const f = fileOf(parent.file);
    let after, previous = null;
    if (parent.span) { after = parent.span[1]; previous = parent; }
    else {
      const own = parent.children.filter(c => c.file === parent.file && isUnit(c) && c.kind !== 'section' && c.bkind !== 'frontmatter');
      if (own.length) { previous = own[own.length - 1]; after = previous.span[1]; }
      else after = parent.untitled ? parseFrontmatter(f.original).bodyStart : parent.lines[0];   // no title line: the top of the body
    }
    const body = textLines(newText);
    const adjacent = previous && previous.bkind === 'item' && LIST_MARKER.test(body[0]);
    const lead = !adjacent && after >= 1 && !isBlank(f, after) ? 1 : 0;
    const tail = !adjacent && !isBlank(f, after + 1) && !atEnd(f, after + 1) ? 1 : 0;
    const edit = { start: after + 1, end: after, body, lead, tail, pin, opId: op.id };
    f.edits.push(edit);
    marks.push({ path: parent.file, edit });
  };

  // rename_term first: it changes words, never line counts. The replacement is inserted as it is
  // written (a "$" in it means a dollar sign), and every anchored unit it changes is pinned.
  const rewrittenDirectly = new Set(ops.filter(o => o.op === 'rewrite').map(o => resolveId(ws, o.target)).filter(Boolean));
  const descriptions = new Map();                     // description node → its text after every rename
  for (const op of ops.filter(o => o.op === 'rename_term')) {
    if (!op.from) continue;
    const to = op.to ?? '';
    if (/[\r\n]/.test(op.from + to)) throw new ApplyError('bad_term', 'a term cannot hold a line break', op.id);
    const re = termPattern(op.from);
    for (const hit of renameScan(ws, op.from)) {
      if (hit.description) {
        descriptions.set(hit.node, (descriptions.get(hit.node) ?? hit.node.text).replace(re, () => to));
        continue;
      }
      const f = fileOf(hit.path);
      f.lines[hit.index].t = f.lines[hit.index].t.replace(re, () => to);
      if (isAnchored(hit.node) && hit.node.kind !== 'file' && hit.node.kind !== 'skill') {
        const first = f.lines[(hit.node.span ? hit.node.span[0] : hit.node.lines[0]) - 1];
        (first.pins = first.pins || new Set()).add(hit.node.id);
      }
    }
  }
  for (const [node, text] of descriptions) {
    if (!rewrittenDirectly.has(node)) fileOf(node.file).edits.push({ start: node.span[0], end: node.span[1], body: [descriptionLine(text)], lead: 0 });
  }

  const created = new Map();                          // add_file: path → text
  for (const op of ops) {
    if (op.op === 'rename_term') continue;
    if (op.op === 'rewrite') replace(op, need(op, 'target'), op.new_text ?? '');
    else if (op.op === 'retire') remove(op, need(op, 'target'), true);
    else if (op.op === 'merge') { const into = need(op, 'into'); const gone = need(op, 'target'); replace(op, into, op.new_text ?? ''); remove(op, gone, true); }
    else if (op.op === 'add') insert(op, need(op, 'parent', { allowContainer: true }), op.new_text ?? '', null);
    else if (op.op === 'move') {
      const n = need(op, 'target');
      const parent = need(op, 'parent', { allowContainer: true });
      insert(op, parent, remove(op, n, false), n.id);
    } else if (op.op === 'add_file') {
      if (ws.files.has(op.path) || created.has(op.path)) throw new ApplyError('exists', `${op.path} is already there`, op.id);
      created.set(op.path, String(op.new_text ?? '').replace(/\n*$/, '\n'));   // as newfile.fileText writes it
    } else throw new ApplyError('unknown_op', `unknown op: ${op.op}`, op.id);
  }

  const files = new Map();
  const renamePins = [];
  for (const [path, f] of open) {
    // Sorted top to bottom. An insertion sits between two lines (end = start - 1), so it collides
    // with a replaced range only when it falls strictly inside it.
    const sorted = f.edits.map((e, i) => ({ e, i })).sort((a, b) => a.e.start - b.e.start || a.e.end - b.e.end || a.i - b.i).map(x => x.e);
    for (let i = 1; i < sorted.length; i++) {
      const a = sorted[i - 1], b = sorted[i];
      if (a.end >= a.start && b.start <= a.end) {
        throw new ApplyError('overlap', `two edits touch the same lines of ${path} (${a.start}–${a.end} and ${b.start}–${b.end})`);
      }
    }
    const blank = () => ({ t: '', cr: f.crlf });
    for (const e of [...sorted].reverse()) {
      const body = e.body.map(t => ({ t, cr: f.crlf }));
      if (body.length) body[0].edit = e;                       // found again after every edit, to report its line
      const fresh = [...Array(e.lead || 0).fill(0).map(blank), ...body, ...Array(e.tail || 0).fill(0).map(blank)];
      f.lines.splice(e.start - 1, e.end - e.start + 1, ...fresh);
      if (!fresh.length) {                                      // a cut: remember the seam
        if (e.start - 1 < f.lines.length) f.lines[e.start - 1].seam = true; else f.seamAtEnd = true;
      }
    }
    // A cut must not leave two blank lines in a row, or a blank line at the end of the file.
    const blankAt = i => i >= 0 && i < f.lines.length && f.lines[i].t.trim() === '';
    for (let i = f.lines.length - 1; i >= 0; i--) {
      if (!f.lines[i].seam) continue;
      const terminal = i === f.lines.length - 1 && f.lines[i].t === '' && f.endsWithNewline;
      if (terminal) { if (i - 1 > 0 && blankAt(i - 1)) f.lines.splice(i - 1, 1); }
      else if (blankAt(i) && i > 0 && blankAt(i - 1)) f.lines.splice(i, 1);
    }
    if (f.seamAtEnd && f.lines.length > 1 && blankAt(f.lines.length - 1)) f.lines.pop();
    f.lines.forEach((l, i) => {
      if (l.edit) l.edit.line = i + 1;
      if (l.pins) for (const sid of l.pins) renamePins.push({ sid, path, line: i + 1 });
    });
    const text = closeFile(f);
    if (text !== f.original) files.set(path, text);
  }

  const pins = [], added = [];
  for (const { path, edit } of marks) {
    if (edit.pin) pins.push({ sid: edit.pin, path, line: edit.line });
    else added.push({ opId: edit.opId, path, line: edit.line });
  }
  for (const p of renamePins) if (!pins.some(x => x.sid === p.sid)) pins.push(p);
  for (const [path, text] of created) { files.set(path, text); added.push({ opId: ops.find(o => o.path === path && o.op === 'add_file').id, path, line: 1 }); }
  return { files, pins, added, removed };
}
