import test from 'node:test';
import assert from 'node:assert/strict';
import { REF_GROUPS, card, placeFiles, outline, outlineIndex, skillOf, budgetBars, search, summary } from '../app/viewmodel.js';
import { openWorkspace } from '../core/workspace.js';
import { readDir } from '../core/node/fs.js';
import { demo } from './helpers/sessions.js';

const ws = demo();

test('the six reference groups, in display order, each with a label for both directions', () => {
  assert.deepEqual(REF_GROUPS.map(g => [g.type, g.out, g.in]), [
    ['read', '要先读', '先读它的'], ['number', '数字来自', '用它的数字'], ['constraint', '受它约束', '被它约束的'],
    ['handoff', '交给', '交给它的'], ['artifact', '产物', null], ['mention', '提到', '提到它的']]);
});

test('a card names the unit, where it sits, and its references grouped by purpose', () => {
  const c = card(ws, 'd.limits#2');
  assert.deepEqual([c.title, c.kindLabel, c.layerLabel, c.guarded, c.crumbs.map(x => x.name)], ['Max words: 100 (see rule 2).', '规则', '可改', true, ['demo', 'limits.md']]);
  assert.equal(c.text, '- Max words: 100 (see rule 2).');
  assert.deepEqual(c.out, [{ type: 'constraint', label: '受它约束', items: [{ id: 'd.skill/steps#2', name: '2. Keep it short.', where: 'demo · Steps' }] }]);
  assert.deepEqual(c.in, []);
  assert.deepEqual(card(ws, 'd.skill/steps#2').in, [{ type: 'constraint', label: '被它约束的', items: [{ id: 'd.limits#2', name: 'Max words: 100 (see rule 2).', where: 'demo · limits.md' }] }]);
  assert.deepEqual(card(ws, 'd.skill/steps#1').out, [{ type: 'number', label: '数字来自', items: [{ id: 'd.limits', name: 'limits.md', where: 'demo' }] }]);
});

test('layers, containers and unknown ids', () => {
  assert.equal(card(ws, 'd.skill/fixed').layerLabel, '受保护');
  assert.equal(card(ws, 'd.log#1').layerLabel, '记录');
  const steps = card(ws, 'd.skill/steps');
  assert.deepEqual([steps.kindLabel, steps.text, steps.words, steps.children.map(x => x.id)], ['小节', null, 14, ['d.skill/steps#1', 'd.skill/steps#2', 'd.skill/steps#3']]);
  assert.equal(card(ws, 'd.skill#description').kindLabel, '触发描述');
  assert.equal(card(ws, 'nope'), null);
  assert.equal(card(ws, 'root'), null);
});

test('an artifact reference is an item with no target', async () => {
  const ex = openWorkspace({ files: new Map([...(await readDir('examples'))].filter(([path]) => path.startsWith('reading-notes/'))), today: 't' });
  const out = card(ex, 'reading-notes.skill/steps#8').out;
  assert.deepEqual(out, [{ type: 'artifact', label: '产物', items: [{ id: null, name: 'NOTES.md', where: '' }] }]);
});

test('reference files sit under the section that first points at them', () => {
  assert.deepEqual([...placeFiles(ws)], [['d.limits', 'd.skill/steps'], ['d.log', 'd']]);
  const o = outline(ws, 'd');
  assert.deepEqual([o.id, o.name, o.kind], ['d', 'demo', 'skill']);
  assert.deepEqual(o.children.map(n => n.id), ['d.skill#description', 'd.skill#1', 'd.skill/fixed', 'd.skill/steps', 'd.log']);
  const steps = o.children[3];
  assert.deepEqual(steps.children.map(n => n.id), ['d.skill/steps#1', 'd.skill/steps#2', 'd.skill/steps#3', 'd.limits']);
  assert.deepEqual([steps.size, steps.hasText, steps.children[0].hasText, steps.children[3].size], [25, false, true, 11]);
  assert.equal(outline(ws, 'nope'), null);
});

test('budget bars, search and the summary', () => {
  assert.deepEqual(budgetBars(ws).map(b => [b.key, b.label, b.now, b.cap, b.state]), [['skill', 'SKILL.md', 25, 27, 'ok']]);
  // a skill just loaded sits at 1/1.1 of its default cap, which must not already read as "near"
  const states = cap => budgetBars({ budgets: [{ key: 'k', label: 'k', now: 100, cap }] })[0].state;
  assert.deepEqual([states(110), states(105), states(100), states(99)], ['ok', 'near', 'near', 'over']);
  assert.ok(Math.abs(budgetBars(ws)[0].ratio - 25 / 27) < 1e-9);
  assert.deepEqual(search(ws, 'SHORT').map(h => h.id), ['d.skill/steps#2', 'd.skill/steps#3']);
  assert.deepEqual(search(ws, 'max words')[0], { id: 'd.limits#2', name: 'Max words: 100 (see rule 2).', where: 'demo · limits.md', snippet: '- Max words: 100 (see rule 2).' });
  assert.deepEqual(search(ws, 's'), []);
  assert.deepEqual(search(ws, 'zzzz'), []);
  assert.deepEqual(summary(ws), { skills: [{ id: 'd', name: 'demo', units: 9, words: 35 }], governed: false });
});

test('names are data: a hostile heading comes back as the same string', () => {
  const evil = openWorkspace({ files: new Map([['s/SKILL.md', '# S\n\n## <img src=x onerror=alert(1)>\n\n- a\n- b\n']]), today: 't' });
  assert.equal(outline(evil, 's').children[0].name, '<img src=x onerror=alert(1)>');
  assert.equal(card(evil, outline(evil, 's').children[0].id).title, '<img src=x onerror=alert(1)>');
});

test('the outline index knows where each node is drawn; skillOf names the skill', () => {
  const index = outlineIndex(outline(ws, 'd'));
  assert.deepEqual([index.get('d.limits').parentId, index.get('d.limits#1').parentId, index.get('d').parentId], ['d.skill/steps', 'd.limits', null]);
  assert.deepEqual([skillOf(ws, 'd.limits#2'), skillOf(ws, 'd'), skillOf(ws, 'nope')], ['d', 'd', null]);
});
