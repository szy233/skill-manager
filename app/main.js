// Boot and wiring: one state, and views that redraw from it.

import { importBundle } from '../core/index.js';
import { createState } from './state.js';
import { renderBar, renderNotices } from './chrome.js';
import { createMap } from './map.js';
import { renderPanel } from './panel.js';
import { h, fill } from './dom.js';
import { card, outline, outlineIndex, search, skillOf } from './viewmodel.js';
import { T } from './text.js';

const el = id => document.getElementById(id);
const state = createState({ ws: null, source: 'example', notices: [], skillId: null, focusId: null, openId: null });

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
  onSwitch() {},
  onHelp() {},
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

// ---------- redraw on change ----------
state.subscribe((next, prev) => {
  if (next.notices !== prev.notices) renderNotices(el('notices'), next.notices);
  if (!next.ws) return;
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
function showWorkspace(ws, source) {
  const first = ws.tree.children[0];
  state.set({ ws, source, skillId: first ? first.id : null, focusId: first ? first.id : null, openId: null });
}

map.resize();
try {
  const text = await (await fetch('app/example.json')).text();
  showWorkspace(importBundle(text), 'example');
} catch (e) {
  state.set({ notices: [{ id: 'boot', tone: 'warn', text: T.loadingFailed }] });
  throw e;
}
