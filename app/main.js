// Boot: open the example at once, then (later tasks) swap in what the person saved.

import { importBundle } from '../core/index.js';
import { isUnit, walk } from '../core/graph.js';
import { createState } from './state.js';
import { T } from './text.js';

const root = document.getElementById('app');
const state = createState({ ws: null, source: 'example' });

function render({ ws }) {
  root.textContent = '';
  if (!ws) return;
  for (const skill of ws.tree.children) {
    let units = 0;
    walk(skill, n => { if (isUnit(n)) units++; });
    const line = document.createElement('p');
    line.dataset.skill = skill.id;
    line.textContent = `${skill.name} · ${T.units(units)}`;
    root.append(line);
  }
}
state.subscribe(render);

try {
  const text = await (await fetch('app/example.json')).text();
  state.set({ ws: importBundle(text), source: 'example' });
} catch (e) {
  root.textContent = T.loadingFailed;
  throw e;
}
