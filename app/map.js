// The structure map: the node you are in sits in the middle, its parts around it, the way back up
// and to the left. It never draws the whole tree — only this neighbourhood — so a skill of any size
// stays light. A port of the first bubble map's layout, driven by viewmodel.outline.

import { T } from './text.js';

const NS = 'http://www.w3.org/2000/svg';
const PAGE = 47;                      // children drawn at once; the rest sit behind a "more" bubble
const GAP_DIR = -Math.PI * 0.75;      // the way back points up-left
const FONT = { center: '600 15px "Schibsted Grotesk", "PingFang SC", sans-serif', child: '500 13px "Schibsted Grotesk", "PingFang SC", sans-serif',
               grand: '400 11px "Schibsted Grotesk", "PingFang SC", sans-serif', anc: '400 12px "Schibsted Grotesk", "PingFang SC", sans-serif' };

const MARK_GLYPH = { rewrite: '改', merge: '并', add: '＋', retire: '删', move: '移', rename: '名', check: '看' };

/**
 * createMap(svgElement, { onFocus(id), onOpen(id) })
 * Returns { show(tree, focusId, { openId, refs, kindLabel }), setMarks(marks), setInset(px), zoomBy(f), fit(), resize(), parentOf(id) }.
 */
export function createMap(svgEl, { onFocus, onOpen }) {
  const d3 = window.d3;
  const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const svg = d3.select(svgEl);
  svg.selectAll('*').remove();
  const defs = svg.append('defs');
  defs.append('pattern').attr('id', 'hatch').attr('width', 6).attr('height', 6).attr('patternUnits', 'userSpaceOnUse').attr('patternTransform', 'rotate(45)')
    .call(p => { p.append('rect').attr('class', 'hatch-ground').attr('width', 6).attr('height', 6); p.append('line').attr('class', 'hatch-line').attr('x1', 0).attr('y1', 0).attr('x2', 0).attr('y2', 6); });
  const gRoot = svg.append('g');
  const gLinks = gRoot.append('g'), gRefs = gRoot.append('g'), gNodes = gRoot.append('g');
  let W = 900, H = 600, inset = 0;
  let index = new Map(), focus = null, openId = null, refsRaw = [], refIds = new Set(), marksRaw = new Map(), page = 0, positions = new Map(), lastR = 250, extent = { x0: -400, x1: 400, y0: -300, y1: 300 }, kindLabel = () => '';

  // Trackpad conventions: two-finger scroll pans, pinch zooms around the fingers; drag pans for a mouse.
  const zoom = d3.zoom().scaleExtent([0.35, 2.5]).clickDistance(5)
    .filter(e => e.type !== 'wheel' && e.type !== 'dblclick' && !e.button)
    .on('zoom', e => gRoot.attr('transform', e.transform));
  svg.call(zoom);
  const pointer = e => { const r = svgEl.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
  svgEl.addEventListener('wheel', e => {
    e.preventDefault();
    const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? H : 1;
    svg.interrupt('zoom');
    if (e.ctrlKey || e.metaKey) zoom.scaleBy(svg, Math.exp(-Math.max(-60, Math.min(60, e.deltaY * unit)) * 0.012), pointer(e));
    else { const k = d3.zoomTransform(svgEl).k; zoom.translateBy(svg, -e.deltaX * unit / k, -e.deltaY * unit / k); }
  }, { passive: false });
  let gestureK = 1;
  svgEl.addEventListener('gesturestart', e => { e.preventDefault(); gestureK = d3.zoomTransform(svgEl).k; });
  svgEl.addEventListener('gesturechange', e => { e.preventDefault(); zoom.scaleTo(svg, gestureK * e.scale, pointer(e)); });
  svgEl.addEventListener('gestureend', e => e.preventDefault());
  svg.on('click', e => { if (e.target === svgEl && focus && focus.parentId) onFocus(focus.parentId); });

  const ctx = document.createElement('canvas').getContext('2d');
  /** Break a name into at most maxLines lines no wider than maxW, ending with an ellipsis when cut. */
  function wrap(text, maxW, font, maxLines) {
    ctx.font = font;
    const tokens = text.match(/[一-鿿]|[^\s一-鿿]+\s*|\s+/g) || [text];
    const lines = []; let line = '';
    const pushHard = t => {          // one token wider than the line: cut it by characters
      let piece = '';
      for (const ch of t) { if (ctx.measureText(piece + ch).width > maxW && piece) { lines.push(piece); piece = ''; if (lines.length === maxLines) return ''; } piece += ch; }
      return piece;
    };
    for (const t of tokens) {
      if (lines.length === maxLines) break;
      const trial = line + t;
      if (ctx.measureText(trial.trimEnd()).width <= maxW) { line = trial; continue; }
      if (line) { lines.push(line.trimEnd()); line = ''; if (lines.length === maxLines) break; }
      line = ctx.measureText(t.trim()).width <= maxW ? t.trimStart() : pushHard(t.trim());
    }
    if (lines.length < maxLines && line) lines.push(line.trimEnd());
    const used = lines.join('').replace(/\s+/g, '').length, full = text.replace(/\s+/g, '').length;
    if (used < full && lines.length) {
      let last = lines[lines.length - 1];
      while (last.length > 1 && ctx.measureText(last + '…').width > maxW) last = last.slice(0, -1);
      lines[lines.length - 1] = last.trimEnd() + '…';
    }
    return lines;
  }

  function radius(n, role) {
    const leaf = !n.children.length;
    if (role === 'center') return n.kind === 'skill' ? 54 : 44;
    if (role === 'anc') return 15;
    if (role === 'more') return 16;
    let r = leaf ? Math.max(7, Math.min(17, 6 + Math.sqrt(n.size) * 0.42)) : Math.max(13, Math.min(32, 10 + Math.sqrt(n.size) * 0.3));
    if (role === 'grand') r = Math.max(5, r * 0.55);
    return r;
  }

  function layout() {
    const f = focus.node, items = [];
    const all = f.children;
    const paged = all.length > PAGE + 1;
    const pages = paged ? Math.ceil(all.length / PAGE) : 1;
    if (page >= pages) page = 0;
    const kids = paged ? all.slice(page * PAGE, page * PAGE + PAGE) : all;
    const grandTotal = kids.reduce((s, k) => s + k.children.length, 0);
    // the outer ring needs room: on a narrow field (a phone, or the drawer open) only the first ring is drawn
    const showGrand = !paged && kids.length + grandTotal <= 56 && grandTotal > 0 && Math.min(W - inset, H) >= 700;
    const hasUp = Boolean(focus.parentId);
    const span = hasUp ? Math.PI * 2 - 1.25 : Math.PI * 2;
    const start = hasUp ? GAP_DIR + 0.625 : -Math.PI / 2;
    const slots = kids.map(k => ({ node: k, weight: showGrand ? Math.max(1, Math.sqrt(k.children.length) * 1.15) : 1 }));
    if (paged) slots.push({ more: all.length - kids.length, weight: 1 });
    const total = slots.reduce((a, s) => a + s.weight, 0) || 1;
    // wide enough that neighbours on the ring do not overlap
    const room = slots.reduce((sum, s) => sum + 2 * (s.more ? 16 : radius(s.node, 'child')) + 10, 0) / span;
    const R1 = Math.max(185, Math.min(250, 130 + slots.length * 9), room) + (showGrand ? 10 : 0);
    const R2 = R1 + 150;
    items.push({ id: f.id, n: f, role: 'center', x: 0, y: 0, r: radius(f, 'center'), a: 0 });
    let acc = 0;
    for (const s of slots) {
      const a0 = start + (acc / total) * span, a1 = start + ((acc + s.weight) / total) * span;
      acc += s.weight;
      const a = hasUp || slots.length > 1 ? (a0 + a1) / 2 : a0;
      const at = { a, x: Math.cos(a) * R1, y: Math.sin(a) * R1, slot: (a1 - a0) * R1, parent: f.id };
      if (s.more) { items.push({ id: '\u0000more', more: s.more, n: { name: T.map.more(s.more), kind: 'more', children: [], size: 1, layer: 'open' }, role: 'more', r: 16, ...at }); continue; }
      const k = s.node;
      items.push({ id: k.id, n: k, role: 'child', r: radius(k, 'child'), ...at });
      if (showGrand && k.children.length) {
        const m = k.children.length, sub = (a1 - a0) * 0.92;
        k.children.forEach((g, j) => {
          const ga = m === 1 ? a : a - sub / 2 + (sub * (j + 0.5)) / m;
          items.push({ id: g.id, n: g, role: 'grand', parent: k.id, a: ga, x: Math.cos(ga) * R2, y: Math.sin(ga) * R2, r: radius(g, 'grand'), slot: (sub / m) * R2 });
        });
      }
    }
    let up = focus.parentId, dist = R1 * 0.78, prev = f.id;
    for (let i = 0; up && i < 2; i++) {
      const e = index.get(up);
      items.push({ id: e.node.id, n: e.node, role: 'anc', child: prev, a: GAP_DIR, x: Math.cos(GAP_DIR) * dist, y: Math.sin(GAP_DIR) * dist, r: 15 });
      prev = e.node.id; dist += 120; up = e.parentId;
    }
    return { items, R: showGrand ? R2 : R1 };
  }

  function labelFor(it) {
    const n = it.n;
    if (it.role === 'center') {
      return { lines: wrap(n.name, 250, FONT.center, 2), anchor: 'middle', dx: 0, dy: it.r + 20, lh: 19, sub: T.map.sub(kindLabel(n), n.size) };
    }
    const c = Math.cos(it.a), s = Math.sin(it.a), side = Math.abs(c) > 0.42;
    let maxW = it.role === 'grand' ? 118 : it.role === 'anc' ? 150 : 172;
    if (!side && it.slot) maxW = Math.min(maxW, Math.max(56, it.slot - 14));
    if (it.role === 'grand' && (it.slot < 26 || maxW < 64)) return null;
    const font = it.role === 'grand' ? FONT.grand : it.role === 'anc' ? FONT.anc : FONT.child;
    const lines = wrap(n.name, maxW, font, it.role === 'grand' ? 1 : 2);
    const lh = it.role === 'grand' ? 13 : 15, gap = it.r + 7;
    if (side) return { lines, anchor: c > 0 ? 'start' : 'end', dx: c > 0 ? gap : -gap, dy: s * it.r * 0.4 - (lines.length - 1) * lh / 2 + 4, lh };
    return { lines, anchor: 'middle', dx: 0, dy: s > 0 ? gap + 9 : -gap - (lines.length - 1) * lh - 4, lh };
  }

  /** The box, in map units, that holds every bubble and its label as they will be drawn. */
  function extentOf(items) {
    const box = { x0: Infinity, x1: -Infinity, y0: Infinity, y1: -Infinity };
    for (const it of items) {
      const L = labelFor(it);
      ctx.font = it.role === 'center' ? FONT.center : it.role === 'grand' ? FONT.grand : it.role === 'anc' ? FONT.anc : FONT.child;
      const w = L ? Math.max(0, ...L.lines.map(line => ctx.measureText(line).width)) : 0;
      const left = !L ? 0 : L.anchor === 'start' ? L.dx : L.anchor === 'end' ? L.dx - w : -w / 2;
      const top = L ? L.dy - L.lh : 0, bottom = L ? L.dy + L.lh * L.lines.length + (L.sub ? 16 : 0) : 0;
      box.x0 = Math.min(box.x0, it.x - it.r, it.x + left); box.x1 = Math.max(box.x1, it.x + it.r, it.x + left + w);
      box.y0 = Math.min(box.y0, it.y - it.r, it.y + top); box.y1 = Math.max(box.y1, it.y + it.r, it.y + bottom);
    }
    return box;
  }

  function activate(d) {
    if (d.role === 'more') { page += 1; draw(true); return; }
    if (d.role === 'center') { onOpen(d.id); return; }
    if (d.role === 'anc' || d.n.children.length) onFocus(d.id);
    else onOpen(d.id);
  }

  const isBox = n => n.kind === 'file' || n.kind === 'script';

  function draw(animate) {
    if (!focus) return;
    const { items, R } = layout();
    lastR = R;
    extent = extentOf(items);
    // A reference to something not on screen is marked on whatever stands in for it: the nearest
    // ancestor that is drawn.
    const onScreen = new Set(items.map(it => it.id));
    const standIn = id => { for (let e = index.get(id); e; e = index.get(e.parentId)) if (onScreen.has(e.node.id)) return e.node.id; return null; };
    refIds = new Set(refsRaw.map(standIn).filter(Boolean));
    // A change list's marks: on the bubble itself, or counted on the nearest ancestor that is drawn.
    const markAt = new Map();
    for (const [id, m] of marksRaw) {
      const at = standIn(id);
      if (!at) continue;
      const cur = markAt.get(at) || { kind: null, rejected: true, inside: 0 };
      if (at === id) cur.kind = m.kind; else cur.inside += 1;
      cur.rejected = cur.rejected && m.rejected;
      markAt.set(at, cur);
    }
    const prev = positions;
    const from = it => prev.get(it.id) || prev.get(it.parent) || (it.child && prev.get(it.child)) || { x: 0, y: 0, r: 0 };
    const dur = animate && !reduce ? 420 : 0;
    const t = svg.transition('layout').duration(dur).ease(d3.easeCubicInOut);

    const sel = gNodes.selectAll('g.node').data(items, d => d.id);
    sel.exit().classed('leaving', true).interrupt().transition(t).style('opacity', 0).remove();
    const ent = sel.enter().append('g').attr('tabindex', 0).attr('role', 'button')
      .attr('transform', d => { const s = from(d); return `translate(${s.x},${s.y})`; })
      .on('click', (e, d) => { e.stopPropagation(); activate(d); })
      .on('keydown', (e, d) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); activate(d); } });
    ent.append('circle').attr('class', 'ring').attr('r', 0);
    ent.each(function (d) {
      const g = d3.select(this);
      if (isBox(d.n)) g.append('rect').attr('class', 'shape');
      else g.append('circle').attr('class', 'shape').attr('r', 0);
    });
    ent.append('text').attr('class', 'count').attr('text-anchor', 'middle').attr('dy', 4);
    ent.append('text').attr('class', 'label');
    ent.append('title');
    const badge = ent.append('g').attr('class', 'mark');
    badge.append('circle').attr('r', 9);
    badge.append('text').attr('text-anchor', 'middle').attr('dy', 3.5);

    const all = ent.merge(sel);
    all.attr('class', d => ['node', d.role, d.n.children.length ? 'branch' : 'leaf', `layer-${d.n.layer}`,
                            d.id === openId ? 'open' : '', refIds.has(d.id) ? 'refhit' : '',
                            markAt.has(d.id) ? 'marked' : '', markAt.has(d.id) && markAt.get(d.id).rejected ? 'mark-rejected' : '',
                            markAt.has(d.id) && markAt.get(d.id).kind ? `mark-${markAt.get(d.id).kind}` : ''].filter(Boolean).join(' '))
      .attr('data-id', d => d.id).attr('data-kind', d => d.n.kind).attr('data-mark', d => (markAt.has(d.id) ? markAt.get(d.id).kind || 'inside' : null))
      .attr('aria-label', d => (markAt.has(d.id) ? `${d.n.name}（${T.map.marked}）` : d.n.name));
    all.select('g.mark').style('display', d => (markAt.has(d.id) ? null : 'none'))
      .attr('transform', d => `translate(${d.r * 0.72 + 5},${-(d.r * 0.72 + 5)})`)
      .select('text').text(d => { const m = markAt.get(d.id); return !m ? '' : m.kind ? MARK_GLYPH[m.kind] || '·' : String(m.inside); });
    all.select('title').text(d => d.n.name);
    all.select('text.count').text(d => (d.role === 'child' && d.n.children.length && !items.some(x => x.parent === d.id)) ? d.n.children.length : d.role === 'more' ? '…' : '');
    all.select('text.label').style('opacity', 0).each(function (d) {
      const L = labelFor(d), text = d3.select(this);
      text.selectAll('tspan').remove();
      if (!L) return;
      text.attr('text-anchor', L.anchor);
      L.lines.forEach((line, i) => text.append('tspan').attr('x', L.dx).attr('y', L.dy + i * L.lh).text(line));
      if (L.sub) text.append('tspan').attr('class', 'sub').attr('x', L.dx).attr('y', L.dy + L.lines.length * L.lh + 2).text(L.sub);
    });

    all.transition(t).attr('transform', d => `translate(${d.x},${d.y})`).style('opacity', 1);
    all.select('circle.shape').transition(t).attr('r', d => d.r);
    all.select('rect.shape').transition(t).attr('x', d => -d.r).attr('y', d => -d.r).attr('width', d => d.r * 2).attr('height', d => d.r * 2).attr('rx', d => Math.min(8, d.r * 0.35));
    all.select('circle.ring').transition(t).attr('r', d => d.r + 5);
    all.select('text.label').transition(t).delay(dur * 0.6).style('opacity', 1);

    const curve = (A, B) => { const mx = (A.x + B.x) / 2, my = (A.y + B.y) / 2, dx = B.x - A.x, dy = B.y - A.y; return `M${A.x},${A.y} Q${mx - dy * 0.12},${my + dx * 0.12} ${B.x},${B.y}`; };
    const at = new Map(items.map(it => [it.id, it]));
    const links = items.filter(it => it.parent || it.child).map(it => (it.parent ? { id: it.id, a: it.parent, b: it.id, back: false } : { id: it.id, a: it.id, b: it.child, back: true }));
    const ls = gLinks.selectAll('path.link').data(links, d => d.id);
    ls.exit().remove();
    ls.enter().append('path').attr('d', d => { const s = from(at.get(d.id)); return curve(s, s); })
      .merge(ls).attr('class', d => 'link' + (d.back ? ' toanc' : ''))
      .transition(t).attr('d', d => curve(at.get(d.a), at.get(d.b)));

    positions = new Map(items.map(it => [it.id, { x: it.x, y: it.y, r: it.r }]));
    gRefs.selectAll('path').remove();
    const source = openId && positions.get(openId);
    if (source) {
      for (const id of refIds) {
        const target = positions.get(id);
        if (!target || id === openId) continue;
        const mx = (source.x + target.x) / 2, my = (source.y + target.y) / 2, dx = target.x - source.x, dy = target.y - source.y;
        gRefs.append('path').attr('class', 'ref').attr('d', `M${source.x},${source.y} Q${mx + dy * 0.25},${my - dx * 0.25} ${target.x},${target.y}`)
          .style('opacity', 0).transition(t).delay(dur).style('opacity', 1);
      }
    }
    fit(dur);
  }

  /** Scale and place the drawing so everything in `extent` sits inside the part of the map the drawer leaves free. */
  function fit(dur = 0) {
    const w = Math.max(240, W - inset), pad = 18;
    const k = Math.max(0.5, Math.min(1.15, (w - pad * 2) / (extent.x1 - extent.x0), (H - pad * 2) / (extent.y1 - extent.y0)));
    const target = d3.zoomIdentity.translate(w / 2 - k * (extent.x0 + extent.x1) / 2, H / 2 - k * (extent.y0 + extent.y1) / 2).scale(k);
    (dur ? svg.transition('zoom').duration(dur).ease(d3.easeCubicInOut) : svg).call(zoom.transform, target);
  }

  function resize() {
    const r = svgEl.getBoundingClientRect();
    W = Math.max(r.width, 240); H = Math.max(r.height, 240);
    if (focus) fit(0);
  }

  return {
    /**
     * Draw `tree` (viewmodel.outline) focused on focusId. `openId` is the unit open in the drawer and
     * `refs` the ids it points at or is pointed at by; both are marked where they are on screen.
     */
    show(tree, focusId, { openId: open = null, refs = [], kindLabel: label = () => '' } = {}) {
      const next = new Map();
      (function visit(node, parentId) { next.set(node.id, { node, parentId }); for (const c of node.children) visit(c, node.id); })(tree, null);
      const target = next.get(focusId) || next.get(tree.id);
      if (!focus || focus.node.id !== target.node.id) page = 0;
      index = next; focus = target; openId = open; refsRaw = refs; kindLabel = label;
      draw(positions.size > 0);
    },
    /** Marks for a change list: Map<nodeId, { kind, rejected }>. Redraws when a tree is shown. */
    setMarks(marks) { marksRaw = marks || new Map(); if (focus) draw(false); },
    setInset(px) { if (px !== inset) { inset = px; if (focus) fit(reduce ? 0 : 200); } },
    zoomBy(f) { svg.transition('zoom').duration(reduce ? 0 : 160).call(zoom.scaleBy, f, [(W - inset) / 2, H / 2]); },
    fit: () => fit(reduce ? 0 : 200),
    resize,
    parentOf: id => (index.get(id) || {}).parentId || null,
  };
}
