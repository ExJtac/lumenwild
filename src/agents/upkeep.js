/**
 * @file Structures decay, and keeping them standing is real work.
 *
 * Every so often one finished structure is inspected at one cell. Rarely a
 * cell gives — a wall in the wind, a post in the frost — and the gap goes into
 * the settlement's build queue as a repair, which the ordinary `build` action
 * closes. Repairs are flagged so the scorer can favour them, and every failure
 * lands in the chronicle so the Leader sees the town age.
 *
 * @module agents/upkeep
 */

import { MAT, isLiquid } from '../core/constants.js';
import { BLUEPRINTS } from './blueprints.js';
import { TOWN_BLUEPRINTS } from './blueprintsTown.js';

/** In-game seconds between inspections. @type {number} */
export const INSPECT_EVERY_S = 1800;

/** Chance an inspected, intact cell fails. @type {number} */
export const FAIL_CHANCE = 0.08;

/** How a cell goes, chosen by the same roll that broke it. @type {ReadonlyArray<string>} */
const HOW = Object.freeze(['gave in the wind', 'crumbled in the frost', 'came loose in the rain', 'slumped after the thaw']);

/** @param {number} x @param {number} y @param {number} z @returns {string} Cell key. */
const keyOf = (x, y, z) => `${x},${y},${z}`;

export class Upkeep {
  /**
   * @param {import('../world/world.js').World} world The world structures stand in.
   * @param {import('./settlement.js').Settlement} settlement Owner of `built` and the queue.
   * @param {{log?: {record: Function}}|null} society For the chronicle; may be null.
   * @param {() => number} rand Deterministic random in [0,1).
   */
  constructor(world, settlement, society, rand) {
    this.world = world;
    this.settlement = settlement;
    this.society = society;
    this.rand = rand;
    /** Every blueprint that can be inspected, by id. @type {Map<string, Object>} */
    this.blueprints = new Map();
    for (const b of [...BLUEPRINTS, ...TOWN_BLUEPRINTS]) if (!this.blueprints.has(b.id)) this.blueprints.set(b.id, b);
    /** Repairs waiting on a builder. @type {Array<Object>} */
    this.pending = [];
    this.clock = 0;
    this.inspections = 0;
    this.failures = 0;
    this.repaired = 0;
  }

  /**
   * Advance the clock; inspect when it is time.
   * @param {number} dt In-game seconds elapsed.
   * @returns {void}
   */
  update(dt) {
    this.clock += dt;
    while (this.clock >= INSPECT_EVERY_S) {
      this.clock -= INSPECT_EVERY_S;
      this.inspect();
    }
    this.syncQueue();
  }

  /**
   * Look at one cell of one finished structure; break it on a bad roll.
   * @returns {Object|null} The cell that failed, or null.
   */
  inspect() {
    const built = [...this.settlement.built].filter((id) => this.blueprints.has(id));
    if (!built.length) return null;
    this.inspections += 1;
    const blueprint = this.blueprints.get(built[Math.floor(this.rand() * built.length)]);
    const cells = blueprint.plan({ ...this.settlement.hearth }).filter((c) => c.y > 0 && !isLiquid(c.id));
    if (!cells.length) return null;
    const cell = cells[Math.floor(this.rand() * cells.length)];
    if (this.world.getBlock(cell.x, cell.y, cell.z) !== cell.id) return null;
    const roll = this.rand();
    if (roll >= FAIL_CHANCE) return null;
    return this.fail(blueprint, cell, roll);
  }

  /**
   * Break a cell and queue its repair.
   * @param {{id: string, label: string}} blueprint Structure it belongs to.
   * @param {{x:number,y:number,z:number,id:number}} cell The cell that goes.
   * @param {number} roll The roll that broke it, for a varied line.
   * @returns {Object} The repair cell.
   */
  fail(blueprint, cell, roll) {
    this.world.setBlock(cell.x, cell.y, cell.z, MAT.VOID);
    this.failures += 1;
    const repair = {
      x: cell.x, y: cell.y, z: cell.z, id: cell.id,
      label: 'repairing the ' + blueprint.label, blueprint: blueprint.id, repair: true,
    };
    const key = keyOf(cell.x, cell.y, cell.z);
    if (!this.pending.some((c) => c.key === key)) this.pending.push({ ...repair, key });
    const how = HOW[Math.floor((roll / FAIL_CHANCE) * HOW.length) % HOW.length];
    const part = cell.id === MAT.CANOPY ? 'The roof' : cell.id === MAT.LUMEN ? 'The light' : 'A wall';
    this.record(`${part} of the ${blueprint.label} ${how}.`, { kind: 'decay', blueprint: blueprint.id, x: cell.x, y: cell.y, z: cell.z, material: cell.id });
    return repair;
  }

  /**
   * Keep the settlement queue holding every open repair; drop the ones done.
   * @returns {void}
   */
  syncQueue() {
    const queue = this.settlement.queue;
    for (let i = this.pending.length - 1; i >= 0; i -= 1) {
      const cell = this.pending[i];
      if (this.world.getBlock(cell.x, cell.y, cell.z) === cell.id) {
        this.pending.splice(i, 1);
        this.repaired += 1;
        this.record(`The ${cell.label.replace('repairing the ', '')} is mended.`, { kind: 'repair', blueprint: cell.blueprint, x: cell.x, y: cell.y, z: cell.z });
        continue;
      }
      if (!queue.some((c) => c.x === cell.x && c.y === cell.y && c.z === cell.z)) {
        queue.unshift({ x: cell.x, y: cell.y, z: cell.z, id: cell.id, label: cell.label, blueprint: cell.blueprint, repair: true });
      }
    }
  }

  /**
   * Put a line in the chronicle when there is one to put it in.
   * @param {string} text The line.
   * @param {Object} data Structured detail.
   * @returns {void}
   */
  record(text, data) {
    if (this.society && this.society.log) this.society.log.record('event', null, text, data);
  }

  /** @returns {{inspections: number, failures: number, repaired: number, pending: number}} Counts. */
  stats() {
    return { inspections: this.inspections, failures: this.failures, repaired: this.repaired, pending: this.pending.length };
  }

  /** @returns {Object} Serialisable state. */
  serialize() {
    return {
      clock: this.clock, pending: this.pending.map((c) => ({ ...c })),
      inspections: this.inspections, failures: this.failures, repaired: this.repaired,
    };
  }

  /**
   * Restore saved upkeep state.
   * @param {Object} raw Previously serialised state.
   * @returns {void}
   */
  restore(raw) {
    if (!raw || typeof raw !== 'object') return;
    if (typeof raw.clock === 'number') this.clock = raw.clock;
    if (Array.isArray(raw.pending)) this.pending = raw.pending.map((c) => ({ ...c, key: keyOf(c.x, c.y, c.z) }));
    for (const k of ['inspections', 'failures', 'repaired']) if (typeof raw[k] === 'number') this[k] = raw[k];
  }
}
