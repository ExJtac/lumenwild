/**
 * @file The farm: tilled plots with growing crops, and the pens that keep
 * livestock close. Crops are cells of the world — a sown plot is loam, a
 * growing one turns to moss, and a ripe one carries a canopy marker one cell
 * above the tilled cell that vanishes when it is reaped — so the season is
 * something the Leader can watch from the ridge.
 *
 * @module agents/farm
 */

import { MAT } from '../core/constants.js';
import { floorAt } from './pathfind.js';
import { BLUEPRINTS } from './blueprints.js';
import { PLOT_OFFSET, PEN_OFFSET, PLOT_SIZE, PEN_SIZE } from './blueprintsFarm.js';

/** In-game seconds from sowing to ripe. @type {number} */
export const CROP_SECONDS = 900;
/** The ripe stage. @type {number} */
export const RIPE = 3;
/** In-game seconds each stage lasts. @type {number} */
const STAGE_SECONDS = CROP_SECONDS / RIPE;
/** Growth multiplier while a plot is tended. @type {number} */
export const TEND_BOOST = 1.2;
/** In-game seconds one tending lasts. @type {number} */
export const TEND_SECONDS = 300;
/** Grain reaped from one ripe cell. @type {number} */
export const GRAIN_PER_CELL = 4;
/** Cells from a pen centre within which an animal counts as kept. @type {number} */
export const PEN_RADIUS = 6;
/** Seed the first sowers are spared paying for. @type {number} */
const FREE_SEEDS = 4;
/** In-game seconds between checks that the world still shows the crops. @type {number} */
const SWEEP_EVERY = 5;

/**
 * The topmost solid cell in a column near a height.
 * @param {import('../world/world.js').World} world Terrain.
 * @param {number} x World X.
 * @param {number} z World Z.
 * @param {number} nearY Height to search around.
 * @returns {number} Y of the surface cell, or `nearY - 1` when none is loaded.
 */
function surfaceY(world, x, z, nearY) {
  const floor = floorAt(world, x, z, nearY);
  return floor >= 1 ? floor - 1 : nearY - 1;
}

export class Farm {
  /**
   * @param {import('../world/world.js').World} world Terrain to till.
   * @param {import('./settlement.js').Settlement} settlement Whose plots these are.
   * @param {import('./society.js').Society} society For the clock and the log.
   */
  constructor(world, settlement, society) {
    this.world = world;
    this.settlement = settlement;
    this.society = society;
    /** @type {Array<{x:number,z:number,tendedUntil:number,cells:Array<Object>}>} */
    this.plots = [];
    /** Pen centres. @type {Array<{x:number,z:number}>} */
    this.pens = [];
    this.freeSeeds = FREE_SEEDS;
    this.sweepClock = 0;
    /** Whether the build queue knows how to make a plot; if not, the farm tills its own. */
    this.queued = BLUEPRINTS.some((b) => b.id === 'plot');
  }

  /** @returns {number} The society's in-game clock. */
  get now() {
    return this.society && typeof this.society.elapsed === 'number' ? this.society.elapsed : 0;
  }

  /**
   * Where the first plot goes: the blueprint offset from the hearth.
   * @returns {{x:number,z:number}} The plot's low corner.
   */
  placement() {
    const h = this.settlement.hearth;
    return { x: h.x + PLOT_OFFSET.x, z: h.z + PLOT_OFFSET.z };
  }

  /**
   * Till a 4x4 plot whose low corner is at a cell, turning its surface to loam.
   * @param {{x:number,z:number}} corner Low corner of the plot.
   * @returns {Object} The plot.
   */
  till(corner) {
    const existing = this.plotAt(corner.x, corner.z);
    if (existing) return existing;
    const nearY = this.settlement.hearth.y;
    const plot = { x: corner.x, z: corner.z, tendedUntil: 0, cells: [] };
    for (let dx = 0; dx < PLOT_SIZE; dx += 1) {
      for (let dz = 0; dz < PLOT_SIZE; dz += 1) {
        const x = corner.x + dx;
        const z = corner.z + dz;
        const y = surfaceY(this.world, x, z, nearY);
        if (this.world.getBlock(x, y, z) !== MAT.LOAM) this.world.setBlock(x, y, z, MAT.LOAM);
        plot.cells.push({ x, y, z, crop: null, marked: false });
      }
    }
    this.plots.push(plot);
    if (this.society && this.society.log) this.society.log.record('build', null, `A plot has been tilled at ${plot.x}, ${plot.z}.`, { kind: 'plot', x: plot.x, z: plot.z });
    return plot;
  }

  /** @param {number} x Corner X. @param {number} z Corner Z. @returns {Object|null} The plot with that low corner. */
  plotAt(x, z) { return this.plots.find((p) => p.x === x && p.z === z) || null; }

  /** @param {number} x Centre X. @param {number} z Centre Z. @returns {void} Register a pen centre. */
  addPen(x, z) { if (!this.pens.some((p) => p.x === x && p.z === z)) this.pens.push({ x, z }); }

  /**
   * Whether a point lies within a pen's keeping.
   * @param {number} x World X.
   * @param {number} z World Z.
   * @returns {boolean} Kept or free.
   */
  isKept(x, z) {
    const r2 = PEN_RADIUS * PEN_RADIUS;
    return this.pens.some((p) => (p.x - x) * (p.x - x) + (p.z - z) * (p.z - z) <= r2);
  }

  /**
   * Which animals of a herd are kept in a pen.
   * @param {import('../fauna/herd.js').Herd} herd The herd.
   * @returns {number[]} Indices of the kept animals.
   */
  kept(herd) {
    const out = [];
    if (!herd || !this.pens.length) return out;
    for (let i = 0; i < herd.count; i += 1) if (this.isKept(herd.x[i], herd.z[i])) out.push(i);
    return out;
  }

  /**
   * Sow one cell of a plot.
   * @param {Object} plot The plot.
   * @param {number} index Cell index within the plot.
   * @returns {boolean} Whether a seed went in.
   */
  plant(plot, index) {
    const cell = plot.cells[index];
    if (!cell || cell.crop) return false;
    cell.crop = { stage: 0, plantedAt: this.now, growth: 0 };
    this.render(cell);
    return true;
  }

  /** Tend a plot: its crops grow faster for a while. @param {Object} plot The plot. @returns {void} */
  tend(plot) { plot.tendedUntil = this.now + TEND_SECONDS; }

  /**
   * Reap every ripe cell of a plot, clearing the markers.
   * @param {Object} plot The plot.
   * @returns {number} Grain yielded.
   */
  harvestPlot(plot) {
    let grain = 0;
    for (const cell of plot.cells) {
      if (!cell.crop || cell.crop.stage < RIPE) continue;
      cell.crop = null;
      this.render(cell);
      grain += GRAIN_PER_CELL;
    }
    return grain;
  }

  /** @param {Object} plot The plot. @returns {number[]} Indices of cells with no crop. */
  emptyCells(plot) { return plot.cells.map((c, i) => (c.crop ? -1 : i)).filter((i) => i >= 0); }
  /** @param {Object} plot The plot. @returns {number} How many cells are ripe. */
  ripeCount(plot) { return plot.cells.filter((c) => c.crop && c.crop.stage >= RIPE).length; }
  /** @param {Object} plot The plot. @returns {number} How many cells are growing but not ripe. */
  growingCount(plot) { return plot.cells.filter((c) => c.crop && c.crop.stage < RIPE).length; }
  /** @param {Object} plot The plot. @returns {boolean} Whether a tending is still in force. */
  isTended(plot) { return plot.tendedUntil > this.now; }

  /**
   * Somewhere to stand at a plot.
   * @param {Object} plot The plot.
   * @param {number} [index] Cell to stand beside; the plot's middle when omitted.
   * @returns {{x:number,y:number,z:number}} A standable cell.
   */
  standAt(plot, index) {
    const cell = plot.cells[index === undefined ? 5 : index] || plot.cells[0];
    return this.settlement.standNear({ x: cell.x, y: cell.y + 1, z: cell.z });
  }

  /**
   * Show a cell's crop stage in the world.
   * @param {Object} cell A plot cell.
   * @returns {void}
   */
  render(cell) {
    const { x, y, z, crop } = cell;
    const ground = crop && crop.stage >= 2 ? MAT.MOSS : MAT.LOAM;
    if (this.world.getBlock(x, y, z) !== ground) this.world.setBlock(x, y, z, ground);
    const ripe = Boolean(crop && crop.stage >= RIPE);
    const above = this.world.getBlock(x, y + 1, z);
    if (ripe && above === MAT.VOID) { this.world.setBlock(x, y + 1, z, MAT.CANOPY); cell.marked = true; }
    else if (!ripe && cell.marked) {
      if (above === MAT.CANOPY) this.world.setBlock(x, y + 1, z, MAT.VOID);
      cell.marked = false;
    }
  }

  /**
   * Grow the crops and pick up plots and pens the builders have finished.
   * @param {number} dt In-game seconds.
   * @returns {void}
   */
  update(dt) {
    const now = this.now;
    for (const plot of this.plots) {
      const rate = plot.tendedUntil > now ? TEND_BOOST : 1;
      let ripened = 0;
      for (const cell of plot.cells) {
        const crop = cell.crop;
        if (!crop) continue;
        crop.growth += dt * rate;
        const stage = Math.min(RIPE, Math.floor(crop.growth / STAGE_SECONDS));
        if (stage === crop.stage) continue;
        crop.stage = stage;
        if (stage === RIPE) ripened += 1;
        this.render(cell);
      }
      if (ripened && this.ripeCount(plot) === ripened && this.society && this.society.log) {
        this.society.log.record('event', null, `The crop at ${plot.x}, ${plot.z} has ripened.`, { kind: 'ripe', x: plot.x, z: plot.z });
      }
    }
    this.sweepClock += dt;
    if (this.sweepClock < SWEEP_EVERY) return;
    this.sweepClock = 0;
    this.adoptBuilt();
    for (const plot of this.plots) for (const cell of plot.cells) this.render(cell);
  }

  /**
   * Plots and pens the build queue has raised become the farm's.
   * @returns {void}
   */
  adoptBuilt() {
    const built = this.settlement.built;
    if (!this.plots.length && (!this.queued || (built && built.has('plot')))) this.till(this.placement());
    if (built && built.has('pen') && !this.pens.length) {
      const h = this.settlement.hearth;
      this.addPen(h.x + PEN_OFFSET.x + Math.floor(PEN_SIZE / 2), h.z + PEN_OFFSET.z + Math.floor(PEN_SIZE / 2));
    }
  }

  /** @returns {Object} Serialisable state. */
  serialize() {
    return {
      freeSeeds: this.freeSeeds,
      pens: this.pens.map((p) => ({ x: p.x, z: p.z })),
      plots: this.plots.map((p) => ({
        x: p.x, z: p.z, tendedUntil: p.tendedUntil,
        cells: p.cells.map((c) => ({ x: c.x, y: c.y, z: c.z, marked: c.marked, crop: c.crop ? { ...c.crop } : null })),
      })),
    };
  }

  /**
   * Restore saved plots and pens, and show their crops again.
   * @param {Object} raw Previously serialised state.
   * @returns {void}
   */
  restore(raw) {
    if (!raw || typeof raw !== 'object') return;
    if (Number.isFinite(raw.freeSeeds)) this.freeSeeds = raw.freeSeeds;
    if (Array.isArray(raw.pens)) this.pens = raw.pens.filter((p) => p && Number.isFinite(p.x)).map((p) => ({ x: p.x, z: p.z }));
    if (!Array.isArray(raw.plots)) return;
    this.plots = [];
    for (const p of raw.plots) {
      if (!p || !Array.isArray(p.cells)) continue;
      const plot = { x: p.x, z: p.z, tendedUntil: p.tendedUntil || 0, cells: [] };
      for (const c of p.cells) {
        if (!c || !Number.isFinite(c.x) || !Number.isFinite(c.y) || !Number.isFinite(c.z)) continue;
        const crop = c.crop && Number.isFinite(c.crop.growth)
          ? { stage: Math.min(RIPE, Math.floor(c.crop.growth / STAGE_SECONDS)), plantedAt: c.crop.plantedAt || 0, growth: c.crop.growth }
          : null;
        const cell = { x: c.x, y: c.y, z: c.z, crop, marked: Boolean(c.marked) };
        plot.cells.push(cell);
        this.render(cell);
      }
      if (plot.cells.length) this.plots.push(plot);
    }
  }
}
