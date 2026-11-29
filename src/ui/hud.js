/**
 * @file Flat DOM heads-up display for Lumenwild: crosshair, material hotbar,
 * lumen meter, inventory counts, day clock, FPS readout, a collapsible controls
 * card, a lore panel and the save / load / reset / ask actions. One shallow
 * subtree inside the given root; `dispose()` removes every node and listener.
 * @module ui/hud
 *
 * CSS contract — `src/ui/hud.css` owns these class names, readable at 360px:
 * .hud .hud-crosshair .hud-top .hud-clock .hud-clock-time .hud-clock-phase
 * .hud-fps .hud-left .hud-meter .hud-meter-fill .hud-meter-label .hud-inventory
 * .hud-inv-row .hud-inv-key .hud-inv-count .hud-inv-empty .hud-right .hud-card
 * .hud-card-toggle .hud-card-body .is-collapsed .hud-controls .hud-hint-row
 * .hud-hint-key .hud-hint-text .hud-lore .hud-lore-body .is-loading
 * .hud-actions .hud-btn .hud-hotbar .hud-slot .is-active .hud-slot-swatch
 * .hud-slot-key .hud-slot-name .hud-target .hud-status. The clock carries
 * `data-phase="dawn|day|dusk|night"`, slots carry `data-mat`. Swatch colours,
 * meter width and every `hidden` toggle come from JS (CSS must keep [hidden]
 * display:none), and JS owns the inline height/opacity of `.hud-card-body`, so
 * CSS must not set `display` on `.is-collapsed .hud-card-body`.
 */

import gsap from 'gsap';
import { MATERIALS, PLACEABLE } from '../core/constants.js';

/** Seconds a panel fade or collapse takes when motion is allowed. @type {number} */ const FADE = 0.22;
/** Seconds a status message holds before fading out. @type {number} */ const STATUS_HOLD = 2.6;
/** Shown while a lore request is in flight. @type {string} */ const LORE_PENDING = 'Listening to the wind…';
/** Day-phase bands `[startPhase, key, label]`, ascending; 0 is midnight. @type {ReadonlyArray<Array>} */
const PHASE_BANDS = Object.freeze([[0.0, 'night', 'Deep night'], [0.22, 'dawn', 'Dawn'],
  [0.3, 'day', 'Daylight'], [0.72, 'dusk', 'Dusk'], [0.82, 'night', 'Night']]);
/** Controls-card rows `[keys, description]`. @type {ReadonlyArray<Array<string>>} */
const CONTROL_HINTS = Object.freeze([['W A S D', 'Move'], ['Shift', 'Sprint'], ['Space', 'Jump / swim up'],
  ['Mouse', 'Look (click to lock)'], ['Left click', 'Break cell'], ['Right click', 'Place cell'],
  ['1 – 8', 'Pick material'], ['H', 'Hide / show panels'], ['Touch', 'Stick / look drag']]);
/** Action buttons `[label, hook name]`. @type {ReadonlyArray<Array<string>>} */
const ACTIONS = Object.freeze([['Save', 'onSave'], ['Load', 'onLoad'], ['Reset', 'onReset'], ['Ask', 'onAsk']]);

/** Convert a packed 0xRRGGBB tint into a `#rrggbb` CSS colour. @returns {string} */
function cssColor(tint) {
  return '#' + (tint & 0xffffff).toString(16).padStart(6, '0');
}

/** Wrap a phase into 0..1 and resolve its band. @returns {{phase: number, key: string, label: string}} */
function resolvePhase(phase) {
  const p = Number.isFinite(phase) ? ((phase % 1) + 1) % 1 : 0;
  let band = PHASE_BANDS[0];
  for (let i = 0; i < PHASE_BANDS.length; i += 1) if (p >= PHASE_BANDS[i][0]) band = PHASE_BANDS[i];
  return { phase: p, key: band[1], label: band[2] };
}

/** Static skeleton; every interpolated value comes from module constants only. @type {string} */
const SKELETON = [
  '<div class="hud-crosshair"></div><div class="hud-top"><div class="hud-clock">',
  '<span class="hud-clock-time">--:--</span><span class="hud-clock-phase"></span></div>',
  '<div class="hud-fps">-- fps</div></div><div class="hud-left"><div class="hud-meter"',
  ' role="progressbar" aria-label="Lumen charge" aria-valuemin="0" aria-valuemax="100">',
  '<i class="hud-meter-fill"></i><span class="hud-meter-label">Lumen 0%</span></div>',
  '<div class="hud-inventory"><p class="hud-inv-empty">Pack empty</p></div></div>',
  '<div class="hud-right"><section class="hud-card hud-controls">',
  '<button type="button" class="hud-card-toggle" aria-expanded="true">Controls</button>',
  '<div class="hud-card-body">',
  CONTROL_HINTS.map((h) => `<div class="hud-hint-row"><kbd class="hud-hint-key">${h[0]}</kbd>` +
    `<span class="hud-hint-text">${h[1]}</span></div>`).join(''),
  '</div></section><section class="hud-card hud-lore" hidden>',
  '<h2 class="hud-card-toggle">Field notes</h2><p class="hud-lore-body"></p></section>',
  '<div class="hud-actions">',
  ACTIONS.map((a) => `<button type="button" class="hud-btn" data-hook="${a[1]}">${a[0]}</button>`).join(''),
  '</div></div><div class="hud-hotbar">',
  PLACEABLE.map((id, i) => `<button type="button" class="hud-slot" data-mat="${id}" title="${MATERIALS[id].name}">` +
    `<i class="hud-slot-swatch" style="background:${cssColor(MATERIALS[id].tint)}"></i>` +
    `<b class="hud-slot-key">${i < 9 ? i + 1 : ''}</b>` +
    `<span class="hud-slot-name">${MATERIALS[id].name}</span></button>`).join(''),
  '</div><div class="hud-target" hidden></div><div class="hud-status" role="status" hidden></div>',
].join('');

/**
 * The heads-up display. Every setter is safe to call once per frame: values are
 * cached and the DOM is only touched when what it renders actually changes, so
 * nothing is allocated per frame. GSAP drives the panel transitions, and each
 * tween collapses to an instant state change under `prefers-reduced-motion`.
 */
export class Hud {
  /**
   * @param {HTMLElement|string} root Container, or a selector for one, to build inside.
   * @param {{ onSelectMaterial?: Function, onSave?: Function, onLoad?: Function,
   *           onAsk?: Function, onReset?: Function }} [hooks] Host callbacks.
   */
  constructor(root, hooks = {}) {
    const host = typeof root === 'string' ? document.querySelector(root) : root;
    this.root = host || document.body;
    this.hooks = hooks || {};
    /** Listeners as `[node, type, handler]`. @type {Array<Array>} */ this.listeners = [];
    /** Hotbar buttons by material id. @type {Map<number, HTMLElement>} */ this.slots = new Map();
    /** Inventory rows by yield key. @type {Map<string, Object>} */ this.invRows = new Map();
    /** Selected hotbar material id. @type {number} */ this.selected = PLACEABLE[0];
    this.motionQuery = typeof window.matchMedia === 'function'
      ? window.matchMedia('(prefers-reduced-motion: reduce)') : null;
    this.reducedMotion = this.motionQuery ? this.motionQuery.matches : false;
    this.statusHide = null;
    this.invStamp = 0; this.lumenPct = -1; this.fpsValue = -1;
    this.phaseKey = ''; this.clockValue = ''; this.targetKey = '';
    this._build(); this._bind();
    this.setLumen(0); this.setPhase(0);
  }
  /** Register a DOM listener that `dispose()` will remove. @returns {void} */
  _on(node, type, handler) {
    node.addEventListener(type, handler);
    this.listeners.push([node, type, handler]);
  }
  /** Invoke a hook without letting a host fault break the HUD. @returns {void} */
  _call(name, arg) {
    const fn = this.hooks[name];
    if (typeof fn !== 'function') return;
    try { fn(arg); } catch (err) { console.error('[hud] hook "' + name + '" threw', err); }
  }
  /** Instantiate the skeleton and cache the nodes the setters write to. @returns {void} */
  _build() {
    this.el = document.createElement('div');
    this.el.className = 'hud';
    this.el.innerHTML = SKELETON;
    const q = (sel) => this.el.querySelector(sel);
    this.clock = q('.hud-clock'); this.clockTime = q('.hud-clock-time'); this.fps = q('.hud-fps');
    this.clockPhase = q('.hud-clock-phase'); this.meter = q('.hud-meter'); this.meterFill = q('.hud-meter-fill');
    this.meterLabel = q('.hud-meter-label'); this.inventory = q('.hud-inventory'); this.loreCard = q('.hud-lore');
    this.invEmpty = q('.hud-inv-empty'); this.controlsCard = q('.hud-controls'); this.target = q('.hud-target');
    this.controlsToggle = q('.hud-controls .hud-card-toggle'); this.controlsBody = q('.hud-card-body');
    this.loreBody = q('.hud-lore-body'); this.status = q('.hud-status');
    this.root.appendChild(this.el);
  }
  /** Wire the hotbar, action buttons, controls toggle and number keys. @returns {void} */
  _bind() {
    for (const slot of this.el.querySelectorAll('.hud-slot')) {
      const id = Number(slot.dataset.mat);
      this.slots.set(id, slot);
      this._on(slot, 'click', () => this.selectMaterial(id));
    }
    for (const btn of this.el.querySelectorAll('.hud-btn')) {
      const name = btn.dataset.hook;
      this._on(btn, 'click', () => { if (name === 'onAsk') this.showLore(null); this._call(name); });
    }
    this._on(this.controlsToggle, 'click', () => this._toggleControls());
    this._on(window, 'keydown', (e) => {
      if (e.repeat || e.ctrlKey || e.metaKey || e.altKey) return;
      const tag = e.target && e.target.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA') return;
      const n = Number.parseInt(e.key, 10);
      if (Number.isInteger(n) && n >= 1 && n <= PLACEABLE.length) this.selectMaterial(PLACEABLE[n - 1]);
    });
    if (this.motionQuery && typeof this.motionQuery.addEventListener === 'function') {
      this._on(this.motionQuery, 'change', (e) => { this.reducedMotion = e.matches; });
    }
    this._paintSlots();
  }
  /** Fade a node in or out, honouring the reduced-motion preference. @returns {void} */
  _fade(node, show) {
    gsap.killTweensOf(node);
    if (this.reducedMotion) { node.style.opacity = show ? '1' : ''; node.hidden = !show; return; }
    if (show) {
      node.hidden = false;
      gsap.fromTo(node, { opacity: 0 }, { opacity: 1, duration: FADE, ease: 'power2.out' });
      return;
    }
    gsap.to(node, { opacity: 0, duration: FADE, ease: 'power2.in', onComplete: () => { node.hidden = true; } });
  }
  /** Expand or collapse the controls card. @returns {void} */
  _toggleControls() {
    const collapsed = !this.controlsCard.classList.contains('is-collapsed');
    const body = this.controlsBody;
    this.controlsCard.classList.toggle('is-collapsed', collapsed);
    this.controlsToggle.setAttribute('aria-expanded', collapsed ? 'false' : 'true');
    gsap.killTweensOf(body);
    if (this.reducedMotion) { body.hidden = collapsed; return; }
    body.hidden = false;
    body.style.height = '';
    const full = body.scrollHeight;
    gsap.fromTo(body, { height: collapsed ? full : 0, opacity: collapsed ? 1 : 0 }, {
      height: collapsed ? 0 : full, opacity: collapsed ? 0 : 1, duration: FADE, ease: 'power2.inOut',
      onComplete: () => { body.style.height = collapsed ? '0px' : ''; },
    });
  }
  /** Sync the active state across hotbar slots. @returns {void} */
  _paintSlots() {
    for (const [id, slot] of this.slots) {
      const active = id === this.selected;
      slot.classList.toggle('is-active', active);
      slot.setAttribute('aria-pressed', active ? 'true' : 'false');
    }
  }
  /** Select a hotbar material and notify the host. @param {number} id Id from `PLACEABLE`. @returns {void} */
  selectMaterial(id) {
    if (!this.slots.has(id) || id === this.selected) return;
    this.selected = id;
    this._paintSlots();
    this._call('onSelectMaterial', id);
  }
  /** Render carried counts, adding and dropping rows.
   * @param {Object<string, number>} counts Yield key to amount. @returns {void} */
  setInventory(counts) {
    const source = counts && typeof counts === 'object' ? counts : {};
    this.invStamp += 1;
    for (const key in source) {
      if (!Object.prototype.hasOwnProperty.call(source, key)) continue;
      const n = source[key];
      if (!Number.isFinite(n) || n <= 0) continue;
      let row = this.invRows.get(key);
      if (!row) {
        const node = document.createElement('div');
        node.className = 'hud-inv-row';
        node.innerHTML = '<span class="hud-inv-key"></span><b class="hud-inv-count">0</b>';
        node.firstChild.textContent = key;
        this.inventory.appendChild(node);
        this.invRows.set(key, (row = { node, value: node.lastChild, stamp: 0 }));
      }
      row.stamp = this.invStamp;
      const text = String(Math.floor(n));
      if (row.value.textContent !== text) row.value.textContent = text;
    }
    for (const [key, row] of this.invRows) {
      if (row.stamp === this.invStamp) continue;
      row.node.remove();
      this.invRows.delete(key);
    }
    this.invEmpty.hidden = this.invRows.size > 0;
  }
  /** Update the lumen meter. @param {number} ratio Charge in 0..1; anything else reads as 0. @returns {void} */
  setLumen(ratio) {
    const pct = Math.round((Number.isFinite(ratio) ? Math.min(1, Math.max(0, ratio)) : 0) * 100);
    if (pct === this.lumenPct) return;
    this.lumenPct = pct;
    this.meterFill.style.width = pct + '%';
    this.meterLabel.textContent = 'Lumen ' + pct + '%';
    this.meter.setAttribute('aria-valuenow', String(pct));
  }
  /** Update the clock and day-phase label. @param {number} phase Day phase 0..1, 0 is midnight. @returns {void} */
  setPhase(phase) {
    const band = resolvePhase(phase);
    const minutes = Math.floor(band.phase * 1440);
    const time = String(Math.floor(minutes / 60)).padStart(2, '0') + ':' + String(minutes % 60).padStart(2, '0');
    if (time !== this.clockValue) { this.clockValue = time; this.clockTime.textContent = time; }
    if (band.key === this.phaseKey) return;
    this.phaseKey = band.key;
    this.clock.dataset.phase = band.key;
    this.clockPhase.textContent = band.label;
  }
  /** Describe the cell under the crosshair, or clear the readout.
   * @param {{hit?: boolean, id?: number, x?: number, y?: number, z?: number}|null} info Target info.
   * @returns {void} */
  setTarget(info) {
    const hit = !!(info && info.hit !== false && Number.isFinite(info.x));
    const key = hit ? info.id + ':' + info.x + ',' + info.y + ',' + info.z : '';
    if (key === this.targetKey) return;
    this.targetKey = key;
    if (!hit) { this.target.hidden = true; return; }
    const mat = MATERIALS[info.id];
    this.target.textContent = (mat ? mat.name : 'Cell') + '  ' + info.x + ', ' + info.y + ', ' + info.z;
    this.target.hidden = false;
  }
  /** Show a transient status line, or clear it when given no text. @param {string} text Message. @returns {void} */
  setStatus(text) {
    if (this.statusHide) { this.statusHide.kill(); this.statusHide = null; }
    if (typeof text !== 'string' || text.length === 0) { this._fade(this.status, false); return; }
    this.status.textContent = text;
    this._fade(this.status, true);
    this.statusHide = gsap.delayedCall(STATUS_HOLD, () => { this.statusHide = null; this._fade(this.status, false); });
  }
  /** Drive the lore panel: `null` shows the loading state, a passage reveals the panel, '' hides it.
   * @param {string|null} text Lore passage, or null while a request is pending.
   * @returns {void} */
  showLore(text) {
    const pending = text === null || text === undefined;
    this.loreCard.classList.toggle('is-loading', pending);
    if (pending) {
      this.loreBody.textContent = LORE_PENDING;
    } else if (typeof text !== 'string' || text.length === 0) {
      this._fade(this.loreCard, false);
      return;
    } else {
      this.loreBody.textContent = text;
    }
    this._fade(this.loreCard, true);
  }
  /** Update the frames-per-second readout. @param {number} n Frames per second. @returns {void} */
  setFps(n) {
    const fps = Number.isFinite(n) ? Math.round(n) : 0;
    if (fps === this.fpsValue) return;
    this.fpsValue = fps;
    this.fps.textContent = fps + ' fps';
  }
  /** Remove every node, listener and pending tween this HUD owns. @returns {void} */
  dispose() {
    if (this.statusHide) { this.statusHide.kill(); this.statusHide = null; }
    gsap.killTweensOf([this.status, this.loreCard, this.controlsBody]);
    for (const [node, type, handler] of this.listeners) node.removeEventListener(type, handler);
    this.listeners.length = 0;
    this.slots.clear(); this.invRows.clear();
    if (this.el && this.el.parentNode) this.el.remove();
    this.el = null;
  }
}
