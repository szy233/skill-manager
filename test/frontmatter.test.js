import test from 'node:test';
import assert from 'node:assert/strict';
import { parseFrontmatter, descriptionLine } from '../core/frontmatter.js';

test('a folded description is one value with its line span', () => {
  const fm = parseFrontmatter('---\nname: "x"\ndescription: >-\n  line one\n  line two\n---\n# T');
  assert.deepEqual([fm.meta.name, fm.meta.description, fm.spans.description, fm.bodyStart],
                   ['x', 'line one line two', [3, 5], 6]);
});

test('plain, quoted and literal values', () => {
  assert.equal(parseFrontmatter('---\ndescription: Use when: a, b\n---\n').meta.description, 'Use when: a, b');
  assert.equal(parseFrontmatter('---\ndescription: "say \\"hi\\""\n---\n').meta.description, 'say "hi"');
  assert.equal(parseFrontmatter('---\ndescription: |\n  a\n  b\n---\n').meta.description, 'a\nb');
  assert.equal(parseFrontmatter("---\ndescription: 'it''s'\n---\n").meta.description, "it's");
});

test('no block, or a block that never closes, is no frontmatter', () => {
  assert.deepEqual(parseFrontmatter('# no block').meta, {});
  assert.equal(parseFrontmatter('# no block').bodyStart, 0);
  assert.equal(parseFrontmatter('---\nname: x\n# never closed').bodyStart, 0);
});

test('CRLF frontmatter parses the same', () => {
  const fm = parseFrontmatter('---\r\nname: x\r\ndescription: D.\r\n---\r\n# T\r\n');
  assert.deepEqual([fm.meta.description, fm.spans.description, fm.bodyStart], ['D.', [3, 3], 4]);
});

test('descriptionLine writes a quoted one-line value', () => {
  assert.equal(descriptionLine(' New: text '), 'description: "New: text"');
});
