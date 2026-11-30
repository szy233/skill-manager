// The suggestion box: one place to say, in plain words, what should change.
// Writing one opens its thread (talk.js), where Claude is asked to analyse it.

import { h, fill } from './dom.js';
import { T } from './text.js';

export const MAX_SUGGESTION = 2000;

/** { ok: true, text } with the text trimmed, or { ok: false, code: 'empty' | 'too_long', length? }. */
export function checkSuggestion(raw) {
  const text = String(raw ?? '').trim();
  if (!text) return { ok: false, code: 'empty' };
  const length = [...text].length;                                 // characters as a person counts them
  return length > MAX_SUGGESTION ? { ok: false, code: 'too_long', length } : { ok: true, text };
}

/** A new list with the suggestion on top. `at` is an ISO time. */
export function addSuggestion(list, text, at) {
  const taken = new Set(list.map(s => s.id));
  let id;
  do { id = 's' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7); } while (taken.has(id));
  return [{ id, text, at }, ...list];
}

const two = n => String(n).padStart(2, '0');
function when(at) {
  const d = new Date(at);
  return Number.isNaN(d.getTime()) ? '' : `${d.getMonth() + 1} 月 ${d.getDate()} 日 ${two(d.getHours())}:${two(d.getMinutes())}`;
}

/**
 * Build the box once; call render() when the list changes and setText() to fill the box.
 * onSend(text) receives a checked, trimmed suggestion.
 */
export function createComposer(root, { onSend, onOpen, onForget }) {
  const box = h('textarea', { id: 'suggestion-box', rows: '4', placeholder: T.composer.placeholder, 'aria-label': T.composer.label, 'aria-describedby': 'composer-error' });
  const problem = h('p', { class: 'composer-error', id: 'composer-error', role: 'alert' });
  const send = h('button', { type: 'button', class: 'solid', id: 'send-suggestion', disabled: true }, T.composer.send);
  const list = h('div', { class: 'suggestions' });
  let asking = null;                                   // the suggestion whose delete waits for one more press
  let shown = [];

  function check() {
    const result = checkSuggestion(box.value);
    send.disabled = !result.ok;
    problem.textContent = result.code === 'too_long' ? T.composer.tooLong(result.length.toLocaleString('en-US')) : '';
    return result;
  }
  function submit() {
    const result = check();
    if (!result.ok) return;
    box.value = '';
    check();
    onSend(result.text);
  }
  box.addEventListener('input', check);
  box.addEventListener('keydown', e => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); submit(); } });
  send.addEventListener('click', submit);

  fill(root,
    h('div', { class: 'composer' }, box, problem,
      h('div', { class: 'composer-foot' }, h('span', { class: 'composer-hint' }, T.composer.hint), send)),
    list);

  return {
    setText(text) { box.value = text; check(); box.focus(); },
    /**
     * items: the suggestions, newest first, each with `status` (a key of T.talk.state) and `busy`
     * (being analysed now: it cannot be deleted until that is over).
     */
    render(items) {
      shown = items;
      if (asking && !items.some(s => s.id === asking && !s.busy)) asking = null;
      const again = () => this.render(shown);
      fill(list,
        h('h3', {}, T.composer.listTitle),
        items.length
          ? h('ul', {}, items.map(s => h('li', { class: 'suggestion', dataset: { id: s.id, state: s.status } },
              h('button', { type: 'button', class: 'suggestion-open', onclick: () => onOpen(s.id) },
                h('span', { class: 'suggestion-text' }, s.text)),
              h('div', { class: 'suggestion-foot' },
                h('time', { class: 'suggestion-when', datetime: s.at }, when(s.at)),
                s.ai ? h('span', { class: 'tag suggestion-ai' }, T.shape.aiTag) : null,
                h('span', { class: `tag suggestion-state state-${s.status}` }, T.talk.state[s.status]),
                h('button', { type: 'button', class: 'link suggestion-delete', disabled: s.busy, 'aria-label': T.composer.forgetLabel(s.text.slice(0, 40)),
                  onclick: () => { asking = s.id; again(); } }, T.composer.forget)),
              // One more press, in place: what goes and what stays is said before anything is deleted.
              asking === s.id ? h('div', { class: 'suggestion-confirm', role: 'group' },
                h('p', {}, T.composer.forgetWhat(s.status === 'landed')),
                h('div', { class: 'dialog-actions dialog-actions-start' },
                  h('button', { type: 'button', class: 'quiet cancel-delete', onclick: () => { asking = null; again(); } }, T.composer.forgetCancel),
                  h('button', { type: 'button', class: 'solid confirm-delete', onclick: () => { asking = null; onForget(s.id); } }, T.composer.forgetConfirm))) : null)))
          : h('p', { class: 'suggestions-empty' }, T.composer.empty));
    },
  };
}
