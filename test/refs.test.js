import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeConfig } from '../core/config.js';
import { buildGraph } from '../core/graph.js';
import { resolveRefs } from '../core/refs.js';

const LOOP = `# Loop

## Principles

1. One.
2. Two.
3. Three.
4. Four.
5. Five, with parts (a) and (b).

## Steps

1. Read \`references/scoring-guide.md\`.
2. Reproduce one number within the tolerance (\`params.md\`).
3. Every instrument passes principle 5(b).
4. Run the gate, then \`adviser\` builds the spine.
5. Run receipts go to RECEIPTS.md.
6. Candidates are scored as in \`scoring-guide.md\` §2.
7. Nothing here explains \`missing.md\`.
8. See \`references/scoring-guide.md\` and again \`scoring-guide.md\`; details in \`adviser/references/craft.md\`.
`;
const RUBRIC = `# Scoring guide

This file, \`scoring-guide.md\`, scores candidates.

## 1. Openings

- An opening is a question.

## 2. Scoring

- Score each candidate from 1 to 5.
`;
const files = () => new Map([
  ['loop/SKILL.md', LOOP],
  ['loop/references/scoring-guide.md', RUBRIC],
  ['loop/references/params.md', '# Params\n\n- Tolerance: 2 points.\n'],
  ['adviser/SKILL.md', '# Adviser\n\nBuilds the spine after `loop` hands over. Numbers come from `loop/references/params.md`.\n'],
  ['adviser/references/craft.md', '# Craft\n\n- Write plainly.\n'],
]);
const BASE = { artifacts: ['RECEIPTS.md'], ruleRefs: [{ pattern: '\\bprinciple\\s+(\\d)', skill: 'loop', heading: 'Principles', type: 'constraint' }] };

function build(extra = {}) {
  const config = normalizeConfig({ ...BASE, ...extra });
  const g = buildGraph(files(), config);
  const stats = resolveRefs(g.tree, config);
  return { ...g, stats, t: id => (g.byPid.get(id).refs || []).map(r => [r.to, r.type, r.via]) };
}

test('each kind of reference in the spec resolves and gets its type', () => {
  const { t } = build();
  assert.deepEqual(t('loop:skill/steps#1'), [['loop:scoring-guide', 'read', 'file']]);
  assert.deepEqual(t('loop:skill/steps#2'), [['loop:params', 'number', 'file']]);
  assert.deepEqual(t('loop:skill/steps#3'), [['loop:skill/principles#5', 'constraint', 'rule']]);
  assert.deepEqual(t('loop:skill/steps#4'), [['adviser', 'handoff', 'skill']]);
  assert.deepEqual(t('loop:skill/steps#5'), [[null, 'artifact', 'artifact']]);
  assert.deepEqual(t('loop:skill/steps#6'), [['loop:scoring-guide/2-scoring', 'mention', 'section']]);
});

test('targets know who refers to them', () => {
  const { byPid } = build();
  assert.deepEqual(byPid.get('loop:skill/principles#5').refsIn, ['loop:skill/steps#3']);
  assert.deepEqual(byPid.get('adviser').refsIn, ['loop:skill/steps#4']);
  assert.deepEqual(byPid.get('loop:params').refsIn, ['adviser:skill#1', 'loop:skill/steps#2']);
});

test('a unit that names its own file has no reference; unresolved names are reported', () => {
  const { byPid, stats } = build();
  assert.equal(byPid.get('loop:scoring-guide#1').refs, undefined);
  assert.deepEqual(stats.unresolved, ['missing.md']);
  assert.equal(byPid.get('loop:skill/steps#7').refs, undefined);
});

test('duplicates collapse, and a path with a folder reaches the other skill', () => {
  const { t } = build();
  assert.deepEqual(t('loop:skill/steps#8'), [['loop:scoring-guide', 'read', 'file'], ['adviser:craft', 'mention', 'file']]);
  assert.deepEqual(t('adviser:skill#1'), [['loop', 'handoff', 'skill'], ['loop:params', 'number', 'file']]);
});

test('an upper-case name that resolves to nothing is an artifact even when not declared', () => {
  const { t } = build({ artifacts: [] });
  assert.deepEqual(t('loop:skill/steps#5'), [[null, 'artifact', 'artifact']]);
});

test('a refRules entry overrides the built-in typing', () => {
  const { byPid } = build({ refRules: [{ pattern: 'tolerance', type: 'constraint' }] });
  assert.equal(byPid.get('loop:skill/steps#2').refs[0].type, 'constraint');
});

test('a rule number with no such item points at the section', () => {
  const f = files();
  f.set('loop/SKILL.md', LOOP.replace('passes principle 5(b)', 'passes principle 9'));
  const config = normalizeConfig(BASE);
  const g = buildGraph(f, config);
  resolveRefs(g.tree, config);
  assert.deepEqual(g.byPid.get('loop:skill/steps#3').refs.map(r => r.to), ['loop:skill/principles']);
});

test('a long unbroken run of letters, such as an inline image, is scanned in linear time', () => {
  const run = n => 'A'.repeat(n);
  const time = text => {
    const g = buildGraph(new Map([['s/SKILL.md', '# S\n\n## Steps\n\n1. See `notes.md`. ' + text + '\n'], ['s/notes.md', '# N\n']]), normalizeConfig({}));
    const t0 = performance.now(); resolveRefs(g.tree, normalizeConfig({})); return performance.now() - t0;
  };
  time(run(1000));
  const image = '![x](data:image/png;base64,' + 'iVBORw0KGgo/AAAA+NSUhEUgAA'.repeat(8000) + ')';   // 208 KB with / and + inside
  assert.ok(time(run(200000)) < 400, 'a 200,000-letter run');
  assert.ok(time(image) < 400, 'a 200 KB base64 image');
});
