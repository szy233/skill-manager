// The YAML frontmatter of a SKILL.md, read just far enough to find each key's value and lines.

const strip = line => line.replace(/\r$/, '');

function unquote(v) {
  if (v.length >= 2 && v.startsWith('"') && v.endsWith('"')) {
    try { return JSON.parse(v); } catch { return v.slice(1, -1); }
  }
  if (v.length >= 2 && v.startsWith("'") && v.endsWith("'")) return v.slice(1, -1).replace(/''/g, "'");
  return v;
}

/**
 * Returns { meta, spans, bodyStart }.
 * meta[key] is the value as a string; spans[key] is [firstLine, lastLine] (1-based, inclusive);
 * bodyStart is the number of lines the block takes, 0 when there is no closed block.
 */
export function parseFrontmatter(text) {
  const none = { meta: {}, spans: {}, bodyStart: 0 };
  const lines = text.split('\n').map(strip);
  if (lines[0].startsWith('\ufeff')) lines[0] = lines[0].slice(1);
  if (lines[0].trim() !== '---') return none;
  const end = lines.indexOf('---', 1);
  if (end < 0) return none;

  const meta = {}, spans = {};
  let i = 1;
  while (i < end) {
    const m = /^([A-Za-z0-9_-]+):(?:\s+(.*)|\s*)$/.exec(lines[i]);
    if (!m) { i++; continue; }
    const key = m[1];
    const first = (m[2] || '').trim();
    let j = i + 1;
    while (j < end && (lines[j].trim() === '' || /^\s/.test(lines[j]))) j++;
    let last = j;                                  // exclusive; trim trailing blank lines
    while (last > i + 1 && lines[last - 1].trim() === '') last--;
    const cont = lines.slice(i + 1, last);
    let value;
    if (/^[>|][+-]?$/.test(first)) {
      const indent = Math.min(...cont.filter(l => l.trim()).map(l => l.match(/^\s*/)[0].length), Infinity);
      const body = cont.map(l => l.slice(Number.isFinite(indent) ? indent : 0));
      value = first[0] === '|' ? body.join('\n') : body.join('\n').replace(/\n(?!\n)/g, ' ').replace(/\n+/g, '\n').trim();
    } else if (cont.some(l => l.trim())) {
      value = unquote([first, ...cont.map(l => l.trim())].filter(Boolean).join(' '));   // plain multi-line scalar
    } else {
      value = unquote(first);
    }
    meta[key] = value;
    spans[key] = [i + 1, last];
    i = j;
  }
  return { meta, spans, bodyStart: end + 1 };
}

/** The frontmatter line for a description: always one line, always a valid double-quoted scalar. */
export function descriptionLine(value) {
  return 'description: ' + JSON.stringify(value.trim());
}
