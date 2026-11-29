/**
 * @file The valley heals.
 *
 * Every cell a gatherer takes is remembered on the settlement (see
 * `agents/work.js`). This module walks that memory a few entries at a time and,
 * once enough in-game time has passed and the cell still looks the way the
 * harvest left it, puts the resource back: moss creeps over bare loam, a
 * sapling rises where a trunk was felled. Stone and lumen do not return; their
 * entries are pruned so the list stays bounded. Harvest becomes a cycle
 * rather than a slow desert.
 *
 * @module world/regrowth
 */

import { MAT, isSolid } from '../core/constants.js';

/** In-game seconds before stripped moss returns. @type {number} */
export const MOSS_REGROW_S = 600;
/** In-game seconds before a felled trunk regrows. @type {number} */
export const EMBERWOOD_REGROW_S = 1500;
/** In-game seconds after which non-regrowing entries are forgotten. @type {number} */
export const PRUNE_S = 3000;
/** Entries examined per update call. @type {number} */
export const SCAN_PER_CALL = 12;

/**
 * Regrows harvested cells over time.
 *
 * Scans `settlement.harvested` round-robin, at most {@link SCAN_PER_CALL}
 * entries per call, so the cost is flat no matter how much has been taken.
 */
export class Regrowth {
  /**
   * @param {import('./world.js').World} world The world to heal.
   * @param {Object} settlement Settlement holding the `harvested` list.
   * @param {(cell: {x:number,y:number,z:number}, material: number) => void} [onRegrow]
   *   Called after each regrowth, e.g. to write the chronicle.
   * @param {() => number} [now] In-game clock the harvest stamps were taken
   *   from (`() => society.elapsed`). Without it an internal clock advanced by
   *   `update(dt)` is used.
   */
  constructor(world, settlement, onRegrow = null, now = null) {
    this.world = world;
    this.settlement = settlement;
    this.onRegrow = onRegrow;
    this.now = now;
    this.clock = 0;
    this.cursor = 0;
    this.regrown = 0;
  }

  /**
   * Advance the healing clock and examine a bounded slice of the memory.
   * @param {number} dt In-game seconds since the last call.
   * @returns {number} How many cells regrew this call.
   */
  update(dt) {
    this.clock += dt;
    const list = this.settlement.harvested;
    if (!Array.isArray(list) || list.length === 0) return 0;
    const t = this.now ? this.now() : this.clock;
    const budget = Math.min(SCAN_PER_CALL, list.length);
    let grew = 0;
    for (let n = 0; n < budget; n += 1) {
      if (this.cursor >= list.length) this.cursor = 0;
      const entry = list[this.cursor];
      const verdict = this.examine(entry, t - entry.t);
      if (verdict === 'keep') {
        this.cursor += 1;
      } else {
        // Remove without advancing so the entry that slid in is seen next.
        list.splice(this.cursor, 1);
        if (verdict === 'grew') grew += 1;
        if (list.length === 0) break;
      }
    }
    return grew;
  }

  /**
   * Decide what to do with one remembered cell.
   * @param {{x:number,y:number,z:number,was:number,t:number}} entry The memory.
   * @param {number} age In-game seconds since the harvest.
   * @returns {'keep'|'grew'|'drop'} Whether to keep the entry, regrow, or forget.
   */
  examine(entry, age) {
    const w = this.world;
    const { x, y, z } = entry;
    if (entry.was === MAT.MOSS) {
      if (age < MOSS_REGROW_S) return 'keep';
      const stillLoam = w.getBlock(x, y, z) === MAT.LOAM && w.getBlock(x, y + 1, z) === MAT.VOID;
      if (!stillLoam) return 'drop';
      this.grow(entry, MAT.MOSS);
      return 'grew';
    }
    if (entry.was === MAT.EMBERWOOD) {
      if (age < EMBERWOOD_REGROW_S) return 'keep';
      const clear = w.getBlock(x, y, z) === MAT.VOID && isSolid(w.getBlock(x, y - 1, z));
      if (!clear) return 'drop';
      this.grow(entry, MAT.EMBERWOOD);
      if (w.getBlock(x, y + 1, z) === MAT.VOID && w.getBlock(x, y + 2, z) === MAT.VOID) {
        w.setBlock(x, y + 1, z, MAT.CANOPY);
      }
      return 'grew';
    }
    // Chalkrib, lumen and anything unknown: the ground does not give it back.
    return age >= PRUNE_S ? 'drop' : 'keep';
  }

  /**
   * Put a material back and tell whoever is listening.
   * @param {{x:number,y:number,z:number}} cell Where.
   * @param {number} material What.
   * @returns {void}
   */
  grow(cell, material) {
    this.world.setBlock(cell.x, cell.y, cell.z, material);
    this.regrown += 1;
    if (this.onRegrow) this.onRegrow(cell, material);
  }

  /**
   * @returns {{pending: number, regrown: number}} Entries waiting and cells healed.
   */
  stats() {
    const list = this.settlement.harvested;
    return { pending: Array.isArray(list) ? list.length : 0, regrown: this.regrown };
  }
}

/**
 * Serialisable copy of the settlement's harvest memory.
 * @param {Object} settlement Settlement holding `harvested`.
 * @returns {Array<{x:number,y:number,z:number,was:number,t:number}>} Plain entries.
 */
export function serializeHarvested(settlement) {
  const list = settlement.harvested;
  if (!Array.isArray(list)) return [];
  return list.map((e) => ({ x: e.x, y: e.y, z: e.z, was: e.was, t: e.t }));
}

/**
 * Restore the harvest memory from a save, ignoring malformed entries.
 * @param {Object} settlement Settlement to receive `harvested`.
 * @param {*} raw Value previously returned by {@link serializeHarvested}.
 * @returns {void}
 */
export function restoreHarvested(settlement, raw) {
  if (!Array.isArray(raw)) return;
  const valid = (e) => e && typeof e === 'object'
    && Number.isInteger(e.x) && Number.isInteger(e.y) && Number.isInteger(e.z)
    && Number.isInteger(e.was) && typeof e.t === 'number';
  settlement.harvested = raw.filter(valid).map((e) => ({ x: e.x, y: e.y, z: e.z, was: e.was, t: e.t }));
}
