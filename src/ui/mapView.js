/**
 * @file The map's window on the valley: a centre cell, a zoom, and a cached
 * terrain image around the centre that is repainted on a clock or when the
 * window slides off its edge. Pure geometry and pixels; the panel owns the
 * DOM and the drawing of people and names.
 * @module ui/mapView
 */

import { MATERIALS, MAT } from '../core/constants.js';
import { topOf } from '../world/places.js';

/** Cells painted each way from the terrain centre. @type {number} */
const REGION = 110;
/** Zoom limits in pixels per cell; the low end keeps the visible cell count sane. @readonly */
const ZOOM = Object.freeze({ minCells: 190, max: 14 });
/** Real seconds between terrain repaints. @type {number} */
const REPAINT = 3;

/**
 * A CSS colour for a material, shaded by height.
 * @param {number} id Material id. @param {number} y Cell height. @param {number} base Hearth height.
 * @returns {string} `rgb(...)`.
 */
export function cellColour(id, y, base) {
  const m = MATERIALS[id];
  if (!m || id === MAT.VOID) return 'rgb(6,9,14)';
  const t = m.tint;
  const k = Math.max(0.55, Math.min(1.35, 1 + (y - base) * 0.03));
  return `rgb(${Math.min(255, ((t >> 16) & 255) * k) | 0},${Math.min(255, ((t >> 8) & 255) * k) | 0},${Math.min(255, (t & 255) * k) | 0})`;
}

export class MapView {
  /**
   * @param {Object} world The voxel world.
   * @param {{x: number, y: number, z: number}} hearth The hearth cell; the first centre and the height base.
   */
  constructor(world, hearth) {
    this.world = world;
    this.hearth = hearth;
    this.center = { x: hearth.x, z: hearth.z };
    this.scale = 2;
    this.width = 240; this.height = 200;
    this.terrain = null;
    this.painted = { x: hearth.x, z: hearth.z };
    this.clock = 0;
  }

  /**
   * The canvas size in CSS pixels; the zoom floor follows from it.
   * @param {number} width Pixels. @param {number} height Pixels.
   * @returns {void}
   */
  setSize(width, height) {
    this.width = width; this.height = height;
    this.setScale(this.scale);
  }

  /** @returns {number} The smallest zoom that keeps the visible cell count sane. */
  get minScale() { return Math.max(this.width, this.height) / ZOOM.minCells; }

  /**
   * Set the zoom within limits.
   * @param {number} scale Pixels per cell.
   * @returns {void}
   */
  setScale(scale) { this.scale = Math.max(this.minScale, Math.min(ZOOM.max, scale)); }

  /**
   * Zoom by a factor about a canvas point, so what is under the pointer stays put.
   * @param {number} factor Multiplier. @param {number} px Canvas X. @param {number} py Canvas Y.
   * @returns {void}
   */
  zoomAt(factor, px, py) {
    const before = this.toCell(px, py);
    this.setScale(this.scale * factor);
    const after = this.toCell(px, py);
    this.center.x += before.x - after.x; this.center.z += before.z - after.z;
  }

  /**
   * Slide the window by a pixel offset.
   * @param {number} dx Pixels. @param {number} dy Pixels.
   * @returns {void}
   */
  panBy(dx, dy) { this.center.x -= dx / this.scale; this.center.z -= dy / this.scale; }

  /**
   * Canvas pixel for a world cell.
   * @param {number} x World X. @param {number} z World Z.
   * @returns {{px: number, py: number}} Pixel.
   */
  toPixel(x, z) { return { px: (x - this.center.x) * this.scale + this.width / 2, py: (z - this.center.z) * this.scale + this.height / 2 }; }

  /**
   * World cell for a canvas pixel.
   * @param {number} px Canvas X. @param {number} py Canvas Y.
   * @returns {{x: number, z: number}} Cell.
   */
  toCell(px, py) { return { x: this.center.x + (px - this.width / 2) / this.scale, z: this.center.z + (py - this.height / 2) / this.scale }; }

  /** @returns {boolean} Whether the window has slid past the painted region. */
  get stale() {
    const hx = this.width / 2 / this.scale, hz = this.height / 2 / this.scale;
    return Math.abs(this.center.x - this.painted.x) + hx > REGION || Math.abs(this.center.z - this.painted.z) + hz > REGION;
  }

  /**
   * Repaint the terrain on its clock, or at once if the window slid off it.
   * @param {number} dt Real seconds since the last call.
   * @returns {void}
   */
  update(dt) {
    this.clock -= dt;
    if (this.clock > 0 && this.terrain && !this.stale) return;
    this.clock = REPAINT;
    this.paint();
  }

  /** Paint the cells around the centre into the cache. @returns {void} */
  paint() {
    const n = REGION * 2;
    if (!this.terrain) { this.terrain = document.createElement('canvas'); this.terrain.width = n; this.terrain.height = n; }
    const ctx = this.terrain.getContext('2d');
    if (!ctx) return;
    const ox = Math.round(this.center.x), oz = Math.round(this.center.z);
    this.painted = { x: ox, z: oz };
    const h = this.hearth;
    for (let i = 0; i < n; i += 1) {
      for (let j = 0; j < n; j += 1) {
        const top = topOf(this.world, ox - REGION + i, oz - REGION + j, h.y + 24);
        ctx.fillStyle = cellColour(top.id, top.y, h.y);
        ctx.fillRect(i, j, 1, 1);
      }
    }
  }

  /**
   * Draw the cached terrain into a canvas context sized like this view.
   * @param {CanvasRenderingContext2D} ctx The target.
   * @returns {void}
   */
  draw(ctx) {
    if (!this.terrain) return;
    const { px, py } = this.toPixel(this.painted.x - REGION, this.painted.z - REGION);
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(this.terrain, px, py, REGION * 2 * this.scale, REGION * 2 * this.scale);
  }
}
