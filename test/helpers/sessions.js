// Workspaces in known states, for the app tests.
import { openWorkspace } from '../../core/workspace.js';
import { applyChangeSet } from '../../core/apply.js';
import { demoFiles, demoConfig } from './demo.js';
import { csOf, rw } from './cs.js';

export const demo = () => openWorkspace({ files: demoFiles(), config: demoConfig(), today: '2026-01-01' });

/** The demo with one landed change set, one pending one, a binary file and something in the trash. */
export function landedDemo() {
  const files = demoFiles().set('demo/assets/x.bin', new Uint8Array([0, 255, 10, 13]));
  const ws = openWorkspace({ files, config: demoConfig(), today: '2026-01-02',
    changeSets: [csOf([rw('d.skill/steps#2', '2. Brief.'), { op: 'retire', target: 'd.skill/steps#3' }], 'cs1'), csOf([rw('d.skill/steps#1', '1. Read the limits.')], 'cs2')] });
  return applyChangeSet(ws, 'cs1', { decisions: { op1: 'accept', op2: 'accept' }, today: '2026-01-02', entryId: 'h1' });
}

/** One more landing on top: it rewrites a single rule in demo/SKILL.md. */
export function landOneMore(ws) {
  return applyChangeSet(ws, 'cs2', { decisions: { op1: 'accept' }, today: '2026-01-03', entryId: 'h2' });
}
