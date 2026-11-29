import test from 'node:test';
import assert from 'node:assert/strict';
import { ratio } from '../core/similarity.js';

test('ratio agrees with difflib.SequenceMatcher', () => {
  assert.equal(ratio('abcd', 'bcde'), 0.75);
  assert.equal(ratio('', ''), 1);
  assert.equal(ratio('abc', 'xyz'), 0);
  assert.ok(Math.abs(ratio('the quick brown fox', 'the quick red fox') - 0.8333333333333334) < 1e-12);
});
