// Boot: open the example at once, then (later tasks) swap in what the person saved.

import { importBundle } from '../core/index.js';
import { createState } from './state.js';
import { renderBar, renderNotices } from './chrome.js';
import { T } from './text.js';

const el = id => document.getElementById(id);
const state = createState({ ws: null, source: 'example', notices: [] });

const actions = {
  onSwitch() {},
  onHelp() {},
};

state.subscribe((next, prev) => {
  if (next.ws && next.ws !== prev.ws) renderBar(el('bar'), next.ws, actions);
  if (next.notices !== prev.notices) renderNotices(el('notices'), next.notices);
});

try {
  const text = await (await fetch('app/example.json')).text();
  state.set({ ws: importBundle(text), source: 'example' });
} catch (e) {
  state.set({ notices: [{ id: 'boot', tone: 'warn', text: T.loadingFailed }] });
  throw e;
}
