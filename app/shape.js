// What the page offers about a skill's shape, beside the person's own suggestions:
// the strip of findings (AI 候选). Everything here is drawn from data; nothing calls Claude.

import { h, fill } from './dom.js';
import { T } from './text.js';

/**
 * The strip of findings under the suggestion list.
 * view: { total (open findings), open (strip expanded), partial (the skill was too large to compare in full), list: [{ id, note, units: [{ id, label }] }] (at most three), busy }
 * actions: { toggle(), reveal(unitId), take(candidateId), dismiss(candidateId) }
 */
export function renderCandidates(root, view, actions) {
  if (!view.total) { fill(root); root.hidden = true; return; }
  root.hidden = false;
  fill(root,
    h('button', { type: 'button', class: 'link', id: 'candidates-toggle', 'aria-expanded': String(view.open), onclick: actions.toggle }, T.shape.found(view.total)),
    view.open ? h('div', { class: 'candidates-body' },
      h('p', { class: 'candidates-note' }, T.shape.note, view.partial ? ` ${T.shape.partial}` : null),
      h('ul', {}, view.list.map(c => h('li', { class: 'candidate', dataset: { id: c.id, units: c.units.map(u => u.id).join(' ') } },
        h('p', { class: 'candidate-text' }, c.note),
        h('div', { class: 'candidate-units' }, c.units.slice(0, 6).map(u =>
          h('button', { type: 'button', class: 'link candidate-unit', onclick: () => actions.reveal(u.id) }, u.label)),
          c.units.length > 6 ? h('span', {}, T.shape.moreUnits(c.units.length - 6)) : null),
        h('div', { class: 'candidate-actions' },
          h('button', { type: 'button', class: 'quiet candidate-open', disabled: view.busy, onclick: () => actions.take(c.id) }, T.shape.take),
          h('button', { type: 'button', class: 'link candidate-dismiss', onclick: () => actions.dismiss(c.id) }, T.shape.dismiss)))))) : null);
}
