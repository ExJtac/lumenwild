/**
 * @file Roads between the settlement's hubs: planned, laid one cell at a time,
 * worn by hauling, and repaired.
 *
 * A road is a list of surface cells found by the same A* the inhabitants walk
 * with, so it follows the ground they already use. Laying goes through the
 * ordinary build queue: someone claims a cell, walks to it and sets it, so a
 * road appears the way a wall does. Packed earth is faster underfoot, but every
 * loaded hauler that crosses a cell wears it a little, and a rutted cell falls
 * back to loam and asks to be relaid.
 *
 * @module world/roads
 */

import { MAT } from '../core/constants.js';
import { findPath, floorAt } from '../agents/pathfind.js';

/** Road surface material; packed earth once constants know it, palesand until then. @type {number} */
export const ROAD_MAT = MAT.PACKEDEARTH !== undefined ? MAT.PACKEDEARTH : MAT.PALESAND;

/** Walking speed multiplier on a road cell. @type {number} */
export const ROAD_SPEED = 1.35;

/** Wear above which a cell ruts. @type {number} */
export const RUT_AT = 40;

/** Wear one loaded crossing adds. @type {number} */
const WEAR_PER_PASS = 1;

/** Expansion budget for a road search; generous, since it runs once per road. @type {number} */
const ROAD_NODES = 6000;

/** Update calls to wait before re-planning a road that found no route. @type {number} */
const RETRY_AFTER_CALLS = 1800;

/** Ground a road may replace. Structures and rock are left as they are. */
const PAVEABLE = new Set([MAT.LOAM, MAT.MOSS, MAT.PALESAND, ROAD_MAT]);

/** @param {number} x @param {number} y @param {number} z @returns {string} Cell key. */
const keyOf = (x, y, z) => `${x},${y},${z}`;

/**
 * True when a body standing at this cell is on a road.
 * @param {import('./world.js').World} world World to probe.
 * @param {number} x Cell X.
 * @param {number} y Feet cell Y.
 * @param {number} z Cell Z.
 * @returns {boolean} Whether the floor here is road.
 */
export function onRoad(world, x, y, z) {
  return world.getBlock(x, y - 1, z) === ROAD_MAT || world.getBlock(x, y, z) === ROAD_MAT;
}

/**
 * Plan a road between two surface points.
 * @param {{x:number,y:number,z:number}} from Start cell (feet).
 * @param {{x:number,y:number,z:number}} to Goal cell (feet).
 * @param {import('./world.js').World} world World to search.
 * @returns {Array<{x:number,y:number,z:number,id:number}>} Floor cells to set, start to goal; empty when unreachable.
 */
export function roadPlan(from, to, world) {
  const sy = floorAt(world, from.x, from.z, from.y);
  if (sy < 0) return [];
  const path = findPath(world, from, to, { maxNodes: ROAD_NODES, tolerance: 0 });
  if (!path.length) return [];
  const cells = [];
  const nodes = [{ x: from.x, y: sy, z: from.z }, ...path];
  for (const node of nodes) {
    const y = node.y - 1;
    if (y <= 0) continue;
    if (!PAVEABLE.has(world.getBlock(node.x, y, node.z))) continue;
    cells.push({ x: node.x, y, z: node.z, id: ROAD_MAT });
  }
  return cells;
}

export class Roads {
  /**
   * @param {import('./world.js').World} world The world roads are laid in.
   * @param {import('../agents/settlement.js').Settlement} settlement Owner of the build queue.
   * @param {{log?: (text: string, data?: Object) => void}} [hooks] Optional chronicle hook.
   */
  constructor(world, settlement, hooks = {}) {
    this.world = world;
    this.settlement = settlement;
    this.hooks = hooks;
    /** Road names already planned. @type {Set<string>} */
    this.planned = new Set();
    /** Roads that found no route, with calls to wait before trying again. @type {Map<string, number>} */
    this.retry = new Map();
    /** Cells waiting to be laid or relaid. @type {Array<Object>} */
    this.pending = [];
    /** Wear per cell key. @type {Map<string, number>} */
    this.wear = new Map();
    /** Last cell each hauler was counted on, keyed by agent id. @type {Map<string, {x:number,z:number}>} */
    this.lastCell = new Map();
    this.laid = 0;
    this.ruts = 0;
  }

  /**
   * Where roads go: the hearth's edge and the doors of what has been built.
   * @returns {Object<string, {x:number,y:number,z:number}>} Named hub cells (feet).
   */
  hubs() {
    const h = this.settlement.hearth;
    const at = (dx, dz) => {
      const y = floorAt(this.world, h.x + dx, h.z + dz, h.y);
      return { x: h.x + dx, y: y >= 0 ? y : h.y, z: h.z + dz };
    };
    const probe = { id: 'roads', position: { x: h.x, y: h.y, z: h.z } };
    const spot = (mat) => {
      const s = this.settlement.resourceSpot(probe, mat);
      return { x: s.x, y: s.y, z: s.z };
    };
    return {
      hearth: at(0, 3), store: at(-4, -1), well: at(-5, 1), plot: at(8, 7),
      quarry: spot(MAT.CHALKRIB), forest: spot(MAT.EMBERWOOD),
    };
  }

  /**
   * Plan a named road and hand its cells to the build queue.
   * @param {string} name Road name, used once.
   * @param {{x:number,y:number,z:number}} from Start cell.
   * @param {{x:number,y:number,z:number}} to Goal cell.
   * @returns {number} Cells queued.
   */
  queueRoad(name, from, to) {
    if (this.planned.has(name)) return 0;
    const cells = roadPlan(from, to, this.world);
    // No route yet: the ground may change as the town grows, so look again later.
    if (!cells.length) { this.retry.set(name, RETRY_AFTER_CALLS); return 0; }
    this.planned.add(name);
    this.retry.delete(name);
    for (const cell of cells) this.addPending({ ...cell, label: 'road', blueprint: 'road', repair: false });
    if (cells.length && this.hooks.log) this.hooks.log(`A road is marked out to the ${name}.`, { kind: 'road', road: name, cells: cells.length });
    return cells.length;
  }

  /**
   * Remember a cell to lay; duplicates are ignored.
   * @param {Object} cell Cell with x, y, z, id, label, blueprint, repair.
   * @returns {void}
   */
  addPending(cell) {
    const key = keyOf(cell.x, cell.y, cell.z);
    if (this.pending.some((c) => c.key === key)) return;
    this.pending.push({ ...cell, key });
  }

  /**
   * Lay a road cell directly, outside the queue.
   * @param {{x:number,y:number,z:number}} cell Floor cell.
   * @returns {boolean} Whether the cell changed.
   */
  lay(cell) {
    if (this.world.getBlock(cell.x, cell.y, cell.z) === ROAD_MAT) return false;
    this.world.setBlock(cell.x, cell.y, cell.z, ROAD_MAT);
    this.laid += 1;
    return true;
  }

  /**
   * Wear one road cell by one loaded crossing; ruts it when worn through.
   * @param {number} x Floor cell X.
   * @param {number} y Floor cell Y.
   * @param {number} z Floor cell Z.
   * @param {number} [amount] Wear to add.
   * @returns {boolean} Whether the cell rutted.
   */
  wearCell(x, y, z, amount = WEAR_PER_PASS) {
    const key = keyOf(x, y, z);
    const worn = (this.wear.get(key) || 0) + amount;
    if (worn <= RUT_AT) { this.wear.set(key, worn); return false; }
    this.wear.delete(key);
    this.world.setBlock(x, y, z, MAT.LOAM);
    this.ruts += 1;
    this.addPending({ x, y, z, id: ROAD_MAT, label: 'road', blueprint: 'road', repair: true });
    if (this.hooks.log) this.hooks.log(`The road has rutted at ${x}, ${z}; it wants relaying.`, { kind: 'rut', x, y, z });
    return true;
  }

  /**
   * Count a hauler's crossing of whatever road cell they are on.
   * @param {{id: string, carrying: Object|null, position: {x:number,y:number,z:number}}} agent The walker.
   * @returns {void}
   */
  traverse(agent) {
    if (!agent.carrying) { this.lastCell.delete(agent.id); return; }
    const x = Math.floor(agent.position.x);
    const z = Math.floor(agent.position.z);
    const last = this.lastCell.get(agent.id);
    if (last && last.x === x && last.z === z) return;
    if (last) { last.x = x; last.z = z; } else this.lastCell.set(agent.id, { x, z });
    const y = Math.round(agent.position.y) - 1;
    if (this.world.getBlock(x, y, z) === ROAD_MAT) this.wearCell(x, y, z);
  }

  /**
   * Keep the settlement queue holding every pending cell, and drop the ones laid.
   * @returns {void}
   */
  syncQueue() {
    const queue = this.settlement.queue;
    for (let i = this.pending.length - 1; i >= 0; i -= 1) {
      const cell = this.pending[i];
      if (this.world.getBlock(cell.x, cell.y, cell.z) === cell.id) {
        this.pending.splice(i, 1);
        this.laid += 1;
        continue;
      }
      if (!queue.some((c) => c.x === cell.x && c.y === cell.y && c.z === cell.z)) {
        queue.push({ x: cell.x, y: cell.y, z: cell.z, id: cell.id, label: cell.label, blueprint: cell.blueprint, repair: cell.repair });
      }
    }
  }

  /**
   * Advance: wear under haulers, and keep the queue stocked.
   * @param {{agents: Array<Object>}} [society] The population, for hauler wear.
   * @returns {void}
   */
  update(society) {
    if (society && society.agents) for (const agent of society.agents) this.traverse(agent);
    this.syncQueue();
  }

  /** @returns {{planned: number, pending: number, laid: number, ruts: number, worn: number}} Counts. */
  stats() {
    return { planned: this.planned.size, pending: this.pending.length, laid: this.laid, ruts: this.ruts, worn: this.wear.size };
  }

  /** @returns {Object} Serialisable state. */
  serialize() {
    return { planned: [...this.planned], pending: this.pending.map((c) => ({ ...c })), wear: [...this.wear], laid: this.laid, ruts: this.ruts };
  }

  /**
   * Restore saved roads.
   * @param {Object} raw Previously serialised state.
   * @returns {void}
   */
  restore(raw) {
    if (!raw || typeof raw !== 'object') return;
    if (Array.isArray(raw.planned)) this.planned = new Set(raw.planned);
    if (Array.isArray(raw.pending)) this.pending = raw.pending.map((c) => ({ ...c, key: keyOf(c.x, c.y, c.z) }));
    if (Array.isArray(raw.wear)) this.wear = new Map(raw.wear);
    if (typeof raw.laid === 'number') this.laid = raw.laid;
    if (typeof raw.ruts === 'number') this.ruts = raw.ruts;
  }
}

/** Which finished structure opens which road. @type {ReadonlyArray<[string, string]>} */
const ROADS_AFTER = Object.freeze([['store', 'store'], ['well', 'well'], ['plot', 'plot'], ['hall', 'quarry'], ['lodgeB', 'forest']]);

/**
 * Queue the roads whose destinations now exist. Call every update.
 * @param {import('../agents/settlement.js').Settlement} settlement The settlement.
 * @param {Roads} roads The road planner.
 * @returns {number} Roads newly queued this call.
 */
export function planRoadsWhenReady(settlement, roads) {
  let started = 0;
  let hubs = null;
  for (const [building, road] of ROADS_AFTER) {
    if (!settlement.built.has(building) || roads.planned.has(road)) continue;
    const wait = roads.retry.get(road) || 0;
    if (wait > 0) { roads.retry.set(road, wait - 1); continue; }
    if (!hubs) hubs = roads.hubs();
    if (roads.queueRoad(road, hubs.hearth, hubs[road]) > 0) started += 1;
  }
  return started;
}
