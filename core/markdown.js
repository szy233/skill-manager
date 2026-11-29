// Markdown, read the way the skill tools read it: headings, list items, tables, code fences, prose.
// A port of tools/parse_skills.py from the private repo; the labels and slugs must stay identical
// to it, because stable IDs are derived from them.

const CJK = '\\u4e00-\\u9fff';
const ITEM = /^([-*]|\d+\.)\s/;
const HEADING = /^(#{1,6})\s+(.*)/;
const PROSE_STOP = /^(#{1,6}\s|([-*]|\d+\.)\s|\||```)/;

export const isHeadingLine = line => HEADING.test(line);
export const isFenceLine = line => line.trimStart().startsWith('```');

const splitWords = s => s.split(/\s+/).filter(Boolean);

export function slug(s, n = 48) {
  s = s.replace(/[`*_]/g, '').toLowerCase();
  s = s.replace(new RegExp(`[^a-z0-9${CJK}]+`, 'gu'), '-').replace(/^-+|-+$/g, '');
  return [...s].slice(0, n).join('').replace(/-+$/, '') || 'x';
}

export function stripMd(s) {
  return s.replace(/\*\*(.+?)\*\*/g, '$1').replace(/`([^`]+)`/g, '$1');
}

export function shortLabel(text, n = 7) {
  let t = stripMd(text).trim();
  t = t.replace(/^([-*]|\d+\.)\s+/, '');
  const ws = splitWords(t);
  return ws.slice(0, n).join(' ') + (ws.length > n ? '…' : '');
}

export function itemLabel(text) {
  const t = text.replace(/^\s*([-*]|\d+\.)\s+/, '');
  const num = /^\s*(\d+)\.\s/.exec(text);
  const pre = num ? `${num[1]}. ` : '';
  const m = /^\*\*(.+?)\*\*/.exec(t);
  if (m) {
    let lab = stripMd(m[1]).replace(/[.:]+$/, '');
    if ([...lab].length > 60) lab = shortLabel(lab, 8);
    return pre + lab;
  }
  return pre + shortLabel(t, 7);
}

/**
 * Split lines into headings and blocks.
 * Returns items shaped { t: 'heading', level, title, line } or { t: 'block', kind, text, start, end },
 * with 1-based inclusive line numbers. `lines` must already have any trailing \r removed.
 */
export function parseBlocks(lines, { expandFences = false } = {}, offset = 0) {
  const out = [];
  const n = lines.length;
  let i = 0;
  while (i < n) {
    const line = lines[i];
    if (isFenceLine(line)) {
      const lang = line.trim().slice(3).trim();
      let j = i + 1;
      while (j < n && !isFenceLine(lines[j])) j++;
      if (expandFences && lang === 'markdown') {
        out.push(...parseBlocks(lines.slice(i + 1, j), {}, offset + i + 1));
      } else {
        const end = Math.min(j + 1, n);
        out.push({ t: 'block', kind: 'code', text: lines.slice(i, j + 1).join('\n'), start: offset + i + 1, end: offset + end });
      }
      i = j + 1;
      continue;
    }
    const h = HEADING.exec(line);
    if (h) {
      out.push({ t: 'heading', level: h[1].length, title: h[2].trim(), line: offset + i + 1 });
      i++;
      continue;
    }
    if (!line.trim() || line.trim() === '---') { i++; continue; }
    if (line.trimStart().startsWith('|')) {
      let j = i;
      while (j < n && lines[j].trimStart().startsWith('|')) j++;
      out.push({ t: 'block', kind: 'table', text: lines.slice(i, j).join('\n'), start: offset + i + 1, end: offset + j });
      i = j;
      continue;
    }
    if (ITEM.test(line)) {
      let j = i + 1;
      while (j < n && lines[j].trim() && !ITEM.test(lines[j]) && !/^(```|#|\|)/.test(lines[j].trimStart())) j++;
      // nested items and continuation lines (indented) belong to this item
      while (j < n && /^( {2}|\t)/.test(lines[j]) && lines[j].trim()) {
        if (isFenceLine(lines[j])) {                 // a closed fence stays whole, blank lines included
          let k = j + 1;
          while (k < n && !isFenceLine(lines[k])) k++;
          if (k < n) { j = k + 1; continue; }
        }
        j++;
      }
      out.push({ t: 'block', kind: 'item', text: lines.slice(i, j).join('\n'), start: offset + i + 1, end: offset + j });
      i = j;
      continue;
    }
    let j = i + 1;
    while (j < n && lines[j].trim() && !PROSE_STOP.test(lines[j])) j++;
    out.push({ t: 'block', kind: 'prose', text: lines.slice(i, j).join('\n'), start: offset + i + 1, end: offset + j });
    i = j;
  }
  return out;
}
