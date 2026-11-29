// The small workspace most kernel tests run on. Three files, each ending in one newline.

const SKILL = `---
name: demo
description: Demo skill.
---
# Demo

Intro.

## Fixed

1. Never do X.

## Steps

1. Read \`references/limits.md\` first.
2. Keep it short.
3. Third step, not a shortcut.
`;

const LIMITS = `# Limits

- Max items: 5.
- Max words: 100 (see rule 2).
`;

const LOG = `# Log

- entry one
`;

export function demoFiles() {
  return new Map([
    ['demo/SKILL.md', SKILL],
    ['demo/references/limits.md', LIMITS],
    ['demo/references/log.md', LOG],
  ]);
}
