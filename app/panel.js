// The unit drawer: one unit's text, what it is, and its references grouped by what they are for.

import { h, fill } from './dom.js';
import { T } from './text.js';

const ALLOWED_TAGS = ['p', 'br', 'strong', 'em', 'del', 'code', 'pre', 'ul', 'ol', 'li', 'blockquote', 'hr',
                      'table', 'thead', 'tbody', 'tr', 'th', 'td', 'a', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6'];

/**
 * A skill's text as DOM. The text is the skill author's, not ours: it is rendered as markdown and then
 * stripped to a short list of harmless tags, with links kept only when they are plain https.
 * Without the two libraries it is shown as it was written.
 */
export function textBlock(text) {
  const box = h('div', { class: 'unit-text' });
  if (window.marked && window.DOMPurify) {
    const html = window.marked.parse(text, { gfm: true, breaks: false, async: false });
    box.innerHTML = window.DOMPurify.sanitize(html, { ALLOWED_TAGS, ALLOWED_ATTR: ['href', 'start'], ALLOWED_URI_REGEXP: /^https:\/\//i });
    for (const a of box.querySelectorAll('a')) { if (!a.getAttribute('href')) a.replaceWith(...a.childNodes); else { a.setAttribute('target', '_blank'); a.setAttribute('rel', 'noopener noreferrer'); } }
  } else {
    box.classList.add('unit-text-plain');
    box.textContent = text;
  }
  return box;
}

function refGroups(title, groups, onOpen) {
  if (!groups.length) return null;
  return h('section', { class: 'refs' },
    h('h4', {}, title),
    groups.map(g => h('div', { class: 'ref-group', dataset: { type: g.type } },
      h('p', { class: 'ref-label' }, g.label),
      h('ul', {}, g.items.map(item => h('li', {},
        item.id
          ? h('button', { type: 'button', class: 'ref-item', onclick: () => onOpen(item.id) },
              h('span', { class: 'ref-name' }, item.name), item.where ? h('span', { class: 'ref-where' }, item.where) : null)
          : h('span', { class: 'ref-item ref-item-plain', title: T.panel.outside }, h('span', { class: 'ref-name' }, item.name))))))));
}

/** Draw a card (viewmodel.card) into the drawer. actions: { onOpen(id), onClose() } */
export function renderPanel(el, card, { onOpen, onClose }) {
  fill(el,
    h('header', { class: 'drawer-head' },
      h('nav', { class: 'crumbs', 'aria-label': '位置' }, card.crumbs.map(c =>
        h('button', { type: 'button', class: 'crumb', onclick: () => onOpen(c.id) }, c.name))),
      h('button', { type: 'button', class: 'quiet drawer-close', onclick: onClose }, T.panel.close)),
    h('h3', { class: 'unit-title' }, card.title),
    h('p', { class: 'unit-chips' },
      h('span', { class: 'chip' }, card.kindLabel),
      h('span', { class: `chip chip-${card.layer}` }, card.layerLabel),
      card.guarded ? h('span', { class: 'chip chip-guarded' }, T.panel.guarded) : null,
      h('span', { class: 'unit-words' }, T.panel.words(card.words))),
    card.text ? textBlock(card.text) : null,
    card.children.length ? h('section', { class: 'parts' },
      h('h4', {}, T.panel.parts),
      h('ul', {}, card.children.map(c => h('li', {},
        h('button', { type: 'button', class: 'ref-item', onclick: () => onOpen(c.id) },
          h('span', { class: 'ref-name' }, c.name), h('span', { class: 'ref-where' }, T.panel.words(c.words))))))) : null,
    refGroups(T.panel.out, card.out, onOpen),
    refGroups(T.panel.in, card.in, onOpen));
  el.scrollTop = 0;
}
