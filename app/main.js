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
import { newThread, addUserTurn, addAssistantTurn, threadStatus, withoutDraft, draftOf, decide, acceptAll, forgetSuggestion } from './threads.js';
import { review, impact } from './review.js';
import { fromSignals, fromNoticed, reconcile, shown, tally } from './candidates.js';
import { renderCandidates } from './shape.js';
import { findSignals } from '../core/index.js';
import { whereOf } from './viewmodel.js';
import { checkCap, withCap } from './budget.js';
import { trashList, trashKey, restoreDraft, restoredKeys } from './trash.js';
import { canHandOff, handoffState, handoffText, handoffFilename, turnsOf, withHandoff, withAnswer, takeFor, printsOf, printsFor } from './handoff.js';
import { makeHandoff, takeAnswer } from '../core/index.js';
import { adoptReply } from './analysis.js';
import { stampChangeSet } from '../core/index.js';
import { renderChanges } from './changes.js';
import { skillFiles, archive, exportAccepted, save, safeName, companionsOf } from './pack.js';
import { dropUnits, keepUnits } from '../core/newfile.js';
import { applyChangeSet, undo, validate } from '../core/index.js';
import { guide, helpContent } from './guide.js';
import { createMap } from './map.js';
import { renderPanel } from './panel.js';
import { h, fill } from './dom.js';
import { card, outline, outlineIndex, search, skillOf } from './viewmodel.js';
import { T } from './text.js';
import { relationsView, renderRelations } from './relations.js';
import { readFolder, planWrite, writeBack, backupRootFor, stampOf, pickFolder, outsideOf, syncedOf, isSynced, pluginOf, isPlugin, existingTops, findSkills, bundleSpec, runBundle } from './desktop.js';

const el = id => document.getElementById(id);
const state = createState({
  ws: null, source: 'example', suggestions: [], threads: [], candidates: [], guideDone: false,   // the session: what is saved
  signals: null, shapeOpen: false, trashOpen: false, panel: null,                          // panel: the open handoff panel { threadId, saved, filename, mode, problem }                                                       // what code found; whether the strip of findings is open
  notices: [], skillId: null, focusId: null, openId: null, view: 'structure', relLine: null,   // what is on screen; view: 'structure' | 'relations'
  threadId: null, running: null, canCall: false,                                         // the open thread; { threadId } while Claude works
  app: false, install: 'unavailable', folder: null, exporter: null, recent: [],                                     // P7: in the desktop app; whether it can be installed; the folder { root, base } this workspace is a copy of
});

// ---------- actions ----------
/** Show a node wherever it is: switch to its skill, focus the bubble that holds it, open its card. */
function reveal(id) {
  const { ws } = state.get();
  const skillId = skillOf(ws, id);
  if (!skillId) return;
  const entry = outlineIndex(outline(ws, skillId)).get(id);
  if (!entry) return;
  state.set({ skillId, focusId: entry.node.children.length ? id : entry.parentId || id, openId: id, view: 'structure' });
}
let marks = new Map();                                              // what the open change list touches, for the map
let markedFor = null;                                               // the draft the map was last brought to
const actions = {
  onSwitch: () => openSwitcher(),
  onInstall: () => { if (desktop && desktop.install) desktop.install.request().then(answer => { if (answer === 'installed') state.set({ install: 'installed' }); }).catch(() => {}); },
  onReloadFolder: () => reloadFolder(),
  onUnlinkFolder: () => unlinkFolder(),
  onRerunBundle: () => { const { exporter } = state.get(); if (exporter) exportBundleOf(exporter); },
  onTidy: () => openTidy(),
  onBudget: key => openCap(key),
  onHelp: () => openDialog({ title: T.help, content: [...helpContent(), h('div', { class: 'dialog-actions' }, h('button', { type: 'button', class: 'quiet', onclick: closeDialog }, T.switcher.close))] }),
  focus: id => state.set({ focusId: id }),
  open(id) {
    const mark = marks.get(id);
    const card = mark && mark.ops.length ? changesBody.querySelector(`.op-card[data-op="${CSS.escape(mark.ops[0])}"]`) : null;
    if (!card) { state.set({ openId: id }); return; }
    state.set({ openId: null });
    card.scrollIntoView({ block: 'start' });
    card.classList.remove('flash'); void card.offsetWidth; card.classList.add('flash');
  },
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
// 「结构 | skill 之间」: shown when the workspace holds more than one skill.
const viewButton = (view, id) => h('button', { type: 'button', class: 'tab', id, 'aria-pressed': String(view === 'structure'), onclick: () => state.set({ view }) }, T.relations.view[view]);
const viewSwitch = h('div', { class: 'tabs view-switch', id: 'view-switch', role: 'group', 'aria-label': T.relations.aria, hidden: true },
  viewButton('structure', 'view-structure'), viewButton('relations', 'view-relations'));
const mapPurpose = document.querySelector('#zone-map .zone-purpose'), structurePurpose = mapPurpose.textContent;
fill(el('map-tools'),
  viewSwitch,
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
const candidatesRoot = h('section', { class: 'candidates', id: 'candidates', hidden: true, 'aria-label': 'AI 候选' });
const threadRoot = h('section', { class: 'thread', id: 'thread', hidden: true, 'aria-label': T.talk.followup });
fill(el('talk'), guideSlot, composerRoot, candidatesRoot, threadRoot);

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
  /** Delete a past suggestion's record: its conversation and unlanded draft go; what it landed stays. */
  onForget(id) {
    const s = state.get();
    if (s.running && s.threads.some(t => t.suggestionId === id && t.id === s.running.threadId)) return;
    const next = forgetSuggestion(s, id);
    if (next === s) return;
    state.set({ ws: next.ws, suggestions: next.suggestions, threads: next.threads, threadId: next.threadId });
    persist();
  },
});
composer.render([]);

let sample = null, abortTurn = null, currentRun = null;
/**
 * Ask Claude for the open thread's next turn. `text`, when given, is what the person just wrote.
 * Returns false at once when nothing was sent (another turn is running, or Claude cannot be called).
 */
function analyse(text) {
  const s = state.get();
  const thread = threadOf(s, s.threadId);
  if (!thread || s.running || thread.state !== 'open' || !sample || thread.restores) return false;   // a restore is the page's own draft, never sent
  runAnalysis(s, thread, text);
  return true;
}
async function runAnalysis(s, thread, text) {
  const at = new Date().toISOString();
  const lastSaid = [...thread.turns].reverse().find(t => !t.error);
  if (text) thread = addUserTurn(thread, text, at);
  else if (lastSaid && lastSaid.role === 'assistant') thread = addUserTurn(thread, T.talk.reanalyse, at);
  const abort = new AbortController();
  const run = {};                                                    // only the newest run may touch `running`
  currentRun = run;
  abortTurn = () => abort.abort();
  state.set({ threads: putThread(s.threads, thread), running: { threadId: thread.id } });
  talk.progress(0);
  const result = await runTurn({ sample, ws: s.ws, thread, signal: abort.signal, signals: thread.kind === 'tidy' ? (s.signals && signalsFor === s.ws.files ? s.signals : findSignals(s.ws)) : undefined, onProgress: p => { if (currentRun === run) talk.progress(p.chars); } });
  if (currentRun !== run) return;                                    // the workspace was replaced, or a newer turn started
  currentRun = null;
  abortTurn = null;
  const now = state.get();
  if (!threadOf(now, thread.id)) { state.set({ running: null }); return; }               // the workspace was replaced: the thread is gone
  if (now.ws !== result.base) {
    state.set({ running: null, threads: putThread(now.threads, addAssistantTurn(thread, { text: '', at: new Date().toISOString(), error: 'outdated' })) });
  } else {
    const today = new Date().toISOString().slice(0, 10);
    const candidates = result.noticed.length ? reconcile(now.candidates, fromNoticed(result.ws, result.noticed, today), { ws: result.ws, today }) : now.candidates;
    state.set({ running: null, ws: result.ws, threads: putThread(now.threads, result.thread), candidates });
  }
  persist();
}

// ---------- an answer back from a conversation ----------
/** Say why an answer was not taken: in the open panel, or in a dialog when no thread is on screen. */
function answerProblem(text) {
  const s = state.get();
  if (s.panel && s.panel.threadId === s.threadId) { state.set({ panel: { ...s.panel, problem: text } }); return false; }
  openDialog({ title: T.handoff.take, content: [h('p', { class: 'handoff-problem', role: 'alert' }, text),
    h('div', { class: 'dialog-actions' }, h('button', { type: 'button', class: 'quiet', onclick: closeDialog }, T.cap.close))] });
  return false;
}
/**
 * Take what a conversation sent back — a file's text or pasted text — into the thread it answers.
 * It is read like any reply (adoptReply): the page decides the list's source and stamps, validates
 * it, and nothing lands without review. The workspace is never replaced. Returns true when taken.
 */
function importAnswer(text) {
  const s = state.get();
  if (s.running) return answerProblem(T.handoff.problems.busy);
  let taken;
  try { taken = takeAnswer(text); }
  catch (e) { return answerProblem(/too large/.test(e.message) ? T.handoff.problems.too_large : T.handoff.problems.not_answer(e.message)); }
  const found = takeFor(s.threads, taken, s.threadId);
  if (found.problem) return answerProblem(T.handoff.problems[found.problem]);
  const at = new Date().toISOString();
  const result = adoptReply({ ws: s.ws, thread: found.thread, reply: taken.reply, via: 'conversation', prints: printsFor(found.thread, found.handoffId) });
  if (result.outcome === 'not_a_reply') return answerProblem(T.handoff.problems.not_a_reply);
  const today = at.slice(0, 10);
  const candidates = result.noticed.length ? reconcile(s.candidates, fromNoticed(result.ws, result.noticed, today), { ws: result.ws, today }) : s.candidates;
  closeDialog();
  state.set({ ws: result.ws, threads: putThread(s.threads, withAnswer(result.thread, found.handoffId, at)), candidates, threadId: found.thread.id, panel: null });
  persist();
  return true;
}

const talk = createTalk(threadRoot, {
  back: () => state.set({ threadId: null, panel: null }),
  analyse: () => analyse(null),
  send: text => analyse(text),
  stop: () => { if (abortTurn) abortTurn(); },
  setTier(tier) {
    const s = state.get(), thread = threadOf(s, s.threadId);
    if (thread) { state.set({ threads: putThread(s.threads, { ...thread, tier: tier === 'complex' ? 'complex' : 'default' }) }); persist(); }
  },
  /** Export this suggestion for a conversation. Nothing is sent from here; the person carries the file. */
  async handOff() {
    const s = state.get(), thread = threadOf(s, s.threadId);
    if (!canHandOff(thread) || s.running) return;
    const bytes = new Uint8Array(4); crypto.getRandomValues(bytes);
    const id = 'h' + [...bytes].map(b => b.toString(16).padStart(2, '0')).join('');
    const now = new Date().toISOString();
    const text = makeHandoff(s.ws, { id, suggestion: { id: thread.suggestionId, text: thread.turns[0].text }, turns: turnsOf(thread), draftId: thread.csId || null, now, tool: 'skill-manager' });
    const filename = handoffFilename(s.ws, id);
    state.set(withThread(s, withHandoff(thread, { id, at: now, prints: printsOf(s.ws) })));   // remembered whether or not the file gets saved: a pasted reply needs it
    persist();
    let saved = 'unavailable';
    try { saved = await save(downloads, { filename, data: text }); } catch { /* shown in the panel */ }
    state.set({ panel: { threadId: thread.id, kind: 'export', saved, filename, mode: saved === 'saved' ? 'skill' : 'plain', problem: '' } });
  },
  openTake() {
    const s = state.get();
    state.set({ panel: s.panel && s.panel.threadId === s.threadId ? null : { threadId: s.threadId, kind: 'take', problem: '' } });
  },
  takeAnswer: text => importAnswer(text),
  async takeAnswerFile(file) {
    if (file.size > 20_000_000) return answerProblem(T.handoff.problems.too_large);
    let text;
    try { text = await file.text(); } catch { return answerProblem(T.handoff.problems.unreadable); }
    importAnswer(text);
  },
  handoffMode(mode) { const p = state.get().panel; if (p) state.set({ panel: { ...p, mode: mode === 'plain' ? 'plain' : 'skill' } }); },
  async copyHandoff(text, button) { if (!(await copyText(text, button))) offerCopies('unavailable', [{ name: T.handoff.copy, text }]); },
  /** The companion skill is a list of files of the page itself, zipped here; saving it calls nothing. */
  async companion() {
    let answer = 'unavailable';
    try {
      const got = await fetch('app/skill-manager.json');
      const skill = got.ok ? await got.json() : null;
      if (skill && Array.isArray(skill.files) && skill.files.length) {
        answer = await save(downloads, { filename: 'skill-manager.zip', data: await archive(skill.files.map(f => ({ path: f.path, data: f.text }))) });
      }
    } catch { /* said below */ }
    const p = state.get().panel;
    if (p) state.set({ panel: { ...p, problem: answer === 'saved' ? '' : (T.changes.saveAnswer[answer] || T.changes.saveAnswer.unavailable) } });
  },
  drop() {
    const s = state.get(), thread = threadOf(s, s.threadId);
    if (!thread || s.running) return;
    state.set({ ws: withoutDraft(s.ws, thread), threads: putThread(s.threads, { ...thread, state: 'dropped', csId: null, decisions: {} }), threadId: null });
    persist();
  },
});

// ---------- the change zone: present only when there is a list to review or a history to show ----------
const drawer = el('drawer');                                          // lives over the map, or over the change list when there is one
const changesBody = h('div', { class: 'zone-body' });
const changesZone = h('section', { class: 'zone zone-changes', id: 'zone-changes', 'aria-labelledby': 'zone-changes-title' },
  h('header', { class: 'zone-head' }, h('div', { class: 'zone-title' },
    h('h2', { id: 'zone-changes-title' }, T.changes.title), h('p', { class: 'zone-purpose' }, T.changes.purpose))),
  changesBody);
let downloads = null;

/** The open thread and its draft, when it has one still open. */
function openDraft(s = state.get()) {
  const thread = threadOf(s, s.threadId);
  const cs = thread && thread.state === 'open' ? draftOf(thread, s.ws) : null;
  return { thread, cs };
}
const withThread = (s, thread, more = {}) => ({ threads: putThread(s.threads, thread), ...more });
/** Change the open draft by the person's hand (dropping or keeping a unit of a new file). */
function editDraft(fn) {
  const s = state.get(), { cs } = openDraft(s);
  if (!cs || s.running) return;
  let next;
  try { next = fn(cs); } catch { return; }
  state.set({ ws: { ...s.ws, changeSets: s.ws.changeSets.map(c => (c.id === cs.id ? next : c)) } });
  persist();
}

async function copyText(text, button) {
  try { await navigator.clipboard.writeText(text); if (button) { const was = button.textContent; button.textContent = T.changes.copied; setTimeout(() => { button.textContent = was; }, 1500); } return true; }
  catch { return false; }
}
/** The platform could not save: say what happened and let the person copy the text instead. */
function offerCopies(answer, files, afterCopy) {
  const manual = h('textarea', { class: 'copy-manual', readonly: true, rows: '8', hidden: true, 'aria-label': T.changes.copyTitle });
  const problem = h('p', { class: 'dialog-error', role: 'alert' });
  openDialog({ title: T.changes.copyTitle, content: [
    h('div', { class: 'copy-fallback' },
      h('p', {}, T.changes.saveAnswer[answer] || T.changes.saveAnswer.unavailable),
      h('ul', {}, files.map(f => h('li', {}, h('span', { class: 'copy-name' }, f.name),
        h('button', { type: 'button', class: 'quiet copy-file', onclick: async e => {
          if (await copyText(f.text, e.currentTarget)) { if (afterCopy) afterCopy(); }
          else { problem.textContent = T.changes.copyManual; manual.hidden = false; manual.value = f.text; manual.focus(); manual.select(); }
        } }, T.changes.copyFile)))),
      problem, manual),
    h('div', { class: 'dialog-actions' }, h('button', { type: 'button', class: 'quiet', onclick: closeDialog }, T.switcher.close)),
  ] });
}

const changeActions = {
  reveal,
  /** Copy a short text; where the browser refuses, show it to be copied by hand. */
  async copy(text, button) { if (!(await copyText(text, button))) offerCopies('unavailable', [{ name: T.changes.memoryTitle, text }]); },
  decide(opId, decision) {
    const s = state.get(), { thread, cs } = openDraft(s);
    if (!cs || s.running) return;
    state.set(withThread(s, decide(thread, opId, decision)));
    persist();
  },
  acceptAll() {
    const s = state.get(), { thread, cs } = openDraft(s);
    if (!cs || s.running) return;
    state.set(withThread(s, acceptAll(thread, validate(s.ws, cs))));
    persist();
  },
  /** Land the accepted ops. The kernel checks everything again; the page never asks it to skip a check. */
  async land() {
    const s = state.get(), { thread, cs } = openDraft(s);
    if (!cs || s.running || s.ws.config.landing === 'export') return;
    let ws;
    try { ws = applyChangeSet(s.ws, cs.id, { decisions: thread.decisions }); }
    catch (e) { setNotice({ id: 'land', tone: 'warn', text: T.changes.landFailed[e && e.code] || T.changes.landFailed.other, dismiss: () => dropNotice('land') }); state.set({ threads: [...s.threads] }); return; }
    // In the app, the folder is the original: the landing counts only once it is written there.
    const entry = ws.history[ws.history.length - 1];
    if (!(await writeFolder(s.folder, entry.before, entry.after))) { state.set({ threads: [...s.threads] }); return; }
    if (state.get().ws !== s.ws) return;                                // something else happened while it was written
    dropNotice('land');
    state.set(withThread(s, { ...thread, state: 'landed' }, { ws }));
    persist();
  },
  async exportList() {
    const s = state.get(), { thread, cs } = openDraft(s);
    if (!cs || s.running) return;
    const out = exportAccepted(s.ws, cs.id, thread.decisions, { tool: 'skill-manager' });
    if (!out) return;
    // Exporting is a label on the thread, not an end: the list stays as it is, can be exported again, and can still be talked over.
    const done = () => {
      const now = state.get(), t = threadOf(now, thread.id);
      if (!t || t.exported === cs.id) return;
      state.set(withThread(now, { ...t, exported: cs.id }));
      persist();
    };
    const answer = await save(downloads, { filename: out.filename, data: out.text });
    if (answer === 'saved') done(); else offerCopies(answer, [{ name: out.filename, text: out.text }], done);
  },
  reanalyse: () => analyse(null),
  findOffsets: (label, over) => analyse(T.changes.offsetAsk(label, over)),
  /** The person's choices on a new file: drop a unit, keep a repeat. Both change the draft, never the skill. */
  dropUnit: (opId, key) => editDraft(cs => dropUnits(cs, opId, [key])),
  keepUnit: (opId, key) => editDraft(cs => keepUnits(cs, opId, [key])),
  askReference: (text, where) => analyse(T.changes.referenceAsk(String(text).replace(/\s+/g, ' ').slice(0, 300), where)),
  /** A skill and every skill it refers to, one zip each. */
  async downloadSet(skillId) {
    const { ws } = state.get();
    for (const id of [skillId, ...companionsOf(ws, skillId)]) await changeActions.download(id);
  },
  async download(skillId) {
    const { ws } = state.get();
    const pack = skillFiles(ws, skillId);
    if (!pack) return;
    let answer = 'unavailable';
    try { answer = await save(downloads, { filename: `${safeName(pack.name)}.zip`, data: await archive(pack.files) }); } catch { /* the archive could not be built: fall through to copying */ }
    if (answer === 'saved') return;
    const latest = [...ws.history].reverse().find(e => !e.undone);
    const changed = latest ? pack.files.filter(f => f.path in latest.after || Object.keys(latest.after).some(p => f.path.endsWith('/' + p))) : [];
    const texts = (changed.length ? changed : pack.files).filter(f => typeof f.data === 'string');
    offerCopies(answer, texts.map(f => ({ name: f.path, text: f.data })));
  },
  toggleTrash: () => state.set({ trashOpen: !state.get().trashOpen }),
  /** Bring a removed piece back as a list of one addition, in the person's name. Claude is not called. */
  restore(key) {
    const s = state.get();
    if (s.running) return;
    const open = s.threads.find(t => t.restores === key && t.state === 'open');
    if (open) { state.set({ threadId: open.id }); return; }
    const item = s.ws.trash.find(t => t && typeof t === 'object' && trashKey(t) === key);
    const now = new Date().toISOString();
    const draft = item ? restoreDraft(s.ws, item, { id: 'x', now }) : null;
    if (!draft) return;
    const suggestions = addSuggestion(s.suggestions, draft.suggestion, now);
    const thread = { ...newThread(suggestions[0]), restores: key };
    const cs = stampChangeSet(s.ws, { ...draft, id: `cs-${thread.id}-back`.toLowerCase().replace(/[^a-z0-9_-]/g, '-') });
    state.set({ suggestions, ws: { ...s.ws, changeSets: [...s.ws.changeSets, cs] }, threads: [{ ...thread, csId: cs.id }, ...s.threads], threadId: thread.id });
    persist();
  },
  async undo(entryId) {
    const s = state.get();
    if (s.running) return;
    const entry = s.ws.history.find(e => e.id === entryId);
    let ws;
    try { ws = undo(s.ws, entryId); }
    catch (e) { setNotice({ id: 'undo', tone: 'warn', text: T.changes.undoFailed[e && e.code] || T.changes.undoFailed.other, dismiss: () => dropNotice('undo') }); return; }
    if (entry && !(await writeFolder(s.folder, entry.after, entry.before))) return;      // the folder goes back first
    if (state.get().ws !== s.ws) return;
    dropNotice('undo');
    // the change set is a draft again, so its thread is open again, decisions as they were
    state.set({ ws, threads: s.threads.map(t => (entry && t.csId === entry.changeSet && t.state === 'landed' ? { ...t, state: 'open' } : t)) });
    persist();
  },
};

/** Bring the map to the smallest part of the skill that holds everything a new change list edits. */
function focusOnMarks(csId) {
  const s = state.get(), { cs } = openDraft(s);
  if (!cs || cs.id !== csId) return;
  const ids = [...marks].filter(([, m]) => m.kind !== 'check').map(([id]) => id);
  if (!ids.length) return;
  const skillId = skillOf(s.ws, ids[0]);
  if (!skillId) return;
  const index = outlineIndex(outlineFor(s.ws, skillId));
  const chain = id => { const out = []; for (let e = index.get(id); e; e = index.get(e.parentId)) out.unshift(e.node.id); return out; };
  let shared = chain(ids[0]);
  for (const id of ids.slice(1)) {
    const c = chain(id);
    if (!c.length) continue;                                        // in another skill: the first skill is shown
    let i = 0; while (i < shared.length && i < c.length && shared[i] === c[i]) i++;
    shared = shared.slice(0, i);
  }
  if (!shared.length) return;
  let at = index.get(shared[shared.length - 1]);
  if (!at.node.children.length && at.parentId) at = index.get(at.parentId);
  state.set({ skillId, focusId: at.node.id, openId: null });
}

// ---------- a budget's cap ----------
/** Show one group's size and cap; let the person set the cap unless the skill's owner keeps it. */
function openCap(key) {
  const s = state.get(), b = s.ws.budgets.find(x => x.key === key);
  if (!b) return;
  const number = n => n.toLocaleString('en-US');
  const head = [h('p', {}, T.cap.what), h('p', { class: 'cap-now' }, T.cap.now(number(b.now), number(b.cap)))];
  if (s.ws.config.landing === 'export') {                            // a governed workspace is never written by the page
    openDialog({ title: T.cap.title(b.label), content: [...head, h('p', {}, T.cap.governed),
      h('div', { class: 'dialog-actions' }, h('button', { type: 'button', class: 'quiet', onclick: closeDialog }, T.cap.close))] });
    return;
  }
  const problem = h('p', { class: 'dialog-error', role: 'alert' });
  const below = h('p', { class: 'cap-below', hidden: true }, T.cap.below);
  const input = h('input', { id: 'cap-input', type: 'text', inputmode: 'numeric', autocomplete: 'off', value: String(b.cap), 'aria-describedby': 'cap-problem' });
  problem.id = 'cap-problem';
  const save = h('button', { type: 'submit', class: 'solid', id: 'save-cap' }, T.cap.save);
  const read = () => {
    const now = (state.get().ws.budgets.find(x => x.key === key) || b).now;
    const r = checkCap(input.value, now);
    const busy = Boolean(state.get().running);                       // a cap changed mid-answer would throw the answer away
    save.disabled = !r.ok || busy;
    problem.textContent = busy ? T.cap.busy : r.ok ? '' : T.cap.error[r.code];
    below.hidden = !(r.ok && r.below);
    return r;
  };
  input.addEventListener('input', read);
  const form = h('form', { class: 'cap-form', onsubmit: e => {
    e.preventDefault();
    const r = read();
    const now = state.get();
    if (!r.ok || now.running) return;
    if (now.ws.config.landing === 'export') return;
    state.set({ ws: withCap(now.ws, key, r.cap) });
    persist();
    closeDialog();
  } },
    h('label', { for: 'cap-input' }, T.cap.label), input, problem, below,
    h('div', { class: 'dialog-actions' },
      h('button', { type: 'button', class: 'quiet', onclick: closeDialog }, T.cap.cancel), save));
  openDialog({ title: T.cap.title(b.label), content: [...head, form] });
  read();
  input.focus(); input.select();
}

// ---------- the skill's shape: what code finds, the strip of findings, tidy ----------
let signalsFor = null;                                              // the files the signals were computed for
/** Look for duplicates, broken references and long units once the page has painted. Never calls Claude. */
function scheduleSignals() {
  const files = state.get().ws.files;
  if (signalsFor === files) return;
  signalsFor = files;
  document.documentElement.dataset.signals = 'pending';
  setTimeout(() => {
    const s = state.get();
    if (!s.ws || s.ws.files !== files) return;                      // the workspace moved on; a newer run is scheduled
    const signals = findSignals(s.ws), today = new Date().toISOString().slice(0, 10);
    // findings ride along with the next save; finding them is not by itself a change worth saving
    state.set({ signals, candidates: reconcile(s.candidates, fromSignals(s.ws, signals, today), { ws: s.ws, today }) });
    document.documentElement.dataset.signals = 'ready';
  }, 0);
}

/** A thread that Claude starts on its own initiative: it sits in the suggestion list, tagged as AI's. */
function openAiThread(text, kind, evidence) {
  const s = state.get();
  const suggestions = addSuggestion(s.suggestions, text, new Date().toISOString()).map((x, i) => (i === 0 ? { ...x, kind } : x));
  const thread = newThread(suggestions[0], { kind, evidence });
  state.set({ suggestions, threads: [thread, ...s.threads], threadId: thread.id });
  persist();
  return thread;
}
/** One tidy pass at a time: the open one, or a new one. Nothing is sent until 分析 is pressed. */
function openTidy() {
  const s = state.get();
  const open = s.threads.find(t => t.kind === 'tidy' && t.state === 'open');
  if (open) state.set({ threadId: open.id }); else openAiThread(T.shape.tidyText, 'tidy');
}
const candidateActions = {
  toggle: () => state.set({ shapeOpen: !state.get().shapeOpen }),
  reveal,
  dismiss(id) {
    state.set({ candidates: state.get().candidates.map(c => (c.id === id ? { ...c, state: 'dismissed' } : c)) });
    persist();
  },
  /** Open a finding as a thread and ask Claude about it: this click is the one call it costs. */
  take(id) {
    const s = state.get(), c = s.candidates.find(x => x.id === id);
    if (!c || s.running) return;
    const thread = openAiThread(c.note, 'candidate', { type: c.evidence.type, units: c.evidence.units });
    state.set({ candidates: state.get().candidates.map(x => (x.id === id ? { ...x, state: 'taken', threadId: thread.id } : x)) });
    persist();
    analyse(null);
  },
};

/** Which of the guide's three steps the person is on. */
function guideStep(s) {
  if (s.ws.history.length || s.threads.some(t => t.state === 'landed' || t.state === 'exported' || t.exported)) return 2;
  return s.threads.some(t => t.state === 'open' && draftOf(t, s.ws)) ? 1 : 0;
}

// ---------- redraw on change ----------
state.subscribe((next, prev) => {
  if (next.notices !== prev.notices) renderNotices(el('notices'), next.notices);
  if (!next.ws) return;
  const talkChanged = ['suggestions', 'threads', 'threadId', 'running', 'canCall', 'ws', 'guideDone', 'source', 'trashOpen', 'panel'].some(k => next[k] !== prev[k]);
  if (talkChanged) {
    const statusOf = suggestion => { const t = next.threads.find(x => x.suggestionId === suggestion.id); return t ? threadStatus(t, next.ws) : 'new'; };
    const busyWith = id => Boolean(next.running && next.threads.some(t => t.suggestionId === id && t.id === next.running.threadId));
    composer.render(next.suggestions.map(x => ({ ...x, status: statusOf(x), ai: x.kind === 'tidy' || x.kind === 'candidate', busy: busyWith(x.id) })));
    const thread = threadOf(next, next.threadId);
    composerRoot.hidden = Boolean(thread);
    const { cs } = openDraft(next);
    const rev = cs ? review(next.ws, cs, thread.decisions) : null;
    talk.render({ thread, status: thread ? threadStatus(thread, next.ws) : null, running: Boolean(next.running && thread && next.running.threadId === thread.id), busy: Boolean(next.running && thread && next.running.threadId !== thread.id), canCall: next.canCall, stale: Boolean(rev && rev.stale),
      handoff: canHandOff(thread) ? { state: handoffState(thread),
        panel: next.panel && next.panel.threadId === thread.id ? { ...next.panel, text: handoffText({ withSkill: next.panel.mode === 'skill', ws: next.ws, thread }) } : null } : null });

    marks = cs ? impact(next.ws, cs, thread.decisions) : new Map();
    map.setMarks(new Map([...marks].map(([id, m]) => [id, { kind: m.kind, rejected: m.rejected }])));
    if (cs && markedFor !== cs.id) { markedFor = cs.id; queueMicrotask(() => focusOnMarks(cs.id)); }
    if (!cs) markedFor = null;

    const showChanges = Boolean(rev) || next.ws.history.length > 0;
    if (showChanges !== changesZone.isConnected) {
      if (showChanges) el('zones').append(changesZone);
      else { el('map-wrap').append(drawer); changesZone.remove(); }
      el('zones').classList.toggle('has-changes', showChanges);
      map.resize();
    }
    if (showChanges) {
      const exportOnly = next.ws.config.landing === 'export';
      const inPlace = next.ws.history.filter(e => !e.undone);
      renderChanges(changesBody, {
        review: rev, hint: thread ? T.changes.closedHint[thread.state] : null, locked: Boolean(next.running), canAsk: next.canCall, exportOnly,
        exported: Boolean(cs && thread.exported === cs.id),
        canExport: Boolean(rev && exportOnly),                             // an empty list still tells the owner what was asked and why nothing is proposed
        history: [...next.ws.history].reverse().map(e => ({
          id: e.id, date: e.date, count: e.applied.length, undone: e.undone,
          suggestion: (next.ws.changeSets.find(c => c.id === e.changeSet) || {}).suggestion || '',
          canUndo: !e.undone && inPlace[inPlace.length - 1] === e,
        })),
        skills: exportOnly ? [] : next.ws.tree.children.filter(n => n.kind === 'skill').map(n => ({ id: n.id, name: n.name, file: `${safeName(n.name)}.zip`,
          companions: companionsOf(next.ws, n.id).map(id => ({ id, name: next.ws.byId.get(id).name })) })),
        tally: tally(next.ws),
        trash: trashList(next.ws, { restored: restoredKeys(next.ws, next.threads) }), trashOpen: next.trashOpen, own: Boolean(thread && thread.restores),
      }, changeActions);
    }
    fill(guideSlot, next.guideDone ? null : guide({
      step: guideStep(next),
      ready: next.source === 'example' && !thread && next.ws.tree.children.some(n => n.name === 'reading-notes') ? T.guide.ready : [],
      onPick: text => composer.setText(text),
      onDone: () => { state.set({ guideDone: true }); persist(); },
    }));
  }
  if (next.ws !== prev.ws || next.install !== prev.install || next.folder !== prev.folder || next.app !== prev.app || next.exporter !== prev.exporter) {
    renderBar(el('bar'), next.ws, actions, { install: next.install, folder: next.folder, app: next.app, exporter: next.exporter });
    const skills = next.ws.tree.children;
    skillTabs.hidden = skills.length < 2;
    fill(skillTabs, skills.map(s => h('button', { type: 'button', class: 'tab', dataset: { skill: s.id }, onclick: () => state.set({ skillId: s.id, focusId: s.id }) }, s.name)));
    viewSwitch.hidden = skills.length < 2;
    if (skills.length < 2 && next.view !== 'structure') queueMicrotask(() => state.set({ view: 'structure', relLine: null }));
  }
  if (next.ws !== prev.ws || next.view !== prev.view || next.relLine !== prev.relLine) {
    const on = next.view === 'relations';
    el('zone-map').classList.toggle('relations-on', on);
    el('relations').hidden = !on;
    el('map').style.display = on ? 'none' : '';
    mapPurpose.textContent = on ? T.relations.purpose : structurePurpose;
    for (const b of viewSwitch.children) b.setAttribute('aria-pressed', String((b.id === 'view-relations') === on));
    if (on) renderRelations(el('relations'), relationsView(next.ws), {
      chosen: next.relLine,
      onLine: key => state.set({ relLine: next.relLine === key ? null : key }),
      onUnit: id => reveal(id),
    });
    else if (prev.view === 'relations') map.resize();
  }
  if (next.ws !== prev.ws) scheduleSignals();
  if (['candidates', 'shapeOpen', 'threadId', 'running', 'ws', 'canCall', 'signals'].some(k => next[k] !== prev[k])) {
    const open = next.candidates.filter(c => c.state === 'open');
    candidatesRoot.hidden = Boolean(next.threadId);
    if (!next.threadId) renderCandidates(candidatesRoot, {
      total: open.length, open: next.shapeOpen, busy: Boolean(next.running) || !next.canCall, partial: Boolean(next.signals && next.signals.partial),
      list: shown(next.candidates).map(c => ({ id: c.id, note: c.note, units: c.evidence.units.map(id => next.ws.byId.get(id)).filter(Boolean).map(n => ({ id: n.id, label: `${whereOf(next.ws, n)} · ${n.name}` })) })),
    }, candidateActions);
  }
  if (next.signals !== prev.signals || next.ws !== prev.ws) {
    const tidy = document.getElementById('tidy');
    const marked = Boolean(next.signals && (next.signals.similar.length || next.signals.budgets.length));
    if (tidy) { tidy.classList.toggle('marked', marked); tidy.title = T.shape.tidyHint[marked ? 'marked' : 'quiet']; }
  }
  const mapChanged = next.ws !== prev.ws || next.skillId !== prev.skillId || next.focusId !== prev.focusId || next.openId !== prev.openId || (talkChanged && drawer.parentElement !== (changesZone.isConnected ? changesZone : el('map-wrap')));
  if (!mapChanged || !next.skillId) return;

  const open = next.openId ? card(next.ws, next.openId) : null;
  const host = changesZone.isConnected ? changesZone : el('map-wrap');
  if (drawer.parentElement !== host) host.append(drawer);
  drawer.hidden = !open;
  if (open) renderPanel(drawer, open, { onOpen: actions.reveal, onClose: actions.close });
  map.setInset(open && host !== changesZone && window.innerWidth > 900 ? drawer.getBoundingClientRect().width : 0);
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
const session = () => { const s = state.get(); return { ws: s.ws, source: s.source, suggestions: s.suggestions, guideDone: s.guideDone, threads: s.threads, candidates: s.candidates, folder: s.folder, exporter: s.exporter, recent: s.recent }; };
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
  const keepSaved = () => { closeDialog(); if (abortTurn) abortTurn(); currentRun = null; abortTurn = null; showWorkspace(saved.ws, saved.source, { suggestions: saved.suggestions, threads: saved.threads || [], candidates: saved.candidates || [], signals: null, threadId: null, running: null, guideDone: saved.guideDone || state.get().guideDone }); persist(); };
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
function replaceWith(ws, source, notes, folder = null, exporter = null) {
  closeDialog();
  if (abortTurn) abortTurn();                                          // a reply on its way belongs to the old workspace
  currentRun = null; abortTurn = null;
  // A workspace opened any other way than from a folder on the computer is linked to no folder.
  showWorkspace(ws, source, { suggestions: [], threads: [], candidates: [], signals: null, shapeOpen: false, threadId: null, running: null, folder, exporter });
  dropNotice(n => n.id === 'land' || n.id === 'written' || n.id === 'desktop');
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
const replaceCarefully = (ws, source, notes, folder = null, exporter = null) => {
  const put = () => replaceWith(ws, source, notes, folder, exporter);
  const s = state.get();
  const hasWork = s.source === 'own' || s.ws.history.length > 0 || s.threads.some(t => draftOf(t, s.ws));
  if (hasWork) askReplace(put); else put();
};

const onExample = name => { const s = state.get(); return s.source === 'example' && s.ws.tree.children.some(n => n.name === name); };
const onFirstExample = () => onExample('reading-notes'), onSecondExample = () => onExample('meeting-notes'), onFamilyExample = () => onExample('note-basics');
/** Another example, from a file of the page. */
async function openExampleFile(path) {
  let text;
  try { text = await (await fetch(path)).text(); replaceCarefully(importBundle(text), 'example', []); }
  catch { const shown = document.querySelector('#dialog-root .dialog-error'); if (shown) shown.textContent = T.loadingFailed; }
}
/** The second example: a skill written the way skills grow, for trying 整理. */
const openRepetitive = () => openExampleFile('app/example-repetitive.json');
/** The third: three skills, one of them the base of the other two, for skill 之间. */
const openFamily = () => openExampleFile('app/example-family.json');

function openSwitcher(problem = '') {
  const status = h('p', { class: 'dialog-error', role: 'alert' }, problem);
  const picker = (id, attrs) => h('input', { type: 'file', id, hidden: true, ...attrs,
    onchange: e => { const files = [...e.target.files]; e.target.value = ''; if (files.length) take(() => entriesFromFiles(files)); } });
  const folder = picker('pick-folder', { webkitdirectory: '' });
  const file = picker('pick-file', { accept: '.zip,.skill,.json' });
  const app = state.get().app;
  const pathBox = h('input', { type: 'text', id: 'folder-path', placeholder: '~/.claude/skills', autocomplete: 'off', 'aria-label': T.desktop.pathLabel });
  openDialog({ title: T.switcher.title, content: [
    app ? foundSkills() : null,
    app ? h('div', { class: 'switch-folder' },
      h('p', {}, T.desktop.folderHow),
      h('div', { class: 'dialog-actions dialog-actions-start' },
        h('button', { type: 'button', class: 'solid', id: 'open-folder', onclick: async () => { const path = await pickFolder(desktop); if (path) openFolder(path); else pathBox.focus(); } }, T.desktop.openFolder)),
      h('label', { class: 'dialog-note', for: 'folder-path' }, T.desktop.pathLabel),
      h('div', { class: 'dialog-actions dialog-actions-start' }, pathBox,
        h('button', { type: 'button', class: 'quiet', id: 'open-path', onclick: () => { if (pathBox.value.trim()) openFolder(pathBox.value.trim()); } }, T.desktop.openPath))) : null,
    h('p', {}, T.switcher.how),
    h('div', { class: 'dialog-actions dialog-actions-start' },
      h('button', { type: 'button', class: 'solid', onclick: () => folder.click() }, T.switcher.pickFolder),
      h('button', { type: 'button', class: 'solid', onclick: () => file.click() }, T.switcher.pickFile),
      folder, file),
    h('p', { class: 'dialog-note' }, T.switcher.scope),
    status,
    h('div', { class: 'dialog-actions' },
      onFirstExample() ? null
        : h('button', { type: 'button', class: 'quiet', id: 'back-to-example', onclick: () => replaceCarefully(importBundle(exampleText), 'example', []) }, T.switcher.backToExample),
      onSecondExample() ? null
        : h('button', { type: 'button', class: 'quiet', id: 'open-repetitive', onclick: openRepetitive }, T.shape.openRepetitive),
      onFamilyExample() ? null
        : h('button', { type: 'button', class: 'quiet', id: 'open-family', onclick: openFamily }, T.switcher.openFamily),
      h('button', { type: 'button', class: 'quiet', onclick: closeDialog }, T.switcher.close)),
  ] });
}

// ---------- the desktop app: a folder on the computer is the original ----------
let desktop = null, platform = '';

/** The skills found on this computer, filled in when the search ends: click one to open it alone, tick several of one place to open them together. */
function foundSkills() {
  const box = h('section', { class: 'found', id: 'found-skills', 'aria-live': 'polite' },
    h('h3', {}, T.found.title), h('p', { class: 'dialog-note' }, T.found.searching));
  (async () => {
    let found;
    try { found = await findSkills(desktop.fs, { home: await desktop.os.homedir(), recent: state.get().recent }); }
    catch { found = { groups: [], skipped: [] }; }
    if (!box.isConnected) return;
    const groups = found.groups.map(g => {
      const together = h('button', { type: 'button', class: 'solid found-together', hidden: true }, '');
      const boxes = g.skills.map(s => h('input', { type: 'checkbox', class: 'found-pick', value: s.folder, 'aria-label': T.found.pick(s.name) }));
      const section = h('div', { class: 'found-group', dataset: { dir: g.dir, kind: g.kind } },
        h('h4', {}, T.found.group(g), g.readOnly ? h('span', { class: 'found-ro' }, T.found.readOnly) : null),
        h('p', { class: 'found-where' }, g.dir),
        h('ul', {}, g.skills.map((s, i) => h('li', { class: 'found-skill' },
          boxes[i],
          h('button', { type: 'button', class: 'link found-open', title: s.dir, onclick: () => openFolder(s.dir) }, s.name),
          h('span', { class: 'found-words' }, T.found.words(s.words)),
          s.description ? h('span', { class: 'found-desc' }, s.description) : null))),
        h('div', { class: 'dialog-actions dialog-actions-start' }, together));
      const sync = () => {
        const chosen = boxes.filter(b => b.checked).map(b => b.value);
        together.hidden = chosen.length < 2;
        together.textContent = T.found.together(chosen.length);
        together.onclick = () => openFolder(g.dir, { only: chosen });
      };
      for (const b of boxes) b.addEventListener('change', () => {
        // several open together only from one place: a tick here clears the other places
        if (b.checked) for (const other of box.querySelectorAll('.found-group')) if (other !== section) for (const x of other.querySelectorAll('.found-pick:checked')) { x.checked = false; x.dispatchEvent(new Event('change')); }
        sync();
      });
      return section;
    });
    fill(box, h('h3', {}, T.found.title),
      groups.length ? groups : h('p', { class: 'dialog-note' }, T.found.none),
      found.skipped.length ? h('p', { class: 'dialog-note' }, T.found.skipped(found.skipped.join('、'))) : null);
  })();
  return box;
}
/** Remember a folder opened in the app, newest first, at most ten. */
function remember(root) {
  const r = root.replace(/\\/g, '/').replace(/\/+$/, '');
  state.set({ recent: [r, ...state.get().recent.filter(x => x !== r)].slice(0, 10) });
}
/** Drop the link to the folder: the workspace lands as it does in a browser, and the change is downloaded. */
function unlinkFolder() {
  state.set({ folder: null });
  dropNotice(n => n.id === 'desktop' || n.id === 'land');
  persist();
}
const noAccess = () => setNotice({ id: 'desktop', tone: 'warn', text: T.desktop.noAccess,
  actions: [
    ...(state.get().folder ? [{ label: T.desktop.unlink, run: unlinkFolder }] : []),
    ...(desktop && desktop.permissions ? [{ label: T.desktop.manage, run: () => desktop.permissions.manage().catch(() => {}) }] : []),
  ], dismiss: () => dropNotice('desktop') });
const refused = e => /^(EPERM|ENOSYS|ENOTSUP)/.test(String(e && e.message));

/** Open a folder on the computer as the workspace; it stays linked, and landings are written back to it. */
async function openFolder(root, { only = null } = {}) {
  if (!desktop || !desktop.fs) return;
  const shown = () => document.querySelector('#dialog-root .dialog-error');
  const refuse = message => { if (shown()) shown().textContent = message; else openSwitcher(message); };
  let got;
  setNotice({ id: 'reading', text: T.switcher.reading });
  try { got = await readFolder(desktop.fs, root, only ? { only } : {}); }
  catch (e) { dropNotice('reading'); if (refused(e)) { noAccess(); if (shown()) shown().textContent = T.desktop.noAccess; return; } return refuse(T.desktop.unreadable(String(e && e.message))); }
  dropNotice('reading');
  const read = readEntries(got.entries);
  if (!read.ok) return refuse(read.message);
  if (read.kind !== 'files') return refuse(T.intake.empty);
  remember(root);
  // A folder run by its own flow (a skill-bubble.config.json with landing: export, here or up to two
  // folders above) is opened as that config says and never linked: the page does not write it.
  const found = await governedConfig(root);
  const governed = found && found.config;
  const spec = found && bundleSpec(governed);
  if (spec) return offerBundle({ dir: found.dir, command: spec.command, file: spec.file }, () => openGoverned(read, got, governed));
  return openGoverned(read, got, governed, root, only);
}
/** Open what was read from a folder: linked for writing, unless its own flow governs it. */
function openGoverned(read, got, governed, root, only = null) {
  const refuse = message => { const shown = document.querySelector('#dialog-root .dialog-error'); if (shown) shown.textContent = message; else openSwitcher(message); };
  let ws;
  try { ws = openWorkspace({ files: read.files, ...(governed ? { config: governed } : {}) }); }
  catch { try { ws = governed ? openWorkspace({ files: read.files, config: { landing: 'export' } }) : null; } catch { ws = null; } }
  if (!ws) return refuse(T.intake.broken(''));
  if (!ws.tree.children.length) return refuse(T.intake.empty);
  const fromClaudeAi = ws.tree.children.filter(n => isSynced(got.base, n.file)).map(n => n.name);
  const fromPlugin = ws.tree.children.filter(n => isPlugin(got.base, n.file)).map(n => n.name);
  const notes = [...read.notes, ...(got.skipped.length ? [T.desktop.skipped(got.skipped.length)] : []), ...(fromClaudeAi.length ? [T.desktop.syncedOpen(fromClaudeAi.join('、'))] : []), ...(fromPlugin.length ? [T.desktop.pluginOpen(fromPlugin.join('、'))] : [])];
  if (governed) { replaceCarefully(ws, 'own', notes, null); setNotice({ id: 'desktop', text: T.desktop.governed, dismiss: () => dropNotice('desktop') }); return; }
  replaceCarefully(ws, 'own', notes, { root: root.replace(/\\/g, '/').replace(/\/+$/, ''), base: got.base, single: got.single, ...(only ? { only } : {}) });
}
/** The config of a folder that its own flow governs, and the folder that holds it: { config, dir }, or null. */
async function governedConfig(root) {
  let dir = root.replace(/\\/g, '/').replace(/\/+$/, '');
  for (let up = 0; up < 3 && dir; up++) {
    try {
      if (await desktop.fs.exists(`${dir}/skill-bubble.config.json`)) {
        const config = JSON.parse(await desktop.fs.readFile(`${dir}/skill-bubble.config.json`, 'utf8'));
        return config && config.landing === 'export' ? { config, dir } : null;
      }
    } catch { return null; }
    dir = dir.includes('/') ? dir.slice(0, dir.lastIndexOf('/')) : '';
  }
  return null;
}

/** Show the repository's own export command, and run it only on a press. */
function offerBundle(exporter, folderOnly) {
  openDialog({ title: T.desktop.bundleTitle, content: [
    h('p', {}, T.desktop.bundleHow),
    h('pre', { class: 'bundle-command' }, `${exporter.dir}\n$ ${exporter.command}\n→ ${exporter.file}`),
    h('p', { class: 'dialog-error', role: 'alert' }),
    h('div', { class: 'dialog-actions' },
      h('button', { type: 'button', class: 'quiet', id: 'governed-folder-only', onclick: () => { closeDialog(); folderOnly(); } }, T.desktop.bundleFolderOnly),
      h('button', { type: 'button', class: 'solid', id: 'run-bundle', onclick: () => { closeDialog(); exportBundleOf(exporter); } }, T.desktop.bundleRun)),
  ] });
}

/** Run a repository's own export and open the bundle it wrote; the workspace remembers how, for the next round. */
async function exportBundleOf(exporter) {
  if (!desktop || !desktop.fs || !desktop.childProcess) { noAccess(); return; }
  setNotice({ id: 'bundle', text: T.desktop.bundleRunning });
  let text, ws;
  try { text = await runBundle(desktop, { dir: exporter.dir, spec: exporter, platform }); ws = importBundle(text); }
  catch (e) {
    if (refused(e)) { dropNotice('bundle'); noAccess(); return; }
    setNotice({ id: 'bundle', tone: 'warn', text: T.desktop.bundleFailed(String(e && e.message).replace(/^EBUNDLE:\s*/, '')), dismiss: () => dropNotice('bundle') });
    return;
  }
  replaceCarefully(ws, 'own', [T.desktop.bundleDone(exporter.file)], null, exporter);
  setNotice({ id: 'bundle', text: T.desktop.bundleDone(exporter.file), dismiss: () => dropNotice('bundle') });
}
const reloadFolder = () => { const { folder } = state.get(); dropNotice('land'); if (folder) openFolder(folder.root); };

/**
 * Write a landing (or its undo) to the linked folder: only the files it changes, after backing up what
 * they replace. True when written, or when there is no folder; false, with a notice, when it was not.
 */
async function writeFolder(folder, before, after) {
  if (!folder) return true;
  if (!desktop || !desktop.fs) { noAccess(); return false; }
  const plan = planWrite({ base: folder.base, changes: Object.keys(after).map(path => ({ path, before: before[path] ?? null, after: after[path] ?? null })) });
  if (!plan.length) return true;
  // A one-skill folder holds that skill only: a new skill beside it would be outside what was opened.
  // What Claude Code syncs down from claude.ai is read here, never written: an edit there is lost at the next sync.
  const synced = syncedOf(plan);
  if (synced.length) {
    setNotice({ id: 'land', tone: 'warn', text: T.desktop.syncedLand(synced.join('、')), actions: [{ label: T.desktop.unlink, run: unlinkFolder }], dismiss: () => dropNotice('land') });
    return false;
  }
  const plugin = pluginOf(plan);
  if (plugin.length) {
    setNotice({ id: 'land', tone: 'warn', text: T.desktop.pluginLand(plugin.join('、')), actions: [{ label: T.desktop.unlink, run: unlinkFolder }], dismiss: () => dropNotice('land') });
    return false;
  }
  let existing = new Set();
  try { if (folder.only) existing = await existingTops(desktop.fs, folder.base, plan); }
  catch (e) { if (refused(e)) { noAccess(); return false; } }
  const outside = outsideOf(folder, plan, existing);
  if (outside.length) {
    setNotice({ id: 'land', tone: 'warn', text: folder.only ? T.desktop.notChosen(outside.join('、')) : T.desktop.outside(outside.join('、'), folder.base), dismiss: () => dropNotice('land') });
    return false;
  }
  let home, root, stamp;
  try {
    home = await desktop.os.homedir();
    root = backupRootFor(home, folder.base);
    stamp = stampOf(new Date().toISOString());
    const r = await writeBack(desktop, plan, { backupRoot: root, stamp });
    const where = `${root}/${stamp}`;
    setNotice({ id: 'written', text: T.desktop.written(r.written.length + r.trashed.length, where),
      actions: r.backups.length ? [{ label: T.desktop.showBackup(platform), run: () => desktop.shell.showItemInFolder(r.backups[0]).catch(() => {}) }] : [],
      dismiss: () => dropNotice('written') });
    return true;
  } catch (e) {
    const message = String(e && e.message);
    if (message.startsWith('ECHANGED')) {
      const rel = (e.drift || []).map(d => (plan.find(p => p.abs === d.abs) || { rel: d.abs }).rel).join('、');
      setNotice({ id: 'land', tone: 'warn', text: T.desktop.changed(rel), actions: [{ label: T.desktop.reload, run: reloadFolder }], dismiss: () => dropNotice('land') });
    } else if (refused(e)) noAccess();
    else if (message.startsWith('ETRASH')) setNotice({ id: 'land', tone: 'warn', text: T.desktop.trashFailed(message.replace(/^ETRASH:\s*/, '')), dismiss: () => dropNotice('land') });
    else setNotice({ id: 'land', tone: 'warn', text: T.desktop.writeFailed(message), dismiss: () => dropNotice('land') });
    return false;
  }
}

/**
 * The app's own icon: a few bubbles on a deep blue tile, the biggest one in the highlighter yellow the
 * page marks things with. No outlines: the bubbles touch, and that is the relation.
 */
function appIcon() {
  const c = document.createElement('canvas'); c.width = c.height = 256;
  const g = c.getContext('2d');
  const tile = g.createLinearGradient(0, 0, 256, 256);
  tile.addColorStop(0, '#2f4a78'); tile.addColorStop(1, '#1f3355');
  g.fillStyle = tile; g.beginPath(); g.roundRect(0, 0, 256, 256, 56); g.fill();
  const dot = (x, y, r, fill) => { g.fillStyle = fill; g.beginPath(); g.arc(x, y, r, 0, Math.PI * 2); g.fill(); };
  dot(84, 86, 34, '#8fb4ec');                     // the bubbles it relies on, in two lighter blues
  dot(186, 92, 24, '#c9dbf6');
  dot(78, 186, 22, '#c9dbf6');
  dot(134, 146, 62, '#ffd84a');                   // the one being looked at
  dot(116, 128, 16, 'rgba(255, 255, 255, 0.35)');  // a little light on it
  return c.toDataURL('image/png');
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
  if (read.kind === 'answer') { closeDialog(); importAnswer(read.text); return; }                  // an answer goes to its thread; it never replaces the skill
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
  try { downloads = window.claude ? await window.claude.use('downloads') : null; } catch { downloads = null; }
})();
// The desktop app: there or not, the page works the same; the app adds a folder on the computer.
(async () => {
  try { desktop = window.claude ? await window.claude.use('desktop') : null; } catch { desktop = null; }
  if (desktop && desktop.fs) {
    try { platform = await desktop.os.platform(); } catch { platform = ''; }
    state.set({ app: true });
    desktop.window && desktop.window.setOptions({ titleBarStyle: 'hiddenInset', dragHeight: 36, width: 1280, height: 820, minWidth: 900, minHeight: 600 }).catch(() => {});
    desktop.app && desktop.app.dock && desktop.app.dock.setIcon(appIcon()).catch(() => {});
  } else if (desktop && desktop.install) {
    try { state.set({ install: await desktop.install.state() }); } catch { /* no button */ }
  }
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
  currentRun = null; abortTurn = null;
  showWorkspace(found.session.ws, found.session.source, {
    suggestions: [...waited.suggestions, ...found.session.suggestions],
    threads: [...waited.threads, ...(found.session.threads || [])],
    candidates: found.session.candidates || [], signals: null,
    running: null, folder: found.session.folder || null, exporter: found.session.exporter || null, recent: found.session.recent || [],
    guideDone: found.session.guideDone || waited.guideDone,
  });
}
onSaveState({ kind: saver.kind(), saving: false, failed: false, conflict: false, held: saver.isHeld() });
if ((changedWhileLoading || openedWhileLoading) && !(found.session && openedWhileLoading)) saver.request();
