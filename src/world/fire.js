/**
 * @file Fire in the valley.
 *
 * A torch put to emberwood or canopy starts a blaze that walks cell to cell:
 * every few in-game seconds each burning cell tries its six neighbours, and a
 * burnable one catches with a fixed chance. A cell burns for a while and is
 * then gone. Stone, loam and chalkrib never catch, so a fire ends when it has
 * eaten everything it can reach or someone douses it. The set of burning
 * cells is exposed so the renderer can show sparks over each one.
 *
 * Randomness comes through an injected `rand` so headless checks are exact.
 *
 * @module world/fire
 */

import { MAT } from '../core/constants.js';

/** Materials that burn. @type {ReadonlySet<number>} */
export const BURNABLE = new Set([MAT.EMBERWOOD, MAT.CANOPY]);
/** In-game seconds between spread attempts. @type {number} */
export const SPREAD_EVERY = 6;
/** Chance a burnable neighbour catches per attempt. @type {number} */
export const SPREAD_CHANCE = 0.35;
/** In-game seconds a cell burns before it is lost. @type {number} */
export const BURN_SECONDS = 30;
/** Most cells alight at once. @type {number} */
export const MAX_BURNING = 60;
/** Spread milestones are logged every this many cells. @type {number} */
const LOG_EVERY = 5;

/** The six face neighbours. */
const SIDES = Object.freeze([[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]]);

/**
 * Map key for a cell.
 * @param {number} x Cell X.
 * @param {number} y Cell Y.
 * @param {number} z Cell Z.
 * @returns {string} "x,y,z".
 */
export const cellKey = (x, y, z) => `${x},${y},${z}`;

export class Fire {
  /**
   * @param {import('./world.js').World} world World the fire eats.
   * @param {Object} settlement The settlement, for where things are.
   * @param {{log?: function(string, Object=): void}} [hooks] Chronicle sink: `log(text, data)`.
   * @param {() => number} [rand] Random source in [0,1); injectable for determinism.
   */
  constructor(world, settlement, hooks = {}, rand = Math.random) {
    this.world = world;
    this.settlement = settlement;
    this.log = typeof hooks.log === 'function' ? hooks.log : () => {};
    this.rand = rand;
    /** Burning cells by key. Each is `{x, y, z, age}`. @type {Map<string, Object>} */
    this.burning = new Map();
    this.spreadTimer = SPREAD_EVERY;
    /** Cells lost since this blaze began. @type {number} */
    this.lost = 0;
    /** Cells the blaze has spread to since it began. @type {number} */
    this.spread = 0;
    this.loggedSpread = 0;
    /** Blazes started, ever. @type {number} */
    this.blazes = 0;
    /** Scratch list of newly caught cells, reused per spread pass. @type {Array<Object>} */
    this.caught = [];
    /** Scratch set of neighbour keys tried this pass. @type {Set<string>} */
    this.seen = new Set();
  }

  /** @returns {boolean} Whether anything is alight. */
  get active() { return this.burning.size > 0; }

  /**
   * Whether a cell can catch right now.
   * @param {number} x Cell X.
   * @param {number} y Cell Y.
   * @param {number} z Cell Z.
   * @returns {boolean} Burnable and not already burning.
   */
  canBurn(x, y, z) {
    return BURNABLE.has(this.world.getBlock(x, y, z)) && !this.burning.has(cellKey(x, y, z));
  }

  /**
   * Put a torch to a cell.
   * @param {number} x Cell X.
   * @param {number} y Cell Y.
   * @param {number} z Cell Z.
   * @param {boolean} [quiet] Skip the ignition log line (used by spread).
   * @returns {boolean} Whether it caught.
   */
  ignite(x, y, z, quiet = false) {
    if (this.burning.size >= MAX_BURNING || !this.canBurn(x, y, z)) return false;
    const fresh = this.burning.size === 0;
    this.burning.set(cellKey(x, y, z), { x, y, z, age: 0 });
    if (fresh) {
      this.lost = 0;
      this.spread = 0;
      this.loggedSpread = 0;
      this.spreadTimer = SPREAD_EVERY;
      this.blazes += 1;
    }
    if (!quiet) this.log(`Fire at ${x}, ${y}, ${z}.`, { kind: 'fire', event: 'ignite', x, y, z });
    return true;
  }

  /**
   * Put out a cell and its six neighbours.
   * @param {number} x Cell X.
   * @param {number} y Cell Y.
   * @param {number} z Cell Z.
   * @returns {number} Cells put out.
   */
  douse(x, y, z) {
    let out = this.burning.delete(cellKey(x, y, z)) ? 1 : 0;
    for (const [dx, dy, dz] of SIDES) if (this.burning.delete(cellKey(x + dx, y + dy, z + dz))) out += 1;
    if (out && this.burning.size === 0) this.finish('doused');
    return out;
  }

  /**
   * Advance every burning cell.
   * @param {number} dt In-game seconds.
   * @returns {void}
   */
  update(dt) {
    if (!(dt > 0) || this.burning.size === 0) return;
    for (const [key, cell] of this.burning) {
      cell.age += dt;
      if (cell.age < BURN_SECONDS) continue;
      this.burning.delete(key);
      if (BURNABLE.has(this.world.getBlock(cell.x, cell.y, cell.z))) {
        this.world.setBlock(cell.x, cell.y, cell.z, MAT.VOID);
        this.lost += 1;
      }
    }
    this.spreadTimer -= dt;
    if (this.spreadTimer <= 0) {
      this.spreadTimer = SPREAD_EVERY;
      this.spreadOnce();
    }
    if (this.burning.size === 0) this.finish('burnt out');
  }

  /**
   * One spread pass: each burning cell tries its neighbours.
   * @returns {number} Cells that caught.
   */
  spreadOnce() {
    const caught = this.caught;
    const seen = this.seen;
    caught.length = 0;
    seen.clear();
    for (const cell of this.burning.values()) {
      for (const [dx, dy, dz] of SIDES) {
        const x = cell.x + dx;
        const y = cell.y + dy;
        const z = cell.z + dz;
        if (this.burning.size + caught.length >= MAX_BURNING) break;
        const key = cellKey(x, y, z);
        // Two burning cells may share a neighbour; it only catches once.
        if (seen.has(key) || !this.canBurn(x, y, z)) continue;
        seen.add(key);
        if (this.rand() >= SPREAD_CHANCE) continue;
        caught.push({ x, y, z, age: 0, key });
      }
    }
    for (const c of caught) {
      if (this.burning.size >= MAX_BURNING) break;
      this.burning.set(c.key, c);
      this.spread += 1;
    }
    if (this.spread - this.loggedSpread >= LOG_EVERY) {
      this.loggedSpread = this.spread - (this.spread % LOG_EVERY);
      this.log(`The fire has spread to ${this.spread} cells.`, { kind: 'fire', event: 'spread', spread: this.spread, burning: this.burning.size });
    }
    caught.length = 0;
    return this.spread;
  }

  /**
   * Close the books on a blaze.
   * @param {string} how 'burnt out' or 'doused'.
   * @returns {void}
   */
  finish(how) {
    this.log(`The fire ${how}; ${this.lost} cell${this.lost === 1 ? '' : 's'} lost.`, { kind: 'fire', event: 'out', how, lost: this.lost, spread: this.spread });
  }

  /**
   * Nearest burning cell to a position.
   * @param {{x:number,y:number,z:number}} p Position.
   * @param {number} [within] Max distance in cells.
   * @returns {Object|null} The cell record, or null.
   */
  nearest(p, within = Infinity) {
    let best = null;
    let bestD = within * within;
    for (const cell of this.burning.values()) {
      const dx = cell.x + 0.5 - p.x;
      const dy = cell.y - p.y;
      const dz = cell.z + 0.5 - p.z;
      const d = dx * dx + dy * dy + dz * dz;
      if (d <= bestD) { bestD = d; best = cell; }
    }
    return best;
  }

  /** @returns {Object} Serialisable state. */
  serialize() {
    return { burning: [...this.burning.values()].map((c) => [c.x, c.y, c.z, Math.round(c.age)]), blazes: this.blazes, lost: this.lost, spread: this.spread };
  }

  /**
   * Restore a saved blaze.
   * @param {Object} raw Previously serialised state.
   * @returns {void}
   */
  restore(raw) {
    if (!raw || typeof raw !== 'object') return;
    this.burning.clear();
    if (Array.isArray(raw.burning)) {
      for (const c of raw.burning.slice(0, MAX_BURNING)) {
        if (!Array.isArray(c) || c.length < 3) continue;
        this.burning.set(cellKey(c[0], c[1], c[2]), { x: c[0], y: c[1], z: c[2], age: c[3] || 0 });
      }
    }
    if (typeof raw.blazes === 'number') this.blazes = raw.blazes;
    if (typeof raw.lost === 'number') this.lost = raw.lost;
    if (typeof raw.spread === 'number') this.spread = raw.spread;
    this.loggedSpread = this.spread - (this.spread % LOG_EVERY);
  }
}
