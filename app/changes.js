// The 改动 zone: one card per op with what code found, the person's decision on each, landing,
// what belongs in memory, and history. Text from the model or the skill is shown as text, or as
// markdown through the same sanitizer the drawer uses.

import { h, fill } from './dom.js';
import { textBlock } from './panel.js';
import { T } from './text.js';

const GLYPH = { rewrite: '改', merge: '并', add: '＋', retire: '删', move: '移', rename_term: '名', add_file: '新' };
const delta = n => (n === null ? null : n > 0 ? `+${n}` : n < 0 ? `−${-n}` : '±0') ;
const path = crumbs => crumbs.map(c => c.name).join(' › ');

/** Wrap the first place `words` occur inside one text node of `root` in <mark>. Words that span markup are left unmarked. */
function markIn(root, words) {
  if (!words) return;
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const at = node.nodeValue.indexOf(words);
    if (at < 0 || (node.parentElement && node.parentElement.tagName === 'MARK')) continue;
    const hit = node.splitText(at);
    hit.splitText(words.length);
    const mark = document.createElement('mark');
    hit.replaceWith(mark);
    mark.append(hit);
    return;
  }
}

function cardNode(card, { locked, canAsk }, actions) {
  const target = card.units[0] || (card.before[0] && card.before[0].id) || (card.where.length ? card.where[card.where.length - 1].id : null);
  const where = card.to ? `${path(card.where)} → ${path(card.to)}` : path(card.where);
  const pick = decision => () => actions.decide(card.id, card.decision === decision ? null : decision);
  const body = [];
  if (card.rename) {
    body.push(h('p', { class: 'op-rename' }, T.changes.rename(card.rename.from, card.rename.to, card.rename.hits.length)));
    body.push(h('ul', { class: 'op-hits' }, card.rename.hits.slice(0, 30).map(hit =>
      h('li', {}, h('button', { type: 'button', class: 'link', onclick: () => actions.reveal(hit.id) }, hit.where || hit.id)))));
  }
  for (const b of card.before) body.push(h('div', { class: 'op-text op-before' }, h('p', { class: 'op-label' }, card.after === null && !card.to ? T.changes.removed : T.changes.before), textBlock(b.text)));
  if (card.after !== null) {
    const after = textBlock(card.after);
    for (const r of card.coverage) markIn(after, r.now);
    body.push(h('div', { class: 'op-text op-after' }, h('p', { class: 'op-label' }, card.op === 'add' ? T.changes.added : T.changes.after), after));
  }
  if (card.whyNew) body.push(h('p', { class: 'op-why-new' }, h('span', { class: 'op-label' }, T.changes.whyNew), card.whyNew));
  if (card.coverage.length) body.push(h('div', { class: 'op-coverage' }, h('p', { class: 'op-label' }, T.changes.coverageTitle),
    h('table', { class: 'coverage' },
      h('thead', {}, h('tr', {}, h('th', { scope: 'col' }, T.changes.coverageSaid), h('th', { scope: 'col' }, T.changes.coverageNow))),
      h('tbody', {}, card.coverage.map(r => h('tr', {}, h('td', {}, h('span', { class: 'coverage-from' }, r.fromTitle), r.said), h('td', {}, r.now)))))));
  if (card.dropped.length) body.push(h('div', { class: 'op-dropped' }, h('p', { class: 'op-label' }, T.changes.droppedTitle),
    h('ul', {}, card.dropped.map(r => h('li', {}, h('span', { class: 'coverage-from' }, r.fromTitle), r.said, h('span', { class: 'dropped-why' }, r.why))))));
  if (card.notes.includes('loosens')) body.push(h('p', { class: 'op-loosens' }, T.changes.loosens));
  if (card.newFile) {
    // A new file, unit by unit: the person can drop any unit but the description, and decides on each repeat.
    const f = card.newFile;
    body.push(h('div', { class: 'newfile' }, h('p', { class: 'op-label' }, T.changes.newFileTitle),
      h('ol', { class: 'newfile-units' }, f.units.map(u => {
        const repeats = u.near.length > 0 && !u.kept;
        return h('li', { class: 'newfile-unit' + (u.fixed ? ' fixed' : '') + (repeats ? ' repeats' : '') + (u.kept ? ' kept' : ''), dataset: { key: u.key } },
          h('div', { class: 'newfile-text' }, textBlock(u.text)),
          u.fixed ? h('p', { class: 'newfile-note' }, T.changes.fixedUnit) : null,
          u.near.length ? h('p', { class: 'newfile-repeat' }, T.changes.repeats(u.near[0].where, u.near[0].ratio), ' ',
            h('button', { type: 'button', class: 'link', onclick: () => actions.reveal(u.near[0].id) }, '↗')) : null,
          u.kept ? h('p', { class: 'newfile-note' }, T.changes.keptNote) : null,
          h('div', { class: 'newfile-actions' },
            repeats ? h('button', { type: 'button', class: 'quiet keep-unit', disabled: locked, onclick: () => actions.keepUnit(card.id, u.key) }, T.changes.keepUnit) : null,
            repeats ? h('button', { type: 'button', class: 'quiet ask-reference', disabled: locked || !canAsk, onclick: () => actions.askReference(u.text, u.near[0].where) }, T.changes.askReference) : null,
            u.fixed ? null : h('button', { type: 'button', class: 'quiet drop-unit', disabled: locked, onclick: () => actions.dropUnit(card.id, u.key) }, T.changes.dropUnit)));
      })),
      f.routes.length ? h('div', { class: 'newfile-routes' }, h('p', { class: 'op-label' }, T.changes.routesTitle),
        h('ul', {}, f.routes.map(r => h('li', {}, h('span', { class: 'route-way' }, r.wayLabel), ' ', r.what,
          r.unitWhere ? h('span', { class: 'route-unit' }, ' · ', r.unitId ? h('button', { type: 'button', class: 'link', onclick: () => actions.reveal(r.unitId) }, r.unitWhere) : r.unitWhere) : null)))) : null));
  }

  return h('li', { class: 'op-card', dataset: { op: card.id, status: card.status, decision: card.decision || '', kind: card.op } },
    h('div', { class: 'op-head' },
      h('span', { class: 'op-kind' }, h('span', { class: 'op-glyph', 'aria-hidden': 'true' }, GLYPH[card.op] || '?'), card.kindLabel),
      where ? h('button', { type: 'button', class: 'link op-where', disabled: !target, onclick: () => target && actions.reveal(target) }, where) : null,
      card.delta === null ? null : h('span', { class: 'op-delta' }, T.changes.words(delta(card.delta)))),
    card.why ? h('p', { class: 'op-why' }, card.why) : null,
    body,
    card.status === 'ok'
      ? h('div', { class: 'op-decide' },
          h('button', { type: 'button', class: 'quiet accept', 'aria-pressed': String(card.decision === 'accept'), disabled: locked, onclick: pick('accept') }, T.changes.accept),
          h('button', { type: 'button', class: 'quiet reject', 'aria-pressed': String(card.decision === 'reject'), disabled: locked, onclick: pick('reject') }, T.changes.reject))
      : h('p', { class: 'op-message' }, card.message));
}

const listOf = (title, items, render) => (items.length ? h('div', { class: 'changes-note' }, h('h4', {}, title), h('ul', {}, items.map(x => h('li', {}, render(x))))) : null);

/**
 * Draw the zone's body.
 * view: { review | null, hint (what to say when there is no list), locked (Claude is working), canAsk (Claude can be called), exportOnly, canExport, exported (this list was exported before), history: [{ id, date, suggestion, count, undone, canUndo }],
 *         skills: [{ id, name, file }] }
 * actions: { reveal(id), decide(opId, decision | null), acceptAll(), land(), exportList(), reanalyse(), findOffsets(label, over), download(skillId), undo(entryId), copy(text, button) }
 */
export function renderChanges(body, view, actions) {
  const keep = body.scrollTop;
  // The zone is rebuilt on every change; the control that had the focus gets it back.
  const active = body.contains(document.activeElement) ? document.activeElement : null;
  const focusKey = active && { id: active.id, op: active.closest('.op-card') ? active.closest('.op-card').dataset.op : null, cls: ['accept', 'reject', 'undo', 'download-skill'].find(c => active.classList.contains(c)) || null };
  const r = view.review;
  const unit = x => h('button', { type: 'button', class: 'link', onclick: () => actions.reveal(x.id) }, x.where ? `${x.where} · ${x.name}` : x.name);
  const parts = [];

  if (r) {
    const undecided = r.ops.some(c => c.status === 'ok' && c.decision === null);
    const moved = r.budgets.filter(b => b.delta || b.blocked);
    parts.push(
      h('p', { class: 'changes-source' }, h('span', { class: 'tag' }, T.changes.source[r.source])),
      r.understanding ? h('p', { class: 'changes-understanding' }, r.understanding) : null,
      r.stale ? h('p', { class: 'changes-stale', role: 'status' }, T.changes.stale(r.stale),
        view.own ? ` ${T.trash.staleOwn}`      // the page's own draft from the trash: there is nothing to ask Claude again
          : h('button', { type: 'button', class: 'link', id: 'reanalyse', disabled: view.locked, onclick: actions.reanalyse }, T.talk.again)) : null,
      r.handoff ? h('p', { class: 'changes-handoff' }, T.changes.handoff) : null,
      moved.length ? h('ul', { class: 'changes-budgets' }, moved.map(b => h('li', { dataset: { state: b.state } },
        h('span', { class: 'budget-label' }, b.label), h('span', {}, T.changes.budget(b.before.toLocaleString('en-US'), b.after.toLocaleString('en-US'), b.cap.toLocaleString('en-US'))),
        b.blocked ? h('span', { class: 'budget-flag' }, T.budgetFlag.over) : null))) : null,
      listOf(T.changes.ripple, r.ripple, unit),
      listOf(T.changes.invalid, r.invalid, id => id),
      listOf(T.changes.check, r.check, unit),
      listOf(T.changes.blocked, r.blocked, b => [b.id ? h('button', { type: 'button', class: 'link', onclick: () => actions.reveal(b.id) }, b.where) : h('span', {}, b.where), b.why ? `：${b.why}` : '']),
      listOf(T.changes.remaining, r.remaining, x => x),
      r.ops.length
        ? [undecided ? h('button', { type: 'button', class: 'quiet', id: 'accept-all', disabled: view.locked, onclick: actions.acceptAll }, T.changes.acceptAll) : null,
           h('ol', { class: 'op-list' }, r.ops.map(c => cardNode(c, view, actions)))]
        : h('p', { class: 'changes-empty' }, T.changes.noOps),
      r.memory.length ? h('section', { class: 'memory' },
        h('h3', {}, T.changes.memoryTitle), h('p', { class: 'memory-note' }, T.changes.memoryNote),
        h('ul', {}, r.memory.map(m => h('li', {},
          h('p', { class: 'memory-text' }, m.text), m.why ? h('p', { class: 'memory-why' }, m.why) : null,
          h('button', { type: 'button', class: 'link', onclick: e => actions.copy(m.text, e.currentTarget) }, T.changes.copy))))) : null,
      h('div', { class: 'land-bar' },
        view.exportOnly
          ? [h('button', { type: 'button', class: 'solid', id: 'export-list', disabled: view.locked || !view.canExport, onclick: actions.exportList }, view.exported ? T.changes.exportAgain : T.changes.exportList),
             h('p', { class: 'land-note' }, T.changes.exportNote)]
          : [h('button', { type: 'button', class: 'solid', id: 'land', disabled: view.locked || !r.canLand, onclick: e => { e.currentTarget.disabled = true; actions.land(); } }, T.changes.land(r.accepted)),
             r.blockers.length ? h('ul', { class: 'blockers' }, r.blockers.map(b => h('li', {}, b))) : null,
             view.own ? null : r.overs.map(o => h('button', { type: 'button', class: 'quiet find-offsets', disabled: view.locked || !view.canAsk, onclick: () => actions.findOffsets(o.label, o.over) }, T.changes.findOffsets))]));
  } else {
    parts.push(h('p', { class: 'changes-empty' }, view.hint || T.changes.noDraft));
  }

  if (view.history.length) {
    parts.push(
      view.skills.length ? h('section', { class: 'take' }, h('h3', {}, T.changes.takeTitle),
        h('div', { class: 'take-row' }, view.skills.map(s => [
          h('button', { type: 'button', class: 'quiet download-skill', dataset: { skill: s.id }, onclick: () => actions.download(s.id) }, T.changes.download(s.file)),
          s.companions && s.companions.length ? h('button', { type: 'button', class: 'quiet download-set', dataset: { skill: s.id }, onclick: () => actions.downloadSet(s.id) }, T.changes.downloadSet(s.companions.map(c => c.name).join('、'))) : null])),
        h('p', { class: 'land-note' }, T.changes.takeNote),
        view.skills.some(s => s.companions && s.companions.length) ? h('p', { class: 'land-note' }, T.changes.setNote) : null) : null,
      h('section', { class: 'history' }, h('h3', {}, T.changes.historyTitle),
        view.tally ? h('p', { class: 'history-tally' }, T.changes.tally(view.tally.human.landed, view.tally.ai.landed)) : null,
        h('ol', {}, view.history.map(e => h('li', { class: 'history-entry', dataset: { entry: e.id, undone: String(Boolean(e.undone)) } },
          h('p', { class: 'history-what' }, e.suggestion || T.changes.noSuggestion),
          h('p', { class: 'history-meta' }, T.changes.entry(e.date, e.count), e.undone ? h('span', { class: 'tag' }, T.changes.undone(e.undone)) : null,
            e.canUndo ? h('button', { type: 'button', class: 'link undo', disabled: view.locked, onclick: () => actions.undo(e.id) }, T.changes.undo) : null)))),
        view.trash && view.trash.length ? h('div', { class: 'trash' },
          h('button', { type: 'button', class: 'link', id: 'trash-toggle', 'aria-expanded': String(Boolean(view.trashOpen)), onclick: actions.toggleTrash }, T.trash.title(view.trash.length)),
          view.trashOpen ? [h('p', { class: 'trash-note' }, T.trash.note),
            h('ul', {}, view.trash.map(t => h('li', { class: 'trash-item', dataset: { key: t.key } },
              h('p', { class: 'trash-text' }, t.text),
              h('p', { class: 'trash-meta' }, T.trash.removedBy(t.date, t.suggestion)),
              t.canRestore
                ? h('button', { type: 'button', class: 'quiet restore', disabled: view.locked, onclick: () => actions.restore(t.key) }, T.trash.restore)
                : [h('p', { class: 'trash-meta' }, T.trash.fileGone), h('button', { type: 'button', class: 'link', onclick: e => actions.copy(t.text, e.currentTarget) }, T.changes.copy)])))] : null) : null));
  }
  fill(body, parts);
  body.scrollTop = keep;
  if (focusKey) {
    const again = focusKey.id ? body.querySelector('#' + CSS.escape(focusKey.id))
      : focusKey.op && focusKey.cls ? body.querySelector(`.op-card[data-op="${CSS.escape(focusKey.op)}"] .${focusKey.cls}`)
      : focusKey.cls ? body.querySelector('.' + focusKey.cls) : null;
    if (again && !again.disabled) again.focus({ preventScroll: true });
  }
}
