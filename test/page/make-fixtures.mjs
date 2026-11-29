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

// Archives for the "bring your own skill" checks.
const { default: JSZip } = await import('jszip');
const zip = async (name, entries) => {
  const z = new JSZip();
  for (const [path, text] of entries) z.file(path, text);
  await writeFile(new URL(name, out), await z.generateAsync({ type: 'uint8array' }));
};
await zip('two-skills.zip', [
  ['pack/alpha/SKILL.md', '---\nname: alpha\ndescription: First of two.\n---\n# Alpha\n\n## Rules\n\n- Read `references/a.md` first.\n- Then hand over to `beta`.\n'],
  ['pack/alpha/references/a.md', '# A\n\n- One.\n- Two.\n'],
  ['pack/beta/SKILL.md', '---\nname: beta\ndescription: Second of two.\n---\n# Beta\n\n## Rules\n\n- Finish what `alpha` started.\n'],
  ['pack/notes-to-self.md', 'not part of any skill'],
]);
await zip('not-a-skill.zip', [['notes/skill.md', '# lower-case name\n'], ['notes/other.md', 'x']]);
await zip('second.skill', [['gamma/SKILL.md', '---\nname: gamma\ndescription: Another one.\n---\n# Gamma\n\n- Only rule.\n']]);
await mkdir(new URL('folder/delta/references/', out), { recursive: true });
await writeFile(new URL('folder/delta/SKILL.md', out), '---\nname: delta\ndescription: From a folder.\n---\n# Delta\n\n- See `references/d.md`.\n');
await writeFile(new URL('folder/delta/references/d.md', out), '# D\n\n- Detail.\n');

// Scripted replies for the conversation checks, shared with the Node tests.
const replies = await import('../helpers/replies.js');
await writeFile(new URL('replies.json', out), JSON.stringify(Object.fromEntries(Object.entries(replies).filter(([, v]) => typeof v === 'object'))));

// The example as its owner might govern it: export only, with the numbers file guarded.
const { readDir } = await import('../../core/node/fs.js');
const { fileURLToPath } = await import('node:url');
const exampleFiles = new Map([...(await readDir(fileURLToPath(new URL('../../examples', import.meta.url))))].filter(([path]) => path.startsWith('reading-notes/')));
const governed = openWorkspace({ files: exampleFiles, today: '2026-01-01', config: {
  landing: 'export', guarded: ['^reading-notes/references/limits\\.md$'],
  budgets: [{ key: 'rn', label: 'reading-notes', match: '^reading-notes/', cap: 876 }] } });
await writeFile(new URL('governed.json', out), exportBundle(governed, { now: '2026-01-01T00:00:00Z', tool: 'test' }));

// The repetitive example, to open in place of the first one.
const { copyFile } = await import('node:fs/promises');
await copyFile(new URL('../../app/example-repetitive.json', import.meta.url), new URL('repetitive.json', out));
// The three-skill example, likewise.
await copyFile(new URL('../../app/example-family.json', import.meta.url), new URL('family.json', out));

// A large skill with real near-copies: more comparing than one pass allows (the result is partial).
{
  const { heavyWorkspace } = await import('../helpers/heavy.js');
  const { exportBundle } = await import('../../core/bundle.js');
  await writeFile(new URL('heavy.json', out), exportBundle(heavyWorkspace(2000, 120), { now: '2026-01-01T00:00:00Z', tool: 'test' }));
}
