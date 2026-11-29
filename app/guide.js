// The three steps a first-time visitor sees, and the one-screen help behind "帮助".

import { h } from './dom.js';
import { T } from './text.js';

/**
 * The three steps. `step` is the one the person is on (0, 1 or 2); with no step, all are shown alike.
 * opts: { step?, ready?: string[] suggestions to try, onPick?(text), onDone?() — shows a button that puts the guide away }
 */
export function guide({ step = null, ready = [], onPick, onDone } = {}) {
  const state = i => (step === null ? 'plain' : i < step ? 'done' : i === step ? 'now' : 'next');
  return h('section', { class: 'guide', 'aria-label': T.guide.title },
    h('h3', {}, T.guide.title),
    h('ol', {}, T.guide.steps.map((text, i) => h('li', { class: state(i), 'aria-current': state(i) === 'now' ? 'step' : null },
      h('span', { class: 'guide-step' }, text),
      state(i) === 'now' ? h('span', { class: 'guide-hint' }, T.guide.hints[i]) : null,
      i === 0 && step === 0 && ready.length ? h('div', { class: 'guide-ready' },
        h('p', {}, T.guide.tryThese),
        ready.map(r => h('button', { type: 'button', class: 'quiet ready', onclick: () => onPick(r) }, r))) : null))),
    onDone ? h('button', { type: 'button', class: 'link', id: 'guide-done', onclick: onDone }, T.guide.done) : null);
}

const pairs = rows => h('dl', { class: 'help-list' }, rows.map(([term, meaning]) => [h('dt', {}, term), h('dd', {}, meaning)]));

/** Everything "帮助" shows: the steps again, what each zone is for, what each reference label means. */
export function helpContent() {
  return [
    guide(),
    h('h4', {}, T.helpScreen.zonesTitle), pairs(T.helpScreen.zones),
    h('h4', {}, T.helpScreen.shapeTitle), pairs(T.helpScreen.shape),
    h('h4', {}, T.helpScreen.talkTitle), pairs(T.helpScreen.talkOut),
    h('h4', {}, T.helpScreen.betweenTitle), pairs(T.helpScreen.between),
    h('h4', {}, T.helpScreen.appTitle), pairs(T.helpScreen.app),
    h('h4', {}, T.helpScreen.refsTitle), pairs(T.helpScreen.refs.map(([type, meaning]) => [T.refs[type].out, meaning])),
  ];
}
