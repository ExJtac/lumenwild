/**
 * @file The map: a top-down of the valley with every named place, the people
 * as dots in their own colour, and the camera. Drag to pan, wheel to zoom,
 * click a person to watch them, click a place or any ground to fly the
 * camera there. The legend lists every place; click one to go. Small in the
 * corner, large on a click; draggable and minimisable like every card.
 * @module ui/mapPanel
 */

import { el } from './dom.js';
import { makeFloating } from './float.js';
import { MapView } from './mapView.js';
import { allPlaces } from '../world/places.js';

/** Canvas size in CSS pixels, small and large. @readonly */
const SIZE = Object.freeze({ small: [248, 200], large: [560, 480] });
/** Real seconds between place rescans. @type {number} */
const RESCAN = 20;
/** Pixels of pointer travel before a press becomes a pan. @type {number} */
const SLOP = 4;
/** Legend order and label per place kind. @readonly */
const KINDS = Object.freeze({ hearth: 'Hearth', building: 'Buildings', grove: 'Groves', shore: 'Shore', clearing: 'Clearings', cairn: 'Cairns' });

export class MapPanel {
  /**
   * @param {HTMLElement} root Where to mount.
   * @param {Object} deps { world, society, treasure?, clearingRadius?, camera?, onPerson(id), onPlace(x, z) }.
   */
  constructor(root, deps) {
    this.deps = deps;
    this.large = false;
    this.follow = false;
    this.places = [];
    this.rescan = 0;
    this.press = null;
    this.view = new MapView(deps.world, deps.society.settlement.hearth);

    this.node = el('section', 'map');
    this.node.setAttribute('aria-label', 'Map of the valley');
    const head = el('div', 'map-head');
    this.title = el('span', 'map-title', 'The valley');
    this.followBtn = el('button', 'map-toggle map-follow', 'Follow');
    this.followBtn.type = 'button'; this.followBtn.title = 'Keep the map centred on the camera';
    this.followBtn.addEventListener('click', () => this.setFollow(!this.follow));
    this.homeBtn = el('button', 'map-toggle', 'Hearth');
    this.homeBtn.type = 'button'; this.homeBtn.title = 'Centre on the hearth';
    this.homeBtn.addEventListener('click', () => { this.setFollow(false); const h = deps.society.settlement.hearth; this.view.center = { x: h.x, z: h.z }; });
    this.toggle = el('button', 'map-toggle', 'Larger');
    this.toggle.type = 'button';
    this.toggle.addEventListener('click', () => this.setLarge(!this.large));
    head.append(this.title, this.followBtn, this.homeBtn, this.toggle);

    this.body = el('div', 'map-body');
    this.canvas = el('canvas', 'map-canvas');
    this.canvas.addEventListener('pointerdown', (e) => this.onDown(e));
    this.canvas.addEventListener('pointermove', (e) => this.onMove(e));
    this.canvas.addEventListener('pointerup', (e) => this.onUp(e));
    this.canvas.addEventListener('pointercancel', () => { this.press = null; });
    this.canvas.addEventListener('wheel', (e) => this.onWheel(e), { passive: false });
    this.legend = el('div', 'map-legend');
    this.body.append(this.canvas, this.legend);
    this.caption = el('p', 'map-caption', '');
    this.hint = el('p', 'map-hint', 'Drag to pan · wheel to zoom · click ground to fly there · click a dot to watch');
    this.node.append(head, this.body, this.caption, this.hint);
    root.append(this.node);
    this.floating = makeFloating(this.node, { key: 'map', handle: head });
    this.setLarge(false);
  }

  /**
   * Switch between the corner size and the large one.
   * @param {boolean} large Whether to enlarge.
   * @returns {void}
   */
  setLarge(large) {
    this.large = large;
    const [w, h] = large ? SIZE.large : SIZE.small;
    const dpr = Math.min(2, globalThis.devicePixelRatio || 1);
    this.canvas.width = w * dpr; this.canvas.height = h * dpr;
    this.canvas.style.width = `${w}px`; this.canvas.style.height = `${h}px`;
    this.dpr = dpr;
    this.view.setSize(w, h);
    if (!large) this.view.setScale(Math.max(this.view.scale, 2));
    this.node.classList.toggle('is-large', large);
    this.toggle.textContent = large ? 'Smaller' : 'Larger';
    this.rescan = 0;
  }

  /**
   * Keep the map centred on the camera, or stop.
   * @param {boolean} on Whether to follow.
   * @returns {void}
   */
  setFollow(on) {
    this.follow = on;
    this.followBtn.classList.toggle('is-on', on);
  }

  /**
   * Canvas pixel for a pointer event.
   * @param {PointerEvent|WheelEvent} e The event.
   * @returns {{px: number, py: number}} Pixel in CSS units.
   */
  pixelOf(e) {
    const r = this.canvas.getBoundingClientRect();
    return { px: ((e.clientX - r.left) * this.view.width) / Math.max(1, r.width), py: ((e.clientY - r.top) * this.view.height) / Math.max(1, r.height) };
  }

  /**
   * The nearest person or place to a cell.
   * @param {{x: number, z: number}} cell The cell.
   * @returns {{kind: 'person'|'place', item: Object, d: number}|null} What is there.
   */
  nearest(cell) {
    let best = null;
    const reach = Math.max(2.5, 8 / this.view.scale);
    const consider = (kind, item, x, z, r) => { const d = Math.hypot(x - cell.x, z - cell.z); if (d <= r && (!best || d < best.d)) best = { kind, item, d }; };
    for (const a of this.deps.society.agents) consider('person', a, a.position.x, a.position.z, reach);
    for (const p of this.places) consider('place', p, p.x, p.z, reach * 1.5);
    return best;
  }

  /** A press: remember where, decide later if it is a pan or a click. @param {PointerEvent} e Event. @returns {void} */
  onDown(e) {
    if (e.button !== 0) return;
    const { px, py } = this.pixelOf(e);
    this.press = { id: e.pointerId, x: px, y: py, sx: px, sy: py, panning: false };
    this.canvas.setPointerCapture(e.pointerId);
  }

  /** Pan while pressed; name what is under the pointer otherwise. @param {PointerEvent} e Event. @returns {void} */
  onMove(e) {
    const { px, py } = this.pixelOf(e);
    if (this.press && e.pointerId === this.press.id) {
      if (!this.press.panning && Math.hypot(px - this.press.sx, py - this.press.sy) < SLOP) return;
      this.press.panning = true;
      this.setFollow(false);
      this.view.panBy(px - this.press.x, py - this.press.y);
      this.press.x = px; this.press.y = py;
      return;
    }
    const hit = this.nearest(this.view.toCell(px, py));
    this.caption.textContent = hit ? (hit.kind === 'person' ? `${hit.item.name} — ${hit.item.verb}` : hit.item.name) : '';
  }

  /** Release: a click picks, a pan just ends. @param {PointerEvent} e Event. @returns {void} */
  onUp(e) {
    if (!this.press || e.pointerId !== this.press.id) return;
    const wasClick = !this.press.panning;
    this.press = null;
    if (!wasClick) return;
    const { px, py } = this.pixelOf(e);
    const cell = this.view.toCell(px, py);
    const hit = this.nearest(cell);
    if (hit && hit.kind === 'person') { if (this.deps.onPerson) this.deps.onPerson(hit.item.id); return; }
    const to = hit ? hit.item : { name: 'open ground', x: cell.x, z: cell.z };
    this.caption.textContent = `Flying to ${to.name}`;
    this.goTo(to.x, to.z);
  }

  /**
   * Centre the map on a cell and fly the camera there.
   * @param {number} x World X. @param {number} z World Z.
   * @returns {void}
   */
  goTo(x, z) {
    this.setFollow(false);
    this.view.center = { x, z };
    if (this.deps.onPlace) this.deps.onPlace(x, z);
  }

  /** Zoom about the pointer. @param {WheelEvent} e Event. @returns {void} */
  onWheel(e) {
    e.preventDefault();
    const { px, py } = this.pixelOf(e);
    this.view.zoomAt(e.deltaY < 0 ? 1.25 : 0.8, px, py);
  }

  /** Rescan the named places and rebuild the legend. @returns {void} */
  scanPlaces() {
    const { world, society, treasure, clearingRadius } = this.deps;
    this.places = allPlaces({ world, settlement: society.settlement, treasure, clearingRadius });
    this.legend.textContent = '';
    for (const [kind, label] of Object.entries(KINDS)) {
      const of = this.places.filter((p) => p.kind === kind);
      if (!of.length) continue;
      const group = el('div', `map-group is-${kind}`);
      group.append(el('h4', 'map-group-title', label));
      for (const p of of) {
        const b = el('button', `map-place is-${kind}${p.opened ? ' is-opened' : ''}`, p.name);
        b.type = 'button'; b.title = `Fly to ${p.name}`;
        b.addEventListener('click', () => { this.caption.textContent = `Flying to ${p.name}`; this.goTo(p.x, p.z); });
        group.append(b);
      }
      this.legend.append(group);
    }
  }

  /**
   * Draw a label with a dark outline so it reads on any ground.
   * @param {CanvasRenderingContext2D} ctx Context. @param {string} text Words. @param {number} x Pixel X. @param {number} y Pixel Y. @param {string} fill Colour.
   * @returns {void}
   */
  label(ctx, text, x, y, fill) {
    ctx.lineWidth = 3; ctx.strokeStyle = 'rgba(4,6,10,0.85)'; ctx.lineJoin = 'round';
    ctx.strokeText(text, x, y); ctx.fillStyle = fill; ctx.fillText(text, x, y);
  }

  /**
   * Repaint everything that moves; terrain and places on their own clocks.
   * @param {number} dt Real seconds since the last refresh.
   * @param {string|null} selectedId The watched inhabitant.
   * @returns {void}
   */
  refresh(dt, selectedId = null) {
    if (this.node.classList.contains('is-collapsed')) return;
    const { camera, society } = this.deps;
    if (this.follow && camera) { this.view.center.x += (camera.position.x - this.view.center.x) * 0.3; this.view.center.z += (camera.position.z - this.view.center.z) * 0.3; }
    this.rescan -= dt;
    if (this.rescan <= 0) { this.rescan = RESCAN; this.scanPlaces(); }
    this.view.update(dt);
    const ctx = this.canvas.getContext('2d');
    if (!ctx) return;
    const v = this.view, s = v.scale;
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.clearRect(0, 0, v.width, v.height);
    v.draw(ctx);
    const names = s >= (this.large ? 2.2 : 3.2);
    ctx.font = `${this.large ? 11 : 9.5}px system-ui, sans-serif`;
    ctx.textAlign = 'center';
    for (const p of this.places) {
      const { px, py } = v.toPixel(p.x, p.z);
      if (px < -40 || py < -20 || px > v.width + 40 || py > v.height + 20) continue;
      if (p.kind === 'cairn') { ctx.fillStyle = p.opened ? '#8a8a8a' : '#f2c46d'; ctx.beginPath(); ctx.moveTo(px, py - 4); ctx.lineTo(px + 4, py); ctx.lineTo(px, py + 4); ctx.lineTo(px - 4, py); ctx.closePath(); ctx.fill(); continue; }
      if (p.kind === 'grove' || p.kind === 'shore' || p.kind === 'clearing') { if (names || this.large) this.label(ctx, p.name.replace(/^the /, ''), px, py - 2, 'rgba(232,238,244,0.8)'); continue; }
      ctx.fillStyle = p.kind === 'hearth' ? '#ffb26b' : '#e8eef4';
      ctx.fillRect(px - 1.5, py - 1.5, 3, 3);
      if (names) this.label(ctx, p.kind === 'hearth' ? 'hearth' : p.name, px, py + (this.large ? 13 : 11), '#e8eef4');
    }
    if (camera) { const { px, py } = v.toPixel(camera.position.x, camera.position.z); ctx.strokeStyle = '#63e8ff'; ctx.lineWidth = 1.5; ctx.strokeRect(px - 4, py - 4, 8, 8); }
    const dot = Math.max(2.5, Math.min(5, s * 0.9));
    for (const a of society.agents) {
      const { px, py } = v.toPixel(a.position.x, a.position.z);
      const accent = a.persona && a.persona.palette ? `#${a.persona.palette[1].toString(16).padStart(6, '0')}` : '#fff';
      ctx.fillStyle = accent;
      ctx.beginPath(); ctx.arc(px, py, a.id === selectedId ? dot + 1.5 : dot, 0, Math.PI * 2); ctx.fill();
      if (a.id === selectedId) { ctx.strokeStyle = '#fff'; ctx.lineWidth = 1.5; ctx.beginPath(); ctx.arc(px, py, dot + 4, 0, Math.PI * 2); ctx.stroke(); }
      if (s >= 5) this.label(ctx, a.name.split(' ')[0], px, py - dot - 3, accent);
    }
  }

  /** Remove the map. @returns {void} */
  dispose() { this.floating.dispose(); this.node.remove(); }
}
