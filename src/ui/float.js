/**
 * @file Every floating card can be dragged by its grip, minimised to a bar,
 * brought to the front with a click, and put back where it started. Where a
 * card was left is remembered per browser, so a stream layout survives a
 * reload. Nothing here knows what a card holds.
 * @module ui/float
 */

import { el } from './dom.js';

/** localStorage key prefix. @type {string} */
const PREFIX = 'lumenwild.float.';
/** Margin kept between a card and the viewport edge, in pixels. @type {number} */
const EDGE = 4;
/** Pixels of pointer travel before a press becomes a drag. @type {number} */
const SLOP = 4;
/** Front-most z-index so far; every press on a card takes the next one. @type {number} */
let top = 60;
/** The viewport, or a stand-in when the panels are built headless for a suite. @type {Object} */
const view = typeof window === 'undefined' ? { innerWidth: 1280, innerHeight: 800, addEventListener() {}, removeEventListener() {} } : window;

/**
 * Read a remembered layout.
 * @param {string} key Card key.
 * @returns {{x?: number, y?: number, collapsed?: boolean}} The layout, or `{}`.
 */
function recall(key) {
  try { return JSON.parse(globalThis.localStorage.getItem(PREFIX + key) || '{}') || {}; } catch { return {}; }
}

/**
 * Remember a layout.
 * @param {string} key Card key. @param {Object} layout `{ x, y, collapsed }`.
 * @returns {void}
 */
function keep(key, layout) {
  try { globalThis.localStorage.setItem(PREFIX + key, JSON.stringify(layout)); } catch { /* private mode, or headless */ }
}

/**
 * Make a card float: draggable, minimisable, raisable, resettable.
 * @param {HTMLElement} node The card; must be `position: fixed`.
 * @param {Object} options Options.
 * @param {string} options.key Storage key, unique per card.
 * @param {string} [options.title] Shown on the grip and on the minimised bar.
 * @param {HTMLElement} [options.handle] Drag from this existing element instead of a new grip.
 * @returns {{collapse: Function, reset: Function, dispose: Function}} Handle.
 */
export function makeFloating(node, { key, title = '', handle }) {
  const layout = recall(key);
  let moved = false;
  let press = null;

  const grip = handle || el('div', 'float-grip');
  grip.classList.add('float-handle');
  const controls = el('span', 'float-controls');
  const label = handle ? null : el('span', 'float-title', title);
  const reset = el('button', 'float-btn float-reset', '⌂');
  reset.type = 'button'; reset.title = 'Put this back where it started'; reset.hidden = true;
  const min = el('button', 'float-btn float-min', '–');
  min.type = 'button'; min.title = 'Minimise';
  controls.append(reset, min);
  if (label) grip.append(label);
  grip.append(controls);
  if (!handle) node.prepend(grip);
  node.classList.add('is-floating');

  /** Keep the card on screen. @param {number} x Left. @param {number} y Top. @returns {{x: number, y: number}} Clamped. */
  const clamp = (x, y) => {
    const r = node.getBoundingClientRect();
    return {
      x: Math.max(EDGE, Math.min(view.innerWidth - Math.min(r.width, 120), x)),
      y: Math.max(EDGE, Math.min(view.innerHeight - 32, y)),
    };
  };
  /** Pin the card at a viewport point. @param {number} x Left. @param {number} y Top. @returns {void} */
  const place = (x, y) => {
    const p = clamp(x, y);
    node.style.left = `${p.x}px`; node.style.top = `${p.y}px`;
    node.style.right = 'auto'; node.style.bottom = 'auto'; node.style.transform = 'none';
    node.style.maxHeight = `calc(100vh - ${p.y + EDGE}px)`;
    node.classList.add('is-moved');
    moved = true; reset.hidden = false;
    layout.x = p.x; layout.y = p.y; keep(key, layout);
  };
  /** Raise above every other card. @returns {void} */
  const raise = () => { top += 1; node.style.zIndex = String(top); };
  /** Fold to the grip alone, or unfold. @param {boolean} [on] Force a state. @returns {void} */
  const collapse = (on = !node.classList.contains('is-collapsed')) => {
    node.classList.toggle('is-collapsed', on);
    min.textContent = on ? '+' : '–';
    min.title = on ? 'Expand' : 'Minimise';
    layout.collapsed = on; keep(key, layout);
  };
  /** Forget the drag and go back to the stylesheet's place. @returns {void} */
  const restore = () => {
    for (const p of ['left', 'top', 'right', 'bottom', 'transform', 'maxHeight']) node.style[p] = '';
    node.classList.remove('is-moved');
    moved = false; reset.hidden = true;
    delete layout.x; delete layout.y; keep(key, layout);
  };

  const onDown = (e) => {
    if (e.button !== 0 || e.target.closest('button, input, textarea, select, a, [contenteditable]')) return;
    const r = node.getBoundingClientRect();
    press = { id: e.pointerId, sx: e.clientX, sy: e.clientY, ox: r.left, oy: r.top, dragging: false };
    grip.setPointerCapture(e.pointerId);
  };
  const onMove = (e) => {
    if (!press || e.pointerId !== press.id) return;
    const dx = e.clientX - press.sx, dy = e.clientY - press.sy;
    if (!press.dragging && Math.hypot(dx, dy) < SLOP) return;
    press.dragging = true;
    node.classList.add('is-dragging');
    place(press.ox + dx, press.oy + dy);
    e.preventDefault();
  };
  const onUp = (e) => {
    if (!press || e.pointerId !== press.id) return;
    node.classList.remove('is-dragging');
    press = null;
  };
  const onResize = () => { if (moved) place(layout.x, layout.y); };

  grip.addEventListener('pointerdown', onDown);
  grip.addEventListener('pointermove', onMove);
  grip.addEventListener('pointerup', onUp);
  grip.addEventListener('pointercancel', onUp);
  grip.addEventListener('dblclick', (e) => { if (!e.target.closest('button, input, textarea')) collapse(); });
  node.addEventListener('pointerdown', raise, true);
  min.addEventListener('click', () => collapse());
  reset.addEventListener('click', restore);
  view.addEventListener('resize', onResize);

  if (typeof layout.x === 'number' && typeof layout.y === 'number') place(layout.x, layout.y);
  if (layout.collapsed) collapse(true);

  return {
    collapse,
    reset: restore,
    /** Detach listeners. @returns {void} */
    dispose() { view.removeEventListener('resize', onResize); node.removeEventListener('pointerdown', raise, true); },
  };
}
