import test from 'node:test';
import assert from 'node:assert/strict';
import { defaultConfig, normalizeConfig, ConfigError } from '../core/config.js';
import { normalizeFiles, buildGraph, measureBudgets, walk } from '../core/graph.js';
import { countWords, bodyOf } from '../core/words.js';
import { demoFiles } from './helpers/demo.js';

const governed = () => normalizeConfig({
  skills: { demo: { short: 'd' } }, records: ['log.md'],
  protected: [{ skill: 'demo', file: 'SKILL.md', heading: 'Fixed' }], guarded: ['^demo/references/limits\\.md$'],
});

test('the demo SKILL.md body is 25 words in wc mode', () => {
  assert.equal(countWords(bodyOf(demoFiles().get('demo/SKILL.md')), 'wc'), 25);
});

test('defaultConfig gives one skill and one budget with ten percent of room', () => {
  const files = demoFiles();
  const cfg = defaultConfig(files);
  assert.deepEqual(cfg.skills, { demo: { short: 'demo' } });
  assert.equal(cfg.budgets.length, 1);
  assert.equal(cfg.budgets[0].cap, Math.ceil(measureBudgets(files, cfg)[0].now * 1.1));
  assert.deepEqual([cfg.landing, cfg.count], ['direct', 'mixed']);
  assert.deepEqual(normalizeConfig(cfg), cfg);
});

test('buildGraph: skill → description, intro, sections, files', () => {
  const g = buildGraph(demoFiles(), governed());
  assert.deepEqual(g.tree.children.map(n => n.id), ['d']);
  assert.deepEqual(g.byPid.get('d').children.map(n => n.id),
    ['d:skill#description', 'd:skill#1', 'd:skill/fixed', 'd:skill/steps', 'd:limits', 'd:log']);
  assert.deepEqual([g.byPid.get('d').kind, g.byPid.get('d').name, g.byPid.get('d').file], ['skill', 'demo', 'demo/SKILL.md']);
  const desc = g.byPid.get('d:skill#description');
  assert.deepEqual([desc.text, desc.bkind, desc.span, desc.kind], ['Demo skill.', 'frontmatter', [3, 3], 'block']);
  assert.deepEqual(g.byPid.get('d:skill/steps').children.map(n => n.id), ['d:skill/steps#1', 'd:skill/steps#2', 'd:skill/steps#3']);
});

test('layers and guarded flags come from the config', () => {
  const g = buildGraph(demoFiles(), governed());
  assert.equal(g.byPid.get('d:skill/fixed').layer, 'protected');
  assert.equal(g.byPid.get('d:skill/steps').layer, 'open');
  assert.equal(g.byPid.get('d:log#1').layer, 'record');
  assert.equal(g.byPid.get('d:log').layer, 'record');
  assert.equal(g.byPid.get('d:limits#1').guarded, true);
  assert.equal(g.byPid.get('d:skill/steps#1').guarded, false);
  walk(g.tree, n => { if (n.kind !== 'root') assert.ok(['open', 'record', 'protected'].includes(n.layer), n.id); });
});

test('a protected heading covers everything below it', () => {
  const files = new Map([['s/SKILL.md', '# S\n\n## Fixed layer (owner only)\n\n### Part\n\n1. a\n2. b\n\n## Open\n\n- c\n- d\n']]);
  const g = buildGraph(files, normalizeConfig({ protected: [{ skill: 's', file: 'SKILL.md', heading: 'Fixed layer' }] }));
  assert.equal(g.byPid.get('s:skill/fixed-layer-owner-only/part#2').layer, 'protected');
  assert.equal(g.byPid.get('s:skill/open#1').layer, 'open');
});

test('a SKILL.md at the root is moved into a folder named after the skill', () => {
  const rootOnly = normalizeFiles(new Map([['SKILL.md', '---\nname: My Skill\n---\n# T\n'], ['references/a.md', '# A\n']]));
  assert.deepEqual([...rootOnly.keys()], ['my-skill/SKILL.md', 'my-skill/references/a.md']);
  const g = buildGraph(rootOnly, defaultConfig(rootOnly));
  assert.ok(g.byPid.has('my-skill'));
  assert.equal(g.byPid.has('my-skill:skill#description'), false);
  const same = demoFiles();
  assert.deepEqual([...normalizeFiles(same)], [...same]);
});

test('two files with the same stem get different IDs', () => {
  const two = new Map([['s/SKILL.md', '# S\n'], ['s/references/a.md', '# A\n\nx\n'], ['s/scripts/a.py', '"""A."""\n'], ['s/references/skill.md', '# K\n\ny\n']]);
  const g = buildGraph(two, defaultConfig(two));
  assert.ok(g.byPid.has('s:a') && g.byPid.has('s:a~py') && g.byPid.has('s:skill~md'));
});

test('files that are not text get no node; two skills sit side by side', () => {
  const files = new Map([['a/SKILL.md', '# A\n\ntext\n'], ['a/assets/x.bin', new Uint8Array([0, 255])], ['b/SKILL.md', '# B\n\ntext\n'], ['notes.txt', 'outside any skill']]);
  const g = buildGraph(files, defaultConfig(files));
  assert.deepEqual(g.tree.children.map(n => n.id), ['a', 'b']);
  assert.deepEqual(g.byPid.get('a').children.map(n => n.id), ['a:skill#1']);
});

test('measureBudgets counts the body of every matching text file', () => {
  const cfg = normalizeConfig({ count: 'wc', budgets: [{ key: 'skill', label: 'SKILL.md', cap: 27, match: '^demo/SKILL\\.md$' },
                                                         { key: 'refs', label: 'refs', cap: 100, match: '^demo/references/' }] });
  assert.deepEqual(measureBudgets(demoFiles(), cfg), [{ key: 'skill', label: 'SKILL.md', cap: 27, now: 25 }, { key: 'refs', label: 'refs', cap: 100, now: 18 }]);
});

test('normalizeConfig rejects wrong types and bad patterns, naming the field', () => {
  assert.throws(() => normalizeConfig({ budgets: [{ key: 'k', cap: 'ten', match: '.' }] }), e => e instanceof ConfigError && /budgets/.test(e.message));
  assert.throws(() => normalizeConfig({ guarded: ['('] }), e => e instanceof ConfigError && /guarded/.test(e.message));
  assert.throws(() => normalizeConfig({ landing: 'maybe' }), ConfigError);
  assert.throws(() => normalizeConfig({ records: 'log.md' }), ConfigError);
  assert.throws(() => normalizeConfig('nope'), ConfigError);
});
