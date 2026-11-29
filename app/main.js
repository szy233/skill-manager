// Boot and wiring: one state, and views that redraw from it.

import { importBundle, openWorkspace } from '../core/index.js';
import { createState } from './state.js';
import { renderBar, renderNotices, openDialog, closeDialog } from './chrome.js';
import { readEntries } from './intake.js';
import { entriesFromFiles, entriesFromDrop } from './files.js';
import { connect, createSaver, idbBackend } from './persist.js';
import { createComposer, addSuggestion } from './composer.js';
import { createTalk } from './talk.js';
import { runTurn } from './analysis.js';
import { newThread, addUserTurn, addAssistantTurn, threadStatus, withoutDraft, draftOf } from './threads.js';
import { guide, helpContent } from './guide.js';
import { createMap } from './map.js';
import { renderPanel } from './panel.js';
import { h, fill } from './dom.js';
import { card, outline, outlineIndex, search, skillOf } from './viewmodel.js';
import { T } from './text.js';

const el = id => document.getElementById(id);
const state = createState({
  ws: null, source: 'example', suggestions: [], threads: [], guideDone: false,          // the session: what is saved
  notices: [], skillId: null, focusId: null, openId: null,                              // what is on screen
  threadId: null, running: null, canCall: false,                                         // the open thread; { threadId } while Claude works
});

// ---------- actions ----------
/** Show a node wherever it is: switch to its skill, focus the bubble that holds it, open its card. */
function reveal(id) {
  const { ws } = state.get();
  const skillId = skillOf(ws, id);
  if (!skillId) return;
  const entry = outlineIndex(outline(ws, skillId)).get(id);
  if (!entry) return;
  state.set({ skillId, focusId: entry.node.children.length ? id : entry.parentId || id, openId: id });
}
const actions = {
  onSwitch: () => openSwitcher(),
  onHelp: () => openDialog({ title: T.help, content: [...helpContent(), h('div', { class: 'dialog-actions' }, h('button', { type: 'button', class: 'quiet', onclick: closeDialog }, T.switcher.close))] }),
  focus: id => state.set({ focusId: id }),
  open: id => state.set({ openId: id }),
  close: () => state.set({ openId: null }),
  reveal,
};

// ---------- the map and its tools ----------
const map = createMap(el('map'), { onFocus: actions.focus, onOpen: actions.open });
const kindLabel = n => T.kind[n.kind === 'block' ? n.bkind : n.kind] || '';
const outlines = new WeakMap();                 // workspace → Map<skill id, outline>
function outlineFor(ws, skillId) {
  if (!outlines.has(ws)) outlines.set(ws, new Map());
  const cache = outlines.get(ws);
  if (!cache.has(skillId)) cache.set(skillId, outline(ws, skillId));
  return cache.get(skillId);
}

const searchBox = h('input', { type: 'search', id: 'map-search', placeholder: T.map.search, 'aria-label': T.map.search, autocomplete: 'off' });
const searchResults = h('div', { id: 'search-results', class: 'search-results', hidden: true });
const upButton = h('button', { type: 'button', class: 'quiet', id: 'map-up', onclick: () => { const up = map.parentOf(state.get().focusId); if (up) actions.focus(up); } }, T.map.up);
const skillTabs = h('div', { class: 'tabs', id: 'skill-tabs', role: 'group', hidden: true });
fill(el('map-tools'),
  skillTabs,
  h('div', { class: 'search' }, searchBox, searchResults),
  upButton,
  h('div', { class: 'zoom', role: 'group', 'aria-label': '缩放' },
    h('button', { type: 'button', class: 'quiet', 'aria-label': T.map.zoomOut, onclick: () => map.zoomBy(0.8) }, '−'),
    h('button', { type: 'button', class: 'quiet', 'aria-label': T.map.fit, onclick: () => map.fit() }, T.map.fit),
    h('button', { type: 'button', class: 'quiet', 'aria-label': T.map.zoomIn, onclick: () => map.zoomBy(1.25) }, '+')));

function runSearch() {
  const hits = search(state.get().ws, searchBox.value);
  searchResults.hidden = searchBox.value.trim().length < 2;
  fill(searchResults, hits.length
    ? hits.map(hit => h('button', { type: 'button', class: 'search-hit', onclick: () => { searchBox.value = ''; searchResults.hidden = true; reveal(hit.id); } },
        h('span', { class: 'ref-name' }, hit.name), h('span', { class: 'ref-where' }, hit.where)))
    : h('p', { class: 'search-none' }, T.map.noResults));
}
searchBox.addEventListener('input', runSearch);
searchBox.addEventListener('keydown', e => { if (e.key === 'Escape') { searchBox.value = ''; searchResults.hidden = true; } });
document.addEventListener('keydown', e => { if (e.key === 'Escape' && state.get().openId && document.activeElement !== searchBox) actions.close(); });
new ResizeObserver(() => map.resize()).observe(el('map-wrap'));

// ---------- the talk zone: the guide, the suggestion box and list, or one suggestion's thread ----------
const guideSlot = h('div', { class: 'guide-slot' });
const composerRoot = h('div', { class: 'composer-root' });
const threadRoot = h('section', { class: 'thread', id: 'thread', hidden: true, 'aria-label': T.talk.followup });
fill(el('talk'), guideSlot, composerRoot, threadRoot);

const threadOf = (s, id) => s.threads.find(t => t.id === id) || null;
const putThread = (threads, thread) => (threads.some(t => t.id === thread.id) ? threads.map(t => (t.id === thread.id ? thread : t)) : [thread, ...threads]);
/** Open a suggestion's thread, making it on first use (suggestions saved by an earlier version have none). */
function openThread(suggestionId) {
  const s = state.get();
  const suggestion = s.suggestions.find(x => x.id === suggestionId);
  if (!suggestion) return;
  const existing = s.threads.find(t => t.suggestionId === suggestionId);
  if (existing) { state.set({ threadId: existing.id }); return; }
  const thread = newThread(suggestion);
  state.set({ threads: [thread, ...s.threads], threadId: thread.id });
  persist();
}

const composer = createComposer(composerRoot, {
  onSend(text) {
    const suggestions = addSuggestion(state.get().suggestions, text, new Date().toISOString());
    state.set({ suggestions });
    openThread(suggestions[0].id);
  },
  onOpen: openThread,
});
composer.render([]);

let sample = null, abortTurn = null;
/** Ask Claude for the open thread's next turn. `text`, when given, is what the person just wrote. */
async function analyse(text) {
  const s = state.get();
  let thread = threadOf(s, s.threadId);
  if (!thread || s.running || thread.state !== 'open' || !sample) return;
  const at = new Date().toISOString();
  const lastSaid = [...thread.turns].reverse().find(t => !t.error);
  if (text) thread = addUserTurn(thread, text, at);
  else if (lastSaid && lastSaid.role === 'assistant') thread = addUserTurn(thread, T.talk.reanalyse, at);
  const abort = new AbortController();
  abortTurn = () => abort.abort();
  state.set({ threads: putThread(s.threads, thread), running: { threadId: thread.id } });
  talk.progress(0);
  const result = await runTurn({ sample, ws: s.ws, thread, signal: abort.signal, onProgress: p => talk.progress(p.chars) });
  abortTurn = null;
  const now = state.get();
  if (!threadOf(now, thread.id)) { state.set({ running: null }); return; }               // the workspace was replaced: the thread is gone
  if (now.ws !== result.base) {
    state.set({ running: null, threads: putThread(now.threads, addAssistantTurn(thread, { text: '', at: new Date().toISOString(), error: 'outdated' })) });
  } else {
    state.set({ running: null, ws: result.ws, threads: putThread(now.threads, result.thread) });
  }
  persist();
}

const talk = createTalk(threadRoot, {
  back: () => state.set({ threadId: null }),
  analyse: () => analyse(null),
  send: text => analyse(text),
  stop: () => { if (abortTurn) abortTurn(); },
  setTier(tier) {
    const s = state.get(), thread = threadOf(s, s.threadId);
    if (thread) { state.set({ threads: putThread(s.threads, { ...thread, tier: tier === 'complex' ? 'complex' : 'default' }) }); persist(); }
  },
  drop() {
    const s = state.get(), thread = threadOf(s, s.threadId);
    if (!thread || s.running) return;
    state.set({ ws: withoutDraft(s.ws, thread), threads: putThread(s.threads, { ...thread, state: 'dropped', csId: null, decisions: {} }), threadId: null });
    persist();
  },
});

/** Which of the guide's three steps the person is on. */
function guideStep(s) {
  if (s.ws.history.length || s.threads.some(t => t.state === 'landed' || t.state === 'exported')) return 2;
  return s.threads.some(t => t.state === 'open' && draftOf(t, s.ws)) ? 1 : 0;
}

// ---------- redraw on change ----------
state.subscribe((next, prev) => {
  if (next.notices !== prev.notices) renderNotices(el('notices'), next.notices);
  if (!next.ws) return;
  const talkChanged = ['suggestions', 'threads', 'threadId', 'running', 'canCall', 'ws', 'guideDone', 'source'].some(k => next[k] !== prev[k]);
  if (talkChanged) {
    const statusOf = suggestion => { const t = next.threads.find(x => x.suggestionId === suggestion.id); return t ? threadStatus(t, next.ws) : 'new'; };
    composer.render(next.suggestions.map(x => ({ ...x, status: statusOf(x) })));
    const thread = threadOf(next, next.threadId);
    composerRoot.hidden = Boolean(thread);
    talk.render({ thread, status: thread ? threadStatus(thread, next.ws) : null, running: Boolean(next.running && thread && next.running.threadId === thread.id), canCall: next.canCall, stale: false });
    fill(guideSlot, next.guideDone ? null : guide({
      step: guideStep(next),
      ready: next.source === 'example' && !thread ? T.guide.ready : [],
      onPick: text => composer.setText(text),
      onDone: () => { state.set({ guideDone: true }); persist(); },
    }));
  }
  if (next.ws !== prev.ws) {
    renderBar(el('bar'), next.ws, actions);
    const skills = next.ws.tree.children;
    skillTabs.hidden = skills.length < 2;
    fill(skillTabs, skills.map(s => h('button', { type: 'button', class: 'tab', dataset: { skill: s.id }, onclick: () => state.set({ skillId: s.id, focusId: s.id }) }, s.name)));
  }
  const mapChanged = next.ws !== prev.ws || next.skillId !== prev.skillId || next.focusId !== prev.focusId || next.openId !== prev.openId;
  if (!mapChanged || !next.skillId) return;

  const open = next.openId ? card(next.ws, next.openId) : null;
  const drawer = el('drawer');
  drawer.hidden = !open;
  if (open) renderPanel(drawer, open, { onOpen: actions.reveal, onClose: actions.close });
  map.setInset(open && window.innerWidth > 900 ? drawer.getBoundingClientRect().width : 0);
  const refs = open ? [...open.out, ...open.in].flatMap(g => g.items.map(i => i.id)).filter(Boolean) : [];
  map.show(outlineFor(next.ws, next.skillId), next.focusId, { openId: next.openId, refs, kindLabel });
  for (const tab of skillTabs.children) tab.setAttribute('aria-pressed', String(tab.dataset.skill === next.skillId));
  upButton.disabled = !map.parentOf(next.focusId);
  if (!performance.getEntriesByName('map-ready').length) performance.mark('map-ready');
});

/** Put a workspace on screen, starting at its first skill. */
function showWorkspace(ws, source, more = {}) {
  const first = ws.tree.children[0];
  state.set({ ws, source, skillId: first ? first.id : null, focusId: first ? first.id : null, openId: null, ...more });
}

// ---------- notices ----------
function setNotice(notice) {
  const rest = state.get().notices.filter(n => n.id !== notice.id);
  state.set({ notices: [...rest, notice] });
}
function dropNotice(match) {
  const keep = state.get().notices.filter(n => !(typeof match === 'string' ? n.id === match : match(n)));
  if (keep.length !== state.get().notices.length) state.set({ notices: keep });
}

// ---------- keeping the session between visits ----------
let saver = null, storeNoticeDismissed = false, exampleText = '', dbUnreachable = false;
let changedWhileLoading = false, openedWhileLoading = false;
const session = () => { const s = state.get(); return { ws: s.ws, source: s.source, suggestions: s.suggestions, guideDone: s.guideDone, threads: s.threads }; };
/** Call after any change to the session. Before the saved copy has been read, the change is remembered and saved after. */
function persist() { if (saver) saver.request(); else changedWhileLoading = true; }

function onSaveState({ kind, saving, failed, conflict, held }) {
  document.documentElement.dataset.save = saving ? 'saving' : conflict || held ? 'held' : failed ? 'failed' : 'idle';
  const { source, suggestions } = state.get();
  if (kind === 'memory') setNotice({ id: 'store', tone: 'warn', text: T.store.memory });
  else if (kind === 'browser' && dbUnreachable) setNotice({ id: 'store', tone: 'warn', text: T.store.unreachable });
  else if (kind === 'browser' && !storeNoticeDismissed && (source === 'own' || suggestions.length))
    setNotice({ id: 'store', text: T.store.browser, dismiss: () => { storeNoticeDismissed = true; dropNotice('store'); } });
  else dropNotice('store');
  if (conflict) setNotice({ id: 'conflict', tone: 'warn', text: T.store.conflict, actions: [
    { label: T.store.reload, run: () => location.reload() },
    { label: T.store.overwrite, run: () => { dropNotice('conflict'); saver.overwrite(); } }] });
  else dropNotice('conflict');
  if (failed && !saving && !conflict) setNotice({ id: 'save-failed', tone: 'warn', text: T.store.saveFailed, action: { label: T.store.retry, run: persist } });
  else if (!failed) dropNotice('save-failed');
}

/** The saved copy does not open. It is left exactly as it is until the person opens something else or discards it. */
function showLoadFailure(error) {
  const detail = [error.code, error.message, ...(error.missing || [])].filter(Boolean).join('\n');
  const notice = label => ({ id: 'load-failed', tone: 'warn', text: T.store.loadFailed, actions: [
    { label, run: async () => { try { await navigator.clipboard.writeText(detail); setNotice(notice(T.store.copied)); } catch { /* no clipboard here: the button stays as it was */ } } },
    { label: T.store.discard, run: () => { dropNotice('load-failed'); saver.release(); } }] });
  setNotice(notice(T.store.copyDetail));
}

/** A skill was opened while the saved copy was still being read: only the person can say which to keep. */
function askWhichToKeep(saved) {
  const namesOf = ws => ws.tree.children.map(n => n.name).join('、');
  const keepSaved = () => { closeDialog(); if (abortTurn) abortTurn(); showWorkspace(saved.ws, saved.source, { suggestions: saved.suggestions, threads: saved.threads || [], threadId: null, running: null, guideDone: saved.guideDone || state.get().guideDone }); persist(); };
  let chosen = false;
  openDialog({ title: T.store.whichTitle, onClose: () => { if (!chosen) { chosen = true; keepSaved(); } }, content: [   // closing without a choice keeps the saved work
    h('p', {}, T.store.whichBody(namesOf(saved.ws), namesOf(state.get().ws))),
    h('div', { class: 'dialog-actions' },
      h('button', { type: 'button', class: 'quiet', id: 'keep-saved', onclick: () => { chosen = true; keepSaved(); } }, T.store.keepSaved),
      h('button', { type: 'button', class: 'solid', id: 'keep-opened', onclick: () => { chosen = true; closeDialog(); persist(); } }, T.store.keepOpened)),
  ] });
}

// ---------- bringing in a skill ----------
/** Replace what is on screen. Suggestions belong to the workspace they were written for, so they go with it. */
function replaceWith(ws, source, notes) {
  closeDialog();
  if (abortTurn) abortTurn();                                          // a reply on its way belongs to the old workspace
  showWorkspace(ws, source, { suggestions: [], threads: [], threadId: null, running: null });
  dropNotice(n => n.id.startsWith('intake-'));
  notes.forEach((text, i) => setNotice({ id: `intake-${i}`, text, dismiss: () => dropNotice(`intake-${i}`) }));
  if (!saver) { openedWhileLoading = true; return; }
  if (saver.isHeld()) { dropNotice('load-failed'); saver.release(); }    // opening something else lets go of the unreadable copy
  else persist();
}

function askReplace(then) {
  const names = state.get().ws.tree.children.map(s => s.name).join('、');
  openDialog({ title: T.switcher.replaceTitle, content: [
    h('p', {}, T.switcher.replaceBody(names)),
    h('div', { class: 'dialog-actions' },
      h('button', { type: 'button', class: 'quiet', id: 'cancel-replace', onclick: closeDialog }, T.switcher.cancel),
      h('button', { type: 'button', class: 'solid', id: 'confirm-replace', onclick: then }, T.switcher.confirm)),
  ] });
}
const replaceCarefully = (ws, source, notes) => {
  const put = () => replaceWith(ws, source, notes);
  if (state.get().source === 'own') askReplace(put); else put();
};

function openSwitcher(problem = '') {
  const status = h('p', { class: 'dialog-error', role: 'alert' }, problem);
  const picker = (id, attrs) => h('input', { type: 'file', id, hidden: true, ...attrs,
    onchange: e => { const files = [...e.target.files]; e.target.value = ''; if (files.length) take(() => entriesFromFiles(files)); } });
  const folder = picker('pick-folder', { webkitdirectory: '' });
  const file = picker('pick-file', { accept: '.zip,.skill,.json' });
  openDialog({ title: T.switcher.title, content: [
    h('p', {}, T.switcher.how),
    h('div', { class: 'dialog-actions dialog-actions-start' },
      h('button', { type: 'button', class: 'solid', onclick: () => folder.click() }, T.switcher.pickFolder),
      h('button', { type: 'button', class: 'solid', onclick: () => file.click() }, T.switcher.pickFile),
      folder, file),
    h('p', { class: 'dialog-note' }, T.switcher.scope),
    status,
    h('div', { class: 'dialog-actions' },
      state.get().source === 'own'
        ? h('button', { type: 'button', class: 'quiet', id: 'back-to-example', onclick: () => replaceCarefully(importBundle(exampleText), 'example', []) }, T.switcher.backToExample)
        : null,
      h('button', { type: 'button', class: 'quiet', onclick: closeDialog }, T.switcher.close)),
  ] });
}

/** Read what the person handed over. A refusal leaves everything as it was and says why, in the dialog. */
async function take(getEntries) {
  const refuse = message => {
    const shown = document.querySelector('#dialog-root .dialog-error');
    if (shown) shown.textContent = message; else openSwitcher(message);
  };
  let got;
  setNotice({ id: 'reading', text: T.switcher.reading });
  try { got = await getEntries(); } catch { got = null; } finally { dropNotice('reading'); }
  if (!got) return refuse(T.intake.unreadable);
  if (!Array.isArray(got)) return refuse(got.message);                 // refused from names and sizes, before reading
  const read = readEntries(got);
  if (!read.ok) return refuse(read.message);
  let ws;
  try { ws = read.kind === 'bundle' ? importBundle(read.text) : openWorkspace({ files: read.files }); }
  catch (e) { return refuse(T.intake.broken(e.message)); }
  if (!ws.tree.children.length) return refuse(T.intake.empty);
  replaceCarefully(ws, 'own', read.notes);
}

let dragDepth = 0;
const dropHint = h('div', { class: 'drop-hint', hidden: true }, h('p', {}, T.switcher.dropHere));
document.body.append(dropHint);
const carriesFiles = e => [...(e.dataTransfer?.types || [])].includes('Files');
document.addEventListener('dragenter', e => { if (carriesFiles(e)) { dragDepth += 1; dropHint.hidden = false; } });
document.addEventListener('dragleave', e => { if (carriesFiles(e) && --dragDepth <= 0) { dragDepth = 0; dropHint.hidden = true; } });
document.addEventListener('dragover', e => { if (carriesFiles(e)) e.preventDefault(); });
document.addEventListener('drop', e => {
  if (!carriesFiles(e)) return;
  e.preventDefault();
  dragDepth = 0; dropHint.hidden = true;
  const dropped = entriesFromDrop(e.dataTransfer);                // read the handles now: they are gone after this tick
  take(() => dropped);
});

// ---------- boot: the example at once, then whatever was saved ----------
map.resize();
document.documentElement.dataset.save = 'saving';
try {
  exampleText = await (await fetch('app/example.json')).text();
  showWorkspace(importBundle(exampleText), 'example');
} catch (e) {
  state.set({ notices: [{ id: 'boot', tone: 'warn', text: T.loadingFailed }] });
  throw e;
}
// Claude in the page: there or not, the page works; analysis shows itself only when it is.
(async () => {
  try { sample = window.claude ? await window.claude.use('sample') : null; } catch { sample = null; }
  state.set({ canCall: typeof sample === 'function' });
})();
const found = await connect({ claude: window.claude, openBrowser: idbBackend });
dbUnreachable = found.dbUnreachable;
const waited = state.get();                                        // what the person did while the saved copy was read
saver = createSaver(found, { read: session, onState: onSaveState });
if (found.error) {
  showLoadFailure(found.error);
} else if (found.session && openedWhileLoading) {
  askWhichToKeep(found.session);
} else if (found.session) {
  if (abortTurn) abortTurn();
  showWorkspace(found.session.ws, found.session.source, {
    suggestions: [...waited.suggestions, ...found.session.suggestions],
    threads: [...waited.threads, ...(found.session.threads || [])],
    running: null,
    guideDone: found.session.guideDone || waited.guideDone,
  });
}
onSaveState({ kind: saver.kind(), saving: false, failed: false, conflict: false, held: saver.isHeld() });
if ((changedWhileLoading || openedWhileLoading) && !(found.session && openedWhileLoading)) saver.request();
