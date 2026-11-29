import test from 'node:test';
import assert from 'node:assert/strict';
import { sha1Hex } from '../core/sha1.js';

test('sha1Hex matches known digests, UTF-8 included', () => {
  assert.equal(sha1Hex('abc'), 'a9993e364706816aba3e25717850c26c9cd0d89d');
  assert.equal(sha1Hex(''), 'da39a3ee5e6b4b0d3255bfef95601890afd80709');
  assert.equal(sha1Hex('中文'), '7be2d2d20c106eee0836c9bc2b939890a78e8fb3');
});

test('sha1Hex handles input longer than one block', () => {
  assert.equal(sha1Hex('a'.repeat(1000)), '291e9a6c66994949b57ba5e650361e98fc36b1ba');
});
