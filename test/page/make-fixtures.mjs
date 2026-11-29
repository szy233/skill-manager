// Write the bundles and archives the browser smoke test loads. Run by smoke.py; output is not committed.
import { mkdir, writeFile } from 'node:fs/promises';
import { openWorkspace, exportBundle } from '../../core/index.js';

const out = new URL('./fixtures/', import.meta.url);
await mkdir(out, { recursive: true });
const bundle = files => exportBundle(openWorkspace({ files: new Map(files), today: '2026-01-01' }), { now: '2026-01-01T00:00:00Z', tool: 'test' });

// Text that tries to run, and a name that tries to break the layout.
const long = 'Averyveryverylongheadingwithnospaces'.repeat(12).slice(0, 400);
await writeFile(new URL('hostile.json', out), bundle([['h/SKILL.md', [
  '# Hostile', '', `## ${long}`, '',
  '- A rule with <img src=x onerror="window.__pwned=1"> inside it.',
  '- <script>window.__pwned=2</script> and <iframe src="https://example.com"></iframe>',
  '- A [bad link](javascript:window.__pwned=3) and a [good one](https://example.com/page).',
  '', '## <img src=x onerror="window.__pwned=4">', '', '- a', '- b', ''].join('\n')]]));

// 5,000 units: 50 sections of 100 rules.
const sections = Array.from({ length: 50 }, (_, s) =>
  `## Section ${s + 1}\n\n` + Array.from({ length: 100 }, (_, r) => `${r + 1}. Rule ${s + 1}.${r + 1} says to do thing ${s * 100 + r} carefully.`).join('\n'));
await writeFile(new URL('big.json', out), bundle([['big/SKILL.md', '# Big\n\nIntro.\n\n' + sections.join('\n\n') + '\n']]));
console.log('fixtures written');
