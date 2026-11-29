// A large skill written the way rule-per-line skills are: a skewed vocabulary, and three units in
// ten are near-copies of an earlier unit with one word changed. Deterministic.
import { openWorkspace } from '../../core/workspace.js';

export function heavyWorkspace(units, words, dupShare = 0.3) {
  let seed = 7;
  const rnd = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
  const vocab = Array.from({ length: 3000 }, (_, i) => 'w' + i.toString(36) + 'abcdefghij'.slice(0, 2 + (i % 7)));
  const word = () => vocab[Math.min(vocab.length - 1, Math.floor(Math.pow(rnd(), 3) * vocab.length))];
  const all = [];
  for (let i = 0; i < units; i++) {
    if (i > 10 && rnd() < dupShare) { const src = all[Math.floor(rnd() * all.length)].split(' '); src[Math.floor(rnd() * src.length)] = word(); all.push(src.join(' ')); }
    else all.push(Array.from({ length: words }, word).join(' ') + '.');
  }
  const out = [];
  for (let i = 0; i < all.length; i++) { if (i % 20 === 0) out.push(`\n## Part ${i / 20 + 1}\n`); out.push(`${(i % 20) + 1}. ${all[i]}`); }
  return openWorkspace({ files: new Map([['heavy/SKILL.md', `---\nname: heavy\ndescription: A skill.\n---\n# heavy\n\n${out.join('\n')}\n`]]), today: '2026-01-01' });
}
