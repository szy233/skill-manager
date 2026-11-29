// Word counting, in the two ways skills are measured.

const MIXED = /[一-鿿]|[^\s一-鿿]+/gu;
const ASCII_PRINTABLE = /[!-~]/;

/**
 * "mixed": each CJK character is a word, every other run of non-space characters is a word.
 * "wc":    `wc -w` in the C locale — a whitespace-separated token counts when it holds
 *          at least one ASCII printable character.
 */
export function countWords(text, mode = 'mixed') {
  if (!text) return 0;
  if (mode === 'wc') {
    let n = 0;
    for (const token of text.split(/\s+/)) if (ASCII_PRINTABLE.test(token)) n++;
    return n;
  }
  const m = text.match(MIXED);
  return m ? m.length : 0;
}

/** The text below a closed frontmatter block, or the whole text when there is none. */
export function bodyOf(fileText) {
  const lines = fileText.split('\n');
  if (lines[0].replace(/\r$/, '').trim() !== '---') return fileText;
  for (let i = 1; i < lines.length; i++) {
    if (lines[i].replace(/\r$/, '') === '---') return lines.slice(i + 1).join('\n');
  }
  return fileText;
}
