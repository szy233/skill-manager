// A workspace too large to send whole: `sections` sections of `rules` rules each.
import { openWorkspace } from '../../core/workspace.js';

export function bigWorkspace({ sections = 50, rules = 100 } = {}) {
  const body = Array.from({ length: sections }, (_, s) =>
    `## Section ${s + 1}\n\n` + Array.from({ length: rules }, (_, r) => `${r + 1}. Rule ${s + 1}.${r + 1} says to do thing ${s * 100 + r} carefully.`).join('\n'));
  return openWorkspace({ files: new Map([['big/SKILL.md', '# Big\n\nIntro.\n\n' + body.join('\n\n') + '\n']]), today: '2026-01-01' });
}
