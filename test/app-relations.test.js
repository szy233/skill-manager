import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { importBundle } from '../core/bundle.js';
import { openWorkspace } from '../core/workspace.js';
import { relationsView } from '../app/relations.js';

const bundle = name => importBundle(readFileSync(new URL(`../app/${name}`, import.meta.url), 'utf8'), { today: '2026-01-01' });

test('the family example: note-basics is the base, two lines lead to it, and a line lists who refers to what', () => {
  const v = relationsView(bundle('example-family.json'));
  assert.equal(v.empty, false);
  const role = Object.fromEntries(v.bubbles.map(b => [b.name, b.roleLabel]));
  assert.deepEqual(role, { 'book-notes': '上层', 'note-basics': '基础', 'talk-notes': '上层' });
  assert.ok(v.bubbles.every(b => b.words > 0));
  assert.equal(v.lines.length, 2);
  const book = v.lines.find(l => l.fromName === 'book-notes');
  assert.equal(book.toName, 'note-basics');
  assert.equal(book.both, false);
  assert.match(book.label, /^\d+ 处 · 交给 \d+/);
  const rows = v.details(book.from, book.to);
  assert.equal(rows.length, book.count);
  assert.ok(rows.every(r => r.unit && r.unitWhere.startsWith('book-notes') && r.targetWhere.startsWith('note-basics')));
  assert.deepEqual(v.notes, []);
});

test('partners share one line with both counts; one skill has nothing to show', () => {
  const ws = openWorkspace({ files: new Map([
    ['a/SKILL.md', '---\nname: a\ndescription: d\n---\n# A\n\n1. Ask `b` for the draft.\n2. Ask `b` for the figures.\n3. Ask `b` again.\n'],
    ['b/SKILL.md', '---\nname: b\ndescription: d\n---\n# B\n\n1. Get the numbers from `a`.\n'],
  ]), today: '2026-01-01' });
  const v = relationsView(ws);
  assert.equal(v.lines.length, 1);
  assert.equal(v.lines[0].both, true);
  assert.match(v.lines[0].label, /a → b 3 处 · b → a 1 处/);
  assert.ok(v.notes.some(n => /b 看起来是 a 的基础，却反过来引用了它 1 处/.test(n)), v.notes.join('|'));
  assert.equal(relationsView(bundle('example.json')).empty, true);
});
