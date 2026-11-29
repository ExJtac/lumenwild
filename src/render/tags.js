/**
 * @file Who gets their name on screen this frame.
 *
 * Every body carries a name tag, and with eighteen settlers and up to
 * forty-eight guests that is a wall of overlapping text nobody can read. So
 * the tags are budgeted: each body offers itself with a priority (the
 * camera's subject first, then whoever is nearest), the offers are projected
 * to the screen, and a tag is only granted if it does not land on top of one
 * already granted. Everything else is silent that frame.
 *
 * @module render/tags
 */

import * as THREE from 'three';

/** Names on screen at once, at most. @type {number} */
export const MAX_TAGS = 7;
/** How far apart two tags must sit, as a fraction of the screen. @type {number} */
export const MIN_GAP = 0.13;
/** Cells beyond which a name is not offered at all. @type {number} */
export const TAG_REACH = 34;

const _inv = new THREE.Matrix4();
const _p = new THREE.Vector3();

export class TagBudget {
  /**
   * @param {Object} [opts] `{ max?: number, gap?: number, reach?: number }`.
   */
  constructor(opts = {}) {
    this.max = opts.max ?? MAX_TAGS;
    this.gap = opts.gap ?? MIN_GAP;
    this.reach = opts.reach ?? TAG_REACH;
    /** Offers this frame. @type {Array<Object>} */
    this.offers = [];
    /** Bodies granted a tag last commit, so a denial can be cleared. @type {Set<Object>} */
    this.granted = new Set();
    this.camera = null;
    this.shown = 0;
  }

  /**
   * Start a frame.
   * @param {import('three').PerspectiveCamera} camera The lens.
   * @returns {void}
   */
  begin(camera) {
    this.camera = camera;
    this.offers.length = 0;
    for (const body of this.granted) body.tagWanted = false;
    this.granted.clear();
  }

  /**
   * Put a body forward for a name.
   * @param {Object} body A body with `tagWanted` and a `group`.
   * @param {{x: number, y: number, z: number}} at Where their head is.
   * @param {number} priority Higher wins; the subject should be highest.
   * @returns {void}
   */
  offer(body, at, priority = 1) {
    if (!body) return;
    body.tagWanted = false;
    if (!this.camera) return;
    const dx = at.x - this.camera.position.x, dy = at.y - this.camera.position.y, dz = at.z - this.camera.position.z;
    const d = Math.sqrt(dx * dx + dy * dy + dz * dz);
    if (d > this.reach) return;
    this.offers.push({ body, x: at.x, y: at.y, z: at.z, d, priority });
  }

  /**
   * Decide the frame: the best offers that do not collide on screen.
   * @returns {number} How many names were granted.
   */
  commit() {
    this.shown = 0;
    const camera = this.camera;
    if (!camera || !this.offers.length) return 0;
    camera.updateMatrixWorld();
    _inv.copy(camera.matrixWorld).invert();
    const placed = [];
    this.offers.sort((a, b) => b.priority - a.priority || a.d - b.d);
    for (const o of this.offers) {
      if (this.shown >= this.max) break;
      _p.set(o.x, o.y, o.z).applyMatrix4(_inv);
      if (_p.z > -0.1) continue; // behind the lens
      _p.applyMatrix4(camera.projectionMatrix);
      if (Math.abs(_p.x) > 1.05 || Math.abs(_p.y) > 1.05) continue; // off screen
      let clash = false;
      for (const q of placed) if (Math.abs(q.x - _p.x) < this.gap && Math.abs(q.y - _p.y) < this.gap) { clash = true; break; }
      if (clash) continue;
      placed.push({ x: _p.x, y: _p.y });
      o.body.tagWanted = true;
      this.granted.add(o.body);
      this.shown += 1;
    }
    return this.shown;
  }
}
