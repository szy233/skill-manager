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
  if (turn.error) return h('li', { class: 'turn turn-error' }, h('p', { class: 'turn-text' }, T.talk.errors[turn.error] || T.talk.errors.failed));
  const dropped = turn.dropped ? T.talk.dropped(turn.dropped.extra, turn.dropped.long) : null;
  return h('li', { class: 'turn turn-claude' },
    h('p', { class: 'turn-who' }, 'Claude', turn.via === 'conversation' ? h('span', { class: 'tag turn-via' }, T.handoff.via) : null),
    h('p', { class: 'turn-text' }, turn.text || (turn.csId ? T.talk.noWords : T.talk.nothing)),
    turn.ask && turn.ask.length ? h('div', { class: 'turn-asks' }, h('p', {}, T.talk.asks), h('ul', {}, turn.ask.map(q => h('li', {}, q)))) : null,
    dropped ? h('p', { class: 'turn-note' }, dropped) : null);
}

/**
 * Build the thread view once. render(view) redraws it; progress(chars) updates the running line
 * without a redraw, so typing in the follow-up box is never interrupted.
 * view: { thread, status, running, busy (another suggestion is being analysed), canCall, stale }   — thread null hides the view.
 *   handoff: null (this thread cannot be handed off) | { state: null | { at, answered }, panel: null | { saved, filename, mode, text (null: too large to paste) , problem } }
 * actions: { back(), analyse(), send(text) → false when it could not be sent, stop(), drop(), setTier(tier),
 *            handOff(), handoffMode(mode), copyHandoff(text, button), companion(),
 *            openTake(), takeAnswer(text) → true when it was taken, takeAnswerFile(file) }
 */
export function createTalk(root, actions) {
  const followup = h('textarea', { id: 'followup', rows: '3', placeholder: T.talk.followupHint, 'aria-label': T.talk.followup });
  const sendButton = h('button', { type: 'button', class: 'solid', id: 'send-followup', disabled: true, onclick: () => submit() }, T.talk.send);
  const progressLine = h('span', {});
  // Built once, so that what is pasted survives a redraw.
  const pasteBox = h('textarea', { id: 'paste-answer', rows: '4', placeholder: T.handoff.pasteHint, 'aria-label': T.handoff.paste });
  const takePasted = h('button', { type: 'button', class: 'quiet', id: 'take-pasted', disabled: true, onclick: () => { if (actions.takeAnswer(pasteBox.value)) { pasteBox.value = ''; takePasted.disabled = true; } } }, T.handoff.takePasted);
  pasteBox.addEventListener('input', () => { takePasted.disabled = !pasteBox.value.trim(); });
  let current = null;                                  // thread id on screen
  let waiting = false;                                 // another suggestion is being analysed
  const fresh = () => { sendButton.disabled = waiting || !followup.value.trim(); };
  function submit() {
    const text = followup.value.trim();
    if (!text || sendButton.disabled) return;
    if (actions.send(text.slice(0, 2000)) === false) return;           // not sent: what was typed stays
    followup.value = ''; fresh();
  }
  followup.addEventListener('input', fresh);
  followup.addEventListener('keydown', e => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); submit(); } });

  return {
    progress(chars) { progressLine.textContent = chars ? T.talk.written(chars.toLocaleString('en-US')) : ''; },
    render(view) {
      root.hidden = !view.thread;
      if (!view.thread) { current = null; fill(root); return; }
      const { thread, status, running, canCall, busy } = view;
      const last = thread.turns[thread.turns.length - 1];
      const failed = last.role === 'assistant' && Boolean(last.error);
      waiting = Boolean(busy); fresh();
      if (current !== thread.id) { current = thread.id; followup.value = ''; fresh(); progressLine.textContent = ''; pasteBox.value = ''; takePasted.disabled = true; }
      const hadFocus = document.activeElement === followup;
      const answered = thread.turns.some(t => t.role === 'assistant' && !t.error);
      const closed = thread.state !== 'open';
      const tier = h('select', { id: 'tier', 'aria-label': T.talk.tier, onchange: e => actions.setTier(e.target.value) },
        h('option', { value: 'default' }, T.talk.tierDefault), h('option', { value: 'complex' }, T.talk.tierComplex));
      tier.value = thread.tier;
      tier.disabled = Boolean(running || busy);
      const busyLine = busy ? h('p', { class: 'talk-busy', role: 'status' }, T.talk.busy) : null;

      let controls;
      if (closed) controls = h('p', { class: 'talk-closed' }, T.talk.closed[thread.state] || '');
      else if (!canCall) controls = h('p', { class: 'talk-nosample' }, T.talk.noSample);
      else if (running) controls = h('div', { class: 'talk-progress', role: 'status' },
        h('span', {}, T.talk.working), progressLine, h('button', { type: 'button', class: 'quiet', id: 'stop', onclick: actions.stop }, T.talk.stop));
      else if (thread.restores && !answered) controls = h('p', { class: 'talk-restore' }, T.trash.threadNote);   // the page's own draft: nothing to ask Claude
      else if (!answered || view.stale) controls = h('div', { class: 'talk-start' },
        h('div', { class: 'talk-row' }, h('button', { type: 'button', class: 'solid', id: 'analyse', disabled: busy, onclick: actions.analyse }, view.stale ? T.talk.again : failed ? T.talk.retry : T.talk.analyse), tier),
        busyLine, answered ? null : h('p', { class: 'talk-consent' }, thread.kind === 'tidy' ? T.shape.tidyConsent : T.talk.consent));
      else controls = h('div', { class: 'talk-followup' },
        failed ? h('button', { type: 'button', class: 'solid', id: 'analyse', disabled: busy, onclick: actions.analyse }, T.talk.retry) : null,
        followup, h('div', { class: 'talk-row' }, tier, sendButton), busyLine);

      // Handing the suggestion to a conversation: a way that calls nothing here.
      const when = at => { const d = new Date(at); return Number.isNaN(d.getTime()) ? '' : d.toLocaleString('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' }); };
      const ho = view.handoff && !running ? view.handoff : null;
      const handoffRow = ho ? h('div', { class: 'talk-handoff' },
        h('button', { type: 'button', class: 'quiet', id: 'hand-off', title: T.handoff.buttonHint, onclick: actions.handOff }, ho.state ? T.handoff.again : T.handoff.button),
        ho.state ? h('button', { type: 'button', class: 'quiet', id: 'take-answer', onclick: actions.openTake }, T.handoff.take) : null,
        ho.state ? h('span', { class: 'handoff-state' }, (ho.state.answered ? T.handoff.answered : T.handoff.state)(when(ho.state.at))) : null) : null;
      let panel = null;
      if (ho && ho.panel) {
        const p = ho.panel;
        const box = h('textarea', { id: 'handoff-text', readonly: true, rows: p.mode === 'skill' ? '3' : '8', 'aria-label': T.handoff.copy });
        box.value = p.text || '';
        const mode = (id, value, label) => h('button', { type: 'button', class: 'quiet', id, 'aria-pressed': String(p.mode === value), onclick: () => actions.handoffMode(value) }, label);
        const out = p.kind === 'take' ? [] : [
          h('p', { class: 'handoff-saved' }, p.saved === 'saved' ? T.handoff.saved(p.filename) : T.handoff.notSaved),
          h('div', { class: 'handoff-modes', role: 'group' }, mode('mode-skill', 'skill', T.handoff.modeSkill), mode('mode-plain', 'plain', T.handoff.modePlain)),
          p.text === null ? h('p', { class: 'handoff-toolarge' }, T.handoff.tooLarge)
            : [box, h('button', { type: 'button', class: 'quiet', id: 'copy-handoff', onclick: e => actions.copyHandoff(p.text, e.currentTarget) }, T.handoff.copy)],
          h('p', { class: 'handoff-holds' }, T.handoff.holds),
          h('p', { class: 'handoff-companion' },
            h('button', { type: 'button', class: 'link', id: 'download-companion', onclick: actions.companion }, T.handoff.companion), ' ', T.handoff.companionHint)];
        const file = h('input', { type: 'file', id: 'answer-file', accept: '.json,.txt,application/json,text/plain', 'aria-label': T.handoff.takeFile,
          onchange: e => { const f = e.currentTarget.files && e.currentTarget.files[0]; e.currentTarget.value = ''; if (f) actions.takeAnswerFile(f); } });
        panel = h('section', { class: 'handoff-panel', 'aria-label': T.handoff.title }, out,
          h('h4', { class: 'handoff-take-title' }, T.handoff.take),
          h('p', {}, T.handoff.takeHint),
          h('label', { class: 'handoff-file' }, h('span', { class: 'handoff-file-face' }, T.handoff.takeFile), file),
          pasteBox, takePasted,
          p.problem ? h('p', { class: 'handoff-problem', role: 'alert' }, p.problem) : null);
      }

      fill(root,
        h('div', { class: 'thread-head' },
          h('button', { type: 'button', class: 'link', id: 'thread-back', onclick: actions.back }, T.talk.back),
          h('span', { class: 'tag thread-state' }, T.talk.state[status])),
        h('ol', { class: 'turns', 'aria-live': 'polite' }, thread.turns.map(turnNode)),
        controls, handoffRow, panel,
        closed ? null : h('button', { type: 'button', class: 'link', id: 'drop-thread', disabled: Boolean(running || busy), onclick: actions.drop }, T.talk.drop));
      root.dataset.thread = thread.id;
      root.dataset.state = status;
      if (hadFocus && followup.isConnected) followup.focus();
      const list = root.querySelector('.turns');
      if (list && list.lastElementChild) list.lastElementChild.scrollIntoView({ block: 'nearest' });
    },
  };
}
