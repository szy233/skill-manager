import test from 'node:test';
import assert from 'node:assert/strict';
import { readDir } from '../core/node/fs.js';
import { openWorkspace, validate, applyChangeSet, undo, normalizeChangeSet, walk } from '../core/index.js';
import { uncoveredLines } from '../core/parse.js';

const open = async (extra = {}) => openWorkspace({ files: new Map([...(await readDir('examples'))].filter(([path]) => path.startsWith('reading-notes/'))), today: '2026-01-01', ...extra });

test('the example skill opens with no config and nothing unresolved', async () => {
  const ex = await open();
  assert.deepEqual(Object.keys(ex.config.skills), ['reading-notes']);
  assert.deepEqual(ex.refStats.unresolved, []);
  assert.ok([...ex.files.keys()].filter(p => p.startsWith('reading-notes/references/')).length >= 3);
  const total = ex.budgets[0].now;
  assert.ok(total >= 500 && total <= 1200, `the example is ${total} words`);
  assert.equal(ex.budgets[0].cap, Math.ceil(total * 1.1));
});

test('the example shows each kind of reference a one-skill workspace can have', async () => {
  const ex = await open();
  const refs = [...ex.byId.values()].flatMap(n => n.refs || []);
  for (const t of ['read', 'number', 'artifact', 'mention']) assert.ok(refs.some(r => r.type === t), t);
  assert.ok(refs.some(r => r.via === 'section'), 'a § reference');
});

test('its description is a folded scalar read as one line, and every line belongs to a unit', async () => {
  const ex = await open();
  const desc = ex.byId.get('reading-notes.skill#description');
  assert.ok(desc.span[1] > desc.span[0]);
  assert.equal(desc.text.includes('\n'), false);
  walk(ex.tree, n => {
    if ((n.kind === 'file' || n.kind === 'skill') && n.file.endsWith('.md')) assert.deepEqual(uncoveredLines(ex.files.get(n.file), n), [], n.file);
  });
});

test('a suggestion can be validated, landed and undone on the example', async () => {
  const first = await open();
  const rule = [...first.byId.values()].find(n => n.kind === 'rule' && n.file.endsWith('SKILL.md'));
  const cs = normalizeChangeSet({ ops: [{ op: 'rewrite', target: rule.id, new_text: rule.text + ' Keep it to one sentence.', why: 'test' }] },
                                { id: 'cs1', source: 'human', suggestion: 'shorter', created: '2026-01-01T00:00:00Z' });
  const ws = await open({ changeSets: [cs] });
  assert.equal(validate(ws, cs).canLand, true);
  const landed = applyChangeSet(ws, 'cs1', { decisions: { op1: 'accept' }, today: '2026-01-02', entryId: 'h1' });
  assert.ok(landed.byId.get(rule.id).text.endsWith('Keep it to one sentence.'));
  const back = undo(landed, 'h1', { today: '2026-01-02' });
  for (const [p, t] of ws.files) assert.deepEqual(back.files.get(p), t, p);
});

// ---- P6: the three-skill example ----
test('the family example: one base skill, two that rely on it, nothing repeated between them', async () => {
  const { readFileSync } = await import('node:fs');
  const { importBundle } = await import('../core/bundle.js');
  const { skillRelations } = await import('../core/relations.js');
  const { findSignals } = await import('../core/signals.js');
  const ws = importBundle(readFileSync(new URL('../app/example-family.json', import.meta.url), 'utf8'), { today: '2026-01-01' });
  const r = skillRelations(ws);
  assert.deepEqual(Object.fromEntries(r.skills.map(s => [s.name, s.role])), { 'book-notes': 'upper', 'note-basics': 'base', 'talk-notes': 'upper' });
  assert.deepEqual(r.signals, []);
  assert.deepEqual(findSignals(ws).similar, [], 'the two upper skills repeat nothing of the base');
  assert.equal(ws.budgets.length, 3);
  assert.ok(ws.budgets.every(b => b.now < b.cap));
});
