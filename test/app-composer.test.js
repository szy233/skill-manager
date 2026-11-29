import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkSuggestion, addSuggestion, MAX_SUGGESTION } from '../app/composer.js';

test('a suggestion is trimmed and accepted', () => {
  assert.deepEqual(checkSuggestion('  合并两条规则 \n'), { ok: true, text: '合并两条规则' });
});

test('nothing but whitespace is not a suggestion', () => {
  for (const text of ['', '   ', '\n\t　']) assert.deepEqual(checkSuggestion(text), { ok: false, code: 'empty' });
});

test('2,000 characters fit and 2,001 do not, counted after trimming', () => {
  assert.equal(MAX_SUGGESTION, 2000);
  assert.equal(checkSuggestion(' ' + '字'.repeat(2000) + ' ').ok, true);
  assert.deepEqual(checkSuggestion('字'.repeat(2001)), { ok: false, code: 'too_long', length: 2001 });
});

test('length counts characters, not UTF-16 halves', () => {
  assert.equal(checkSuggestion('😀'.repeat(2000)).ok, true);
});

test('a new suggestion goes on top with an id of its own and the time it was written', () => {
  const one = addSuggestion([], 'first', '2026-11-29T10:00:00.000Z');
  const two = addSuggestion(one, 'second', '2026-11-29T10:00:00.000Z');
  assert.deepEqual(two.map(s => s.text), ['second', 'first']);
  assert.equal(two[0].at, '2026-11-29T10:00:00.000Z');
  assert.notEqual(two[0].id, two[1].id);
  assert.match(two[0].id, /^[A-Za-z0-9]+$/);
  assert.equal(one.length, 1, 'the list passed in is left alone');
});
