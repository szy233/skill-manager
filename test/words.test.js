import test from 'node:test';
import assert from 'node:assert/strict';
import { countWords, bodyOf } from '../core/words.js';

test('mixed mode counts each CJK character and each other run', () => {
  assert.equal(countWords('Read `params.md` first'), 3);
  assert.equal(countWords('先读 params.md'), 3);
  assert.equal(countWords('a — b'), 3);
  assert.equal(countWords(''), 0);
});

test('wc mode counts tokens that hold an ASCII printable character', () => {
  assert.equal(countWords('先读 params.md', 'wc'), 1);
  assert.equal(countWords('a — b', 'wc'), 2);
});

test('bodyOf drops a closed frontmatter block only', () => {
  assert.equal(bodyOf('---\nname: x\n---\n# T\n'), '# T\n');
  assert.equal(bodyOf('---\nname: x\n# never closed'), '---\nname: x\n# never closed');
  assert.equal(bodyOf('# plain\n'), '# plain\n');
});
