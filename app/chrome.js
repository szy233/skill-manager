// The top bar and the notices under it.

import { h, fill } from './dom.js';
import { summary, budgetBars } from './viewmodel.js';
import { T } from './text.js';

const number = n => n.toLocaleString('en-US');

/** One budget group: a thin track, and "now / cap" beside it. */
function budget(bar, skillNames, onBudget) {
  const width = Math.min(100, Math.round(bar.ratio * 100));
  return h('button', { type: 'button', class: `budget budget-${bar.state}`, title: `${T.budgetHint[bar.state]} ${T.cap.open}`, dataset: { key: bar.key }, onclick: () => onBudget(bar.key) },
    h('span', { class: 'budget-label' }, skillNames.length === 1 && skillNames[0] === bar.label ? T.budgetLabel : bar.label),   // one skill: do not say its name twice
    h('span', { class: 'budget-track', 'aria-hidden': 'true' }, h('span', { class: 'budget-fill', style: `width:${width}%` })),
    h('span', { class: 'budget-count' }, `${number(bar.now)} / ${number(bar.cap)} ${T.wordsUnit}`),
    bar.state !== 'ok' ? h('span', { class: 'budget-flag' }, T.budgetFlag[bar.state]) : null);
}

/**
 * Draw the top bar for a workspace.
 * actions: { onSwitch(), onHelp(), onTidy(), onBudget(key), onInstall(), onReloadFolder(), onUnlinkFolder() }
 * app: { install: 'available' | …, folder: { root, base } | null, app: bool } — the desktop app's part of the bar; a
 * workspace linked to a folder shows the link anywhere, and outside the app offers to drop it
 */
export function renderBar(bar, ws, actions, app = {}) {
  const s = summary(ws);
  fill(bar,
    h('span', { class: 'wordmark' }, T.appName),
    h('div', { class: 'bar-skills' }, s.skills.map(skill =>
      h('span', { class: 'bar-skill', dataset: { skill: skill.id } },
        h('span', { class: 'bar-skill-name' }, skill.name),
        h('span', { class: 'bar-skill-size' }, T.units(skill.units))))),
    s.governed ? h('span', { class: 'tag', title: T.governedHint }, T.governed) : null,
    h('div', { class: 'bar-budgets' }, budgetBars(ws).map(b => budget(b, s.skills.map(x => x.name), actions.onBudget))),
    h('button', { type: 'button', class: 'quiet', id: 'tidy', title: T.shape.tidyHint.quiet, onclick: actions.onTidy }, T.shape.tidy),
    app.folder ? h('span', { class: 'bar-folder', title: app.app ? T.desktop.folderHint : T.desktop.unlinkHint }, app.folder.root,
      app.app ? h('button', { type: 'button', class: 'link', id: 'reload-folder', onclick: actions.onReloadFolder }, T.desktop.reload)
        : h('button', { type: 'button', class: 'link', id: 'unlink-folder', onclick: actions.onUnlinkFolder }, T.desktop.unlink)) : null,
    h('div', { class: 'bar-actions' },
      app.install === 'available' ? h('button', { type: 'button', class: 'quiet', id: 'install-app', title: T.desktop.installHint, onclick: actions.onInstall }, T.desktop.install) : null,
      app.app && app.exporter ? h('button', { type: 'button', class: 'quiet', id: 'rerun-bundle', title: T.desktop.rerunHint(app.exporter.command), onclick: actions.onRerunBundle }, T.desktop.rerun) : null,
      h('button', { type: 'button', class: 'quiet', id: 'switch-skill', onclick: actions.onSwitch }, T.switchSkill),
      h('button', { type: 'button', class: 'quiet', id: 'open-help', onclick: actions.onHelp }, T.help)));
}

/**
 * Draw the notices: short lines under the bar that say something the person should know.
 * notices: [{ id, text, tone: 'plain' | 'warn', action?: { label, run }, actions?: [{ label, run }], dismiss?: fn }]
 */
export function renderNotices(root, notices) {
  fill(root, notices.map(n =>
    h('p', { class: `notice notice-${n.tone || 'plain'}`, dataset: { notice: n.id }, role: n.tone === 'warn' ? 'alert' : 'status' },
      h('span', { class: 'notice-text' }, n.text),
      [...(n.action ? [n.action] : []), ...(n.actions || [])].map(a => h('button', { type: 'button', class: 'link', onclick: a.run }, a.label)),
      n.dismiss ? h('button', { type: 'button', class: 'link', 'aria-label': T.dismiss, onclick: n.dismiss }, T.dismiss) : null)));
}

// ---------- dialogs ----------
let closeCurrent = null;
export const dialogIsOpen = () => closeCurrent !== null;
export function closeDialog() { if (closeCurrent) closeCurrent(); }

/**
 * Open the page's one dialog. `content` is a list of nodes; returns { body, close }.
 * Escape and a click outside close it. Opening a dialog while one is open replaces it.
 */
export function openDialog({ title, content, onClose }) {
  if (closeCurrent) closeCurrent();
  const root = document.getElementById('dialog-root');
  const opener = document.activeElement;
  const body = h('div', { class: 'dialog-body' }, content);
  const box = h('div', { class: 'dialog', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'dialog-title', tabindex: '-1' },
    h('h3', { id: 'dialog-title' }, title), body);
  const backdrop = h('div', { class: 'dialog-backdrop' }, box);
  const close = () => {
    if (closeCurrent !== close) return;
    closeCurrent = null;
    backdrop.remove();
    document.removeEventListener('keydown', onKey, true);
    if (opener && opener.focus) opener.focus();
    if (onClose) onClose();
  };
  const onKey = e => {
    if (e.key === 'Escape') { e.stopPropagation(); close(); return; }
    if (e.key !== 'Tab') return;                                   // keep the keyboard inside the dialog
    const stops = [...box.querySelectorAll('button:not([disabled]), input:not([hidden]), textarea, a[href]')];
    if (!stops.length) return;
    const first = stops[0], last = stops[stops.length - 1];
    if (e.shiftKey && (document.activeElement === first || document.activeElement === box)) { e.preventDefault(); last.focus(); }
    else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
  };
  backdrop.addEventListener('mousedown', e => { if (e.target === backdrop) close(); });
  document.addEventListener('keydown', onKey, true);
  closeCurrent = close;
  root.append(backdrop);
  box.focus();
  return { body, close };
}
