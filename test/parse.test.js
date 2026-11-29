import test from 'node:test';
import assert from 'node:assert/strict';
import { parseFile, uncoveredLines } from '../core/parse.js';
import { slug, stripMd, shortLabel, itemLabel } from '../core/markdown.js';
import { collect, byIdOf } from './helpers/tree.js';

const DOC = [
  '# Title', '', 'Intro one.', '', 'Intro two.', '',
  '## Rules', '', '1. **First rule.** Do a thing', '   continued here.', '2. Second rule with `code`.', '',
  '## Table', '', '| A | B |', '|---|---|', '| 1 | 2 |', '',
  '## Solo', '', 'Only paragraph.', '',
  '## Rules', '', '- dup heading item',
].join('\n');

test('labels and slugs match the Python tools', () => {
  assert.equal(slug('S0.5 — Entry probes (cheap)'), 's0-5-entry-probes-cheap');
  assert.equal(slug('**`x`**'), 'x');
  assert.equal(slug('—'), 'x');
  assert.equal(slug('检查 复现锚点'), '检查-复现锚点');
  assert.equal(stripMd('**bold** and `code`'), 'bold and code');
  assert.equal(shortLabel('one two three four five six seven eight'), 'one two three four five six seven…');
  assert.equal(itemLabel('2. Second rule with `code`.'), '2. Second rule with code.');
  assert.equal(itemLabel('1. **First rule.** Do a thing'), '1. First rule');
  assert.equal(itemLabel('- **When.** Once per stage'), 'When');
});

test('a structured file becomes file → sections → units with line spans', () => {
  const { node } = parseFile({ path: 'x/references/doc.md', text: DOC, base: 'x:doc' });
  assert.deepEqual(collect(node).map(n => n.id), ['x:doc', 'x:doc#1', 'x:doc/rules', 'x:doc/rules#1', 'x:doc/rules#2',
                                                  'x:doc/table', 'x:doc/solo', 'x:doc/rules-2']);
  const by = byIdOf(node);
  assert.equal(by['x:doc'].kind, 'file');
  assert.equal(by['x:doc#1'].text, 'Intro one.\n\nIntro two.');
  assert.deepEqual(by['x:doc#1'].span, [3, 5]);
  assert.equal(by['x:doc/rules#1'].kind, 'rule');
  assert.equal(by['x:doc/rules#1'].name, '1. First rule');
  assert.deepEqual(by['x:doc/rules#1'].span, [9, 10]);
  assert.equal(by['x:doc/rules#2'].name, '2. Second rule with code.');
  assert.deepEqual([by['x:doc/table'].kind, by['x:doc/table'].bkind, by['x:doc/table'].span], ['section', 'table', [15, 17]]);
  assert.deepEqual(by['x:doc/solo'].span, [21, 21]);
  assert.equal(by['x:doc/rules-2'].text, '- dup heading item');
  assert.equal(by['x:doc/rules#1'].words, 8);
  assert.deepEqual(uncoveredLines(DOC, node), []);
});

test('every node with text has a span, and only those', () => {
  const { node } = parseFile({ path: 'x/references/doc.md', text: DOC, base: 'x:doc' });
  for (const n of collect(node)) assert.equal(n.text != null, n.span != null, n.id);
});

test('markdown with little structure still parses and loses no line', () => {
  for (const t of ['just text\n\n- item', 'before\n\n# Late title\n\nafter', '##### deep\n\nbody', '', '\n\n',
                   'Title\n=====\n\nbody under a setext heading', '# A\n\n# B\n\ntext']) {
    const r = parseFile({ path: 'x/n.md', text: t, base: 'x:n' });
    assert.equal(r.node.kind, 'file', JSON.stringify(t));
    assert.deepEqual(uncoveredLines(t, r.node), [], JSON.stringify(t));
  }
  assert.equal(parseFile({ path: 'x/n.md', text: 'just text\n\n- item', base: 'x:n' }).node.children.length, 2);
  const deep = parseFile({ path: 'x/n.md', text: '##### deep\n\nbody', base: 'x:n' }).node;
  assert.deepEqual([deep.children[0].kind, deep.children[0].text, deep.children[0].level], ['section', 'body', 5]);
});

test('a fenced block is one unit and its inner # lines are not headings', () => {
  const f = parseFile({ path: 'x/n.md', text: '# T\n\n```\n# not a heading\n```\n', base: 'x:n' }).node;
  assert.equal(f.children.length, 1);
  assert.equal(f.children[0].bkind, 'code');
  assert.deepEqual(f.children[0].span, [3, 5]);
});

test('an expanded markdown fence contributes its own headings', () => {
  const t = '# Template\n\n```markdown\n## Part one\n\n- a\n- b\n\n## Part two\n\ntext\n```\n';
  const f = parseFile({ path: 'x/t.md', text: t, base: 'x:t', expandFences: true }).node;
  assert.deepEqual(collect(f).map(n => n.id), ['x:t', 'x:t/part-one', 'x:t/part-one#1', 'x:t/part-one#2', 'x:t/part-two']);
  assert.deepEqual(byIdOf(f)['x:t/part-one#1'].span, [6, 6]);
  assert.deepEqual(uncoveredLines(t, f), []);
});

test('CRLF text parses to the same units, with no \\r in any text', () => {
  const { node } = parseFile({ path: 'x/c.md', text: '# C\r\n\r\n- one\r\n- two', base: 'x:c' });
  assert.deepEqual(node.children.map(n => n.text), ['- one', '- two']);
  assert.equal(node.name, 'x/c.md'.split('/').pop());
});

test('frontmatter lines are skipped but still counted in line numbers', () => {
  const { node, meta } = parseFile({ path: 'x/SKILL.md', text: '---\nname: x\ndescription: D.\n---\n# X\n\nIntro.\n', base: 'x:skill' });
  assert.equal(meta.description, 'D.');
  assert.deepEqual(node.children[0].span, [7, 7]);
});

test('scripts become one node', () => {
  const py = parseFile({ path: 'x/scripts/a.py', text: '"""Doc string here."""\nprint(1)\n', base: 'x:a' }).node;
  assert.deepEqual([py.kind, py.text, py.words, py.children.length], ['script', 'Doc string here.', 40, 0]);
  const sh = parseFile({ path: 'x/scripts/b.sh', text: 'echo hi\n', base: 'x:b' }).node;
  assert.deepEqual([sh.kind, sh.text, sh.words], ['script', '', 40]);
});
