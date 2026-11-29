/**
 * @file Thought bubbles over heads: the latest thing each inhabitant thought,
 * drawn on a sprite above their name, shown for a while after it arrives.
 *
 * Bubbles are laid out in screen space each frame so they never cover one
 * another: nearer bubbles win, a hidden bubble stays hidden until its owner is
 * nearer or alone, and the selected inhabitant's bubble always shows. At most
 * a handful are visible at once. Text is drawn to a small canvas only when the
 * thought changes; nothing allocates per frame.
 *
 * @module render/bubbles
 */

import * as THREE from 'three';

/** Real seconds a bubble stays up after a new thought. @type {number} */
const SHOW_FOR = 14;
/** Most bubbles on screen at once. @type {number} */
const MAX_VISIBLE = 7;
/** Bubbles hide past this many cells from the viewer. @type {number} */
const RANGE = 40;
/** Canvas size for the text. */
const W = 512, H = 160;
/** Sprite width in cells; height keeps the canvas aspect. @type {number} */
const WIDTH = 3.2;

const _pos = new THREE.Vector3();
const _rects = [];

/**
 * Break a line of text into wrapped rows that fit the canvas.
 * @param {CanvasRenderingContext2D} ctx Context with the font set.
 * @param {string} text The thought.
 * @param {number} max Max width in px.
 * @returns {string[]} Rows, at most four.
 */
function wrap(ctx, text, max) {
  const words = text.split(/\s+/);
  const rows = [];
  let row = '';
  for (const w of words) {
    const probe = row ? `${row} ${w}` : w;
    if (ctx.measureText(probe).width > max && row) { rows.push(row); row = w; } else row = probe;
    if (rows.length === 3) break;
  }
  if (row && rows.length < 4) rows.push(row);
  if (rows.length === 4 && words.join(' ').length > rows.join(' ').length) rows[3] = `${rows[3].slice(0, -1)}…`;
  return rows;
}

export class Bubbles {
  /**
   * @param {THREE.Scene} scene Scene to draw into.
   * @param {THREE.Camera} camera The viewer's camera, for screen-space layout.
   */
  constructor(scene, camera) {
    this.scene = scene;
    this.camera = camera;
    /** @type {Map<string, {sprite: THREE.Sprite, material: THREE.SpriteMaterial, texture: THREE.CanvasTexture, canvas: HTMLCanvasElement, text: string, since: number, ok: boolean}>} */
    this.slots = new Map();
    this.selectedId = null;
    this.clock = 0;
  }

  /**
   * Get or make the bubble slot for an inhabitant.
   * @param {string} id Agent id. @param {number} accent Accent colour.
   * @returns {Object} The slot.
   */
  slot(id, accent) {
    let s = this.slots.get(id);
    if (s) return s;
    const canvas = document.createElement('canvas');
    canvas.width = W; canvas.height = H;
    const texture = new THREE.CanvasTexture(canvas);
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.minFilter = THREE.LinearFilter;
    texture.generateMipmaps = false;
    const material = new THREE.SpriteMaterial({ map: texture, transparent: true, depthTest: false, opacity: 0 });
    const sprite = new THREE.Sprite(material);
    sprite.scale.set(WIDTH, WIDTH * H / W, 1);
    sprite.renderOrder = 20;
    sprite.visible = false;
    this.scene.add(sprite);
    s = { sprite, material, texture, canvas, text: '', since: -1e9, ok: false, accent };
    this.slots.set(id, s);
    return s;
  }

  /**
   * Redraw a bubble's text.
   * @param {Object} s Slot. @param {string} text The thought.
   * @returns {void}
   */
  draw(s, text) {
    const ctx = s.canvas.getContext('2d');
    if (!ctx) return;
    ctx.clearRect(0, 0, W, H);
    ctx.fillStyle = 'rgba(10, 16, 24, 0.86)';
    ctx.fillRect(6, 6, W - 12, H - 26);
    ctx.fillStyle = `#${s.accent.toString(16).padStart(6, '0')}`;
    ctx.fillRect(6, 6, 6, H - 26);
    // The tail, pointing down at the speaker.
    ctx.fillStyle = 'rgba(10, 16, 24, 0.86)';
    ctx.beginPath(); ctx.moveTo(W / 2 - 14, H - 20); ctx.lineTo(W / 2 + 14, H - 20); ctx.lineTo(W / 2, H - 2); ctx.fill();
    ctx.font = '500 28px system-ui, -apple-system, "Segoe UI", sans-serif';
    ctx.fillStyle = '#f2f7fb';
    ctx.textBaseline = 'top';
    const rows = wrap(ctx, text, W - 40);
    rows.forEach((row, i) => ctx.fillText(row, 24, 18 + i * 32));
    s.texture.needsUpdate = true;
  }

  /**
   * Feed the latest thoughts and lay the bubbles out.
   * @param {number} dt Real seconds.
   * @param {Array<{id: string, text: string, position: THREE.Vector3, height: number, accent: number}>} heads One entry per inhabitant.
   * @returns {void}
   */
  update(dt, heads) {
    this.clock += dt;
    const cam = this.camera;
    const w = window.innerWidth, h = window.innerHeight;
    const candidates = [];

    for (const head of heads) {
      const s = this.slot(head.id, head.accent);
      if (head.text && head.text !== s.text) { s.text = head.text; s.since = this.clock; this.draw(s, head.text); }
      s.sprite.position.set(head.position.x, head.position.y + head.height + 0.9, head.position.z);
      const age = this.clock - s.since;
      const wanted = s.text && (age < SHOW_FOR || this.selectedId === head.id);
      const dist = cam.position.distanceTo(head.position);
      if (!wanted || dist > RANGE) { s.sprite.visible = false; continue; }
      _pos.copy(s.sprite.position).project(cam);
      if (_pos.z > 1) { s.sprite.visible = false; continue; }
      const sx = (_pos.x + 1) * 0.5 * w, sy = (1 - _pos.y) * 0.5 * h;
      // Apparent size falls with distance; a rough screen rectangle is enough.
      const bw = Math.min(360, 2600 / Math.max(4, dist)), bh = bw * H / W;
      candidates.push({ s, id: head.id, dist, x: sx - bw / 2, y: sy - bh, w: bw, h: bh, fade: age < SHOW_FOR ? Math.min(1, (SHOW_FOR - age) / 2) : 1 });
    }

    candidates.sort((a, b) => (a.id === this.selectedId ? -1 : b.id === this.selectedId ? 1 : a.dist - b.dist));
    _rects.length = 0;
    let shown = 0;
    for (const c of candidates) {
      const clash = _rects.some((r) => c.x < r.x + r.w && c.x + c.w > r.x && c.y < r.y + r.h && c.y + c.h > r.y);
      if ((clash || shown >= MAX_VISIBLE) && c.id !== this.selectedId) { c.s.sprite.visible = false; continue; }
      _rects.push(c);
      shown += 1;
      c.s.sprite.visible = true;
      c.s.material.opacity = 0.35 + 0.65 * c.fade;
    }
  }

  /** Release GPU resources. @returns {void} */
  dispose() {
    for (const s of this.slots.values()) {
      if (s.sprite.parent) s.sprite.parent.remove(s.sprite);
      s.material.dispose();
      s.texture.dispose();
    }
    this.slots.clear();
  }
}
