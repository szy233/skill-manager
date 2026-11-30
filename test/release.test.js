import { test } from 'node:test';
import assert from 'node:assert/strict';
import { releasePlan, notesFor } from '../tools/release-plan.mjs';

const changelog = `# 改动记录

## 0.1.1 — 2026-11-30

- one press

## 0.1.0 — 2026-11-30

第一个公开版本。

- map
`;

// Oldest first: each commit that touched package.json, with the version it holds.
const history = [
  { commit: 'aaa', version: '0.2.0' },
  { commit: 'bbb', version: '0.7.0' },
  { commit: 'ccc', version: '0.1.0' },
  { commit: 'ddd', version: '0.1.0' },
  { commit: 'eee', version: '0.1.1' },
];

test('releases each version the changelog names, at the commit that first carried it', () => {
  const plan = releasePlan({ history, changelog, tags: [] });
  assert.deepEqual(plan.map(r => [r.tag, r.commit]), [['v0.1.0', 'ccc'], ['v0.1.1', 'eee']]);
});

test('skips versions that already have a tag', () => {
  const plan = releasePlan({ history, changelog, tags: ['v0.1.0'] });
  assert.deepEqual(plan.map(r => r.tag), ['v0.1.1']);
});

test('a version with no changelog section is not released', () => {
  const plan = releasePlan({ history, changelog, tags: [] });
  assert.ok(!plan.some(r => r.tag === 'v0.2.0' || r.tag === 'v0.7.0'));
});

test('notes are the version\'s own section, without its heading', () => {
  assert.equal(notesFor(changelog, '0.1.1'), '- one press');
  assert.equal(notesFor(changelog, '0.1.0'), '第一个公开版本。\n\n- map');
  assert.equal(notesFor(changelog, '9.9.9'), null);
});

test('a changelog section whose version never reached package.json is not released', () => {
  const plan = releasePlan({ history: history.slice(0, 4), changelog, tags: [] });
  assert.deepEqual(plan.map(r => r.tag), ['v0.1.0']);
});
