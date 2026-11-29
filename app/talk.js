// The 对话 zone once a suggestion is open: the turns, what Claude asked, and the way to answer.
// Everything Claude or the person wrote is set as text, never as markup.

import { h, fill } from './dom.js';
import { T } from './text.js';

const two = n => String(n).padStart(2, '0');
function when(at) {
  const d = new Date(at);
  return Number.isNaN(d.getTime()) ? '' : `${two(d.getHours())}:${two(d.getMinutes())}`;
}

function turnNode(turn) {
  if (turn.role === 'user') return h('li', { class: 'turn turn-user' }, h('p', { class: 'turn-text' }, turn.text), h('time', { class: 'turn-when', datetime: turn.at }, when(turn.at)));
  if (turn.error) return h('li', { class: 'turn turn-error', role: 'alert' }, h('p', { class: 'turn-text' }, T.talk.errors[turn.error] || T.talk.errors.failed));
  const dropped = turn.dropped ? T.talk.dropped(turn.dropped.extra, turn.dropped.long) : null;
  return h('li', { class: 'turn turn-claude' },
    h('p', { class: 'turn-who' }, 'Claude'),
    h('p', { class: 'turn-text' }, turn.text || T.talk.noWords),
    turn.ask && turn.ask.length ? h('div', { class: 'turn-asks' }, h('p', {}, T.talk.asks), h('ul', {}, turn.ask.map(q => h('li', {}, q)))) : null,
    dropped ? h('p', { class: 'turn-note' }, dropped) : null);
}

/**
 * Build the thread view once. render(view) redraws it; progress(chars) updates the running line
 * without a redraw, so typing in the follow-up box is never interrupted.
 * view: { thread, status, running, canCall, stale }   — thread null hides the view.
 * actions: { back(), analyse(), send(text), stop(), drop(), setTier(tier) }
 */
export function createTalk(root, actions) {
  const followup = h('textarea', { id: 'followup', rows: '3', placeholder: T.talk.followupHint, 'aria-label': T.talk.followup });
  const sendButton = h('button', { type: 'button', class: 'solid', id: 'send-followup', disabled: true, onclick: () => submit() }, T.talk.send);
  const progressLine = h('span', {});
  let current = null;                                  // thread id on screen
  const fresh = () => { sendButton.disabled = !followup.value.trim(); };
  function submit() {
    const text = followup.value.trim();
    if (!text || sendButton.disabled) return;
    followup.value = ''; fresh();
    actions.send(text.slice(0, 2000));
  }
  followup.addEventListener('input', fresh);
  followup.addEventListener('keydown', e => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); submit(); } });

  return {
    progress(chars) { progressLine.textContent = chars ? T.talk.written(chars.toLocaleString('en-US')) : ''; },
    render(view) {
      root.hidden = !view.thread;
      if (!view.thread) { current = null; fill(root); return; }
      const { thread, status, running, canCall } = view;
      if (current !== thread.id) { current = thread.id; followup.value = ''; fresh(); progressLine.textContent = ''; }
      const hadFocus = document.activeElement === followup;
      const answered = thread.turns.some(t => t.role === 'assistant' && !t.error);
      const closed = thread.state !== 'open';
      const tier = h('select', { id: 'tier', 'aria-label': T.talk.tier, onchange: e => actions.setTier(e.target.value) },
        h('option', { value: 'default' }, T.talk.tierDefault), h('option', { value: 'complex' }, T.talk.tierComplex));
      tier.value = thread.tier;
      tier.disabled = Boolean(running);

      let controls;
      if (closed) controls = h('p', { class: 'talk-closed' }, T.talk.closed[thread.state] || '');
      else if (!canCall) controls = h('p', { class: 'talk-nosample' }, T.talk.noSample);
      else if (running) controls = h('div', { class: 'talk-progress', role: 'status' },
        h('span', {}, T.talk.working), progressLine, h('button', { type: 'button', class: 'quiet', id: 'stop', onclick: actions.stop }, T.talk.stop));
      else if (!answered || view.stale) controls = h('div', { class: 'talk-start' },
        h('div', { class: 'talk-row' }, h('button', { type: 'button', class: 'solid', id: 'analyse', onclick: actions.analyse }, view.stale ? T.talk.again : T.talk.analyse), tier),
        answered ? null : h('p', { class: 'talk-consent' }, T.talk.consent));
      else controls = h('div', { class: 'talk-followup' }, followup,
        h('div', { class: 'talk-row' }, tier, sendButton));

      fill(root,
        h('div', { class: 'thread-head' },
          h('button', { type: 'button', class: 'link', id: 'thread-back', onclick: actions.back }, T.talk.back),
          h('span', { class: 'tag thread-state' }, T.talk.state[status])),
        h('ol', { class: 'turns' }, thread.turns.map(turnNode)),
        controls,
        closed ? null : h('button', { type: 'button', class: 'link', id: 'drop-thread', disabled: Boolean(running), onclick: actions.drop }, T.talk.drop));
      root.dataset.thread = thread.id;
      root.dataset.state = status;
      if (hadFocus && followup.isConnected) followup.focus();
      const list = root.querySelector('.turns');
      if (list && list.lastElementChild) list.lastElementChild.scrollIntoView({ block: 'nearest' });
    },
  };
}
