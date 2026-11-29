// The three steps a first-time visitor sees, and the one-screen help behind "帮助".

import { h } from './dom.js';
import { T } from './text.js';

/**
 * The steps. Step one is the only one that works in this version; the others say so.
 * opts: { ready?: string[] suggestions to try, onPick?(text), onDone?() — shows a button that puts the guide away }
 */
export function guide({ ready = [], onPick, onDone } = {}) {
  return h('section', { class: 'guide', 'aria-label': T.guide.title },
    h('h3', {}, T.guide.title),
    h('ol', {}, T.guide.steps.map((step, i) => h('li', { class: i === 0 ? 'now' : 'soon' },
      h('span', { class: 'guide-step' }, step),
      i === 0 ? null : h('span', { class: 'tag guide-soon' }, T.guide.soon),
      i === 0 && ready.length ? h('div', { class: 'guide-ready' },
        h('p', {}, T.guide.tryThese),
        ready.map(text => h('button', { type: 'button', class: 'quiet ready', onclick: () => onPick(text) }, text))) : null))),
    onDone ? h('button', { type: 'button', class: 'link', id: 'guide-done', onclick: onDone }, T.guide.done) : null);
}

const pairs = rows => h('dl', { class: 'help-list' }, rows.map(([term, meaning]) => [h('dt', {}, term), h('dd', {}, meaning)]));

/** Everything "帮助" shows: the steps again, what each zone is for, what each reference label means. */
export function helpContent() {
  return [
    guide(),
    h('h4', {}, T.helpScreen.zonesTitle), pairs(T.helpScreen.zones),
    h('h4', {}, T.helpScreen.refsTitle), pairs(T.helpScreen.refs.map(([type, meaning]) => [T.refs[type].out, meaning])),
  ];
}
