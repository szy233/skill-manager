import test from 'node:test';
import assert from 'node:assert/strict';
import { exportBundle, importBundle, BundleError } from '../core/bundle.js';
import { applyChangeSet } from '../core/apply.js';
import { openWorkspace } from '../core/workspace.js';
import { demoFiles, demoConfig } from './helpers/demo.js';
import { csOf, rw } from './helpers/cs.js';

function landedWorkspace() {
  const files = demoFiles().set('demo/assets/x.bin', new Uint8Array([0, 255, 10, 13]));
  const cs = csOf([rw('d.skill/steps#2', '2. Brief.'), { op: 'retire', target: 'd.skill/steps#3' }], 'cs1');
  const pending = csOf([rw('d.skill/steps#1', '1. Read the limits.')], 'cs2');
  const ws = openWorkspace({ files, config: demoConfig(), today: '2026-01-02', changeSets: [cs, pending] });
  return applyChangeSet(ws, 'cs1', { decisions: { op1: 'accept', op2: 'accept' }, today: '2026-01-02', entryId: 'h1' });
}

test('a bundle carries the whole workspace and opens to the same one', () => {
  const ws = landedWorkspace();
  const text = exportBundle(ws, { now: '2026-01-02T00:00:00Z', tool: '0.1.0' });
  const again = importBundle(text, { today: '2026-01-02' });
  assert.deepEqual([...again.files], [...ws.files]);
  assert.ok(again.files.get('demo/assets/x.bin') instanceof Uint8Array);
  assert.deepEqual([again.registry, again.changeSets, again.history, again.trash, again.config],
                   [ws.registry, ws.changeSets, ws.history, ws.trash, ws.config]);
  assert.deepEqual([...again.byId.keys()], [...ws.byId.keys()]);
  assert.deepEqual(again.bindReport.new, []);
  assert.deepEqual(again.budgets, ws.budgets);
});

test('the bundle is plain JSON with a format tag', () => {
  const b = JSON.parse(exportBundle(landedWorkspace(), { now: '2026-01-02T00:00:00Z', tool: '0.1.0' }));
  assert.deepEqual([b.format, b.exported, b.tool], ['skill-bubble/bundle@1', '2026-01-02T00:00:00Z', '0.1.0']);
  assert.deepEqual(Object.keys(b.files['demo/SKILL.md']), ['text']);
  assert.deepEqual(b.files['demo/assets/x.bin'], { base64: 'AP8KDQ==' });
});

test('text that is not a bundle is refused; unknown fields are ignored', () => {
  assert.throws(() => importBundle('{"format":"other"}', { today: 't' }), BundleError);
  assert.throws(() => importBundle('not json', { today: 't' }), BundleError);
  assert.throws(() => importBundle('{"format":"skill-bubble/bundle@1","files":"x"}', { today: 't' }), BundleError);
  const b = JSON.parse(exportBundle(landedWorkspace(), { now: 'n', tool: 't' }));
  b.future = { anything: 1 };
  assert.equal(importBundle(JSON.stringify(b), { today: '2026-01-02' }).files.size, 4);
});

test('a bundle with only files opens with defaults', () => {
  const ws = importBundle(JSON.stringify({ format: 'skill-bubble/bundle@1', files: { 's/SKILL.md': { text: '# S\n\n- a\n' } } }), { today: 't' });
  assert.deepEqual([ws.changeSets, ws.history, ws.trash, ws.config.landing], [[], [], [], 'direct']);
  assert.ok(ws.byId.has('s.skill#1'));
});
