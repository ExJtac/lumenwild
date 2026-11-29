/**
 * @file Work that leaves a mark on the world.
 *
 * Gathering used to add to an abstract stock while the trees, the rock and the
 * moss stood untouched. Now a felled trunk is gone, a quarried cell is a hole,
 * stripped moss shows loam beneath — and the gatherer carries what they took
 * back to the store, so the settlement's traffic is something you can watch.
 *
 * @module agents/work
 */

import { MAT } from '../core/constants.js';
import { yieldMultiplier, toolFor, useTool } from './gear.js';

/** What each gathering action takes from the world and puts in a pack. */
export const GATHER = Object.freeze({
  forage: { material: MAT.MOSS, leaves: MAT.LOAM, key: 'forage', amount: 3 },
  timber: { material: MAT.EMBERWOOD, leaves: MAT.VOID, key: 'timber', amount: 2 },
  quarry: { material: MAT.CHALKRIB, leaves: MAT.VOID, key: 'stone', amount: 3 },
  delve: { material: MAT.LUMEN, leaves: MAT.VOID, key: 'lumen', amount: 1 },
});

/** Most recent harvested cells the settlement remembers, for regrowth. */
export const HARVEST_MEMORY = 400;

/**
 * Remember a taken cell on the settlement so the valley can heal it later.
 * The list is bounded; the oldest entry drops first.
 * @param {Object} ctx Sim context with `settlement` and, when present, `society`.
 * @param {{x:number,y:number,z:number}} cell The cell that was taken.
 * @param {number} was Material id that stood there before the harvest.
 * @returns {void}
 */
export function recordHarvest(ctx, cell, was) {
  const settlement = ctx.settlement;
  const list = settlement.harvested || (settlement.harvested = []);
  const t = ctx.society && typeof ctx.society.elapsed === 'number' ? ctx.society.elapsed : 0;
  list.push({ x: cell.x, y: cell.y, z: cell.z, was, t });
  if (list.length > HARVEST_MEMORY) list.splice(0, list.length - HARVEST_MEMORY);
}

/**
 * Take a resource cell out of the world and load it onto the agent.
 * @param {Object} agent The gatherer.
 * @param {Object} ctx Sim context.
 * @param {Object} plan The finished gathering plan; `plan.cell` is where it was.
 * @returns {boolean} Whether anything was actually taken.
 */
export function harvest(agent, ctx, plan) {
  const spec = GATHER[plan.action];
  if (!spec) return false;
  const cell = plan.cell;
  const world = ctx.settlement.world;
  let taken = false;
  if (cell && world.getBlock(cell.x, cell.y, cell.z) === spec.material) {
    world.setBlock(cell.x, cell.y, cell.z, spec.leaves);
    recordHarvest(ctx, cell, spec.material);
    taken = true;
  }
  // The resource may have been taken by someone else first; a short search
  // around the stand still yields, so a wasted trip is rare rather than common.
  const base = taken ? spec.amount : Math.max(1, spec.amount - 1);
  const amount = Math.round(base * yieldMultiplier(agent, plan.action));
  const tool = toolFor(agent, plan.action);
  if (tool) useTool(agent, tool, ctx);
  agent.carrying = { key: spec.key, amount, from: plan.verb };
  // Credit is earned at the face; the store only sees it when it is unloaded.
  agent.credit(spec.key, amount);
  return taken;
}

/**
 * Where a loaded gatherer walks to unload: the storehouse door once it stands,
 * the hearth until then.
 * @param {import('./settlement.js').Settlement} settlement The settlement.
 * @returns {{x:number,y:number,z:number}} Somewhere to stand and unload.
 */
export function storeSpot(settlement) {
  const h = settlement.hearth;
  if (settlement.built.has('store')) return settlement.standNear({ x: h.x - 4, y: h.y, z: h.z });
  return settlement.standNear({ x: h.x + 2, y: h.y, z: h.z });
}

/**
 * Put down the load.
 * @param {Object} agent The carrier.
 * @param {Object} ctx Sim context.
 * @returns {{key: string, amount: number}|null} What was unloaded.
 */
export function unload(agent, ctx) {
  const load = agent.carrying;
  if (!load) return null;
  agent.carrying = null;
  ctx.settlement.deposit(load.key, load.amount);
  ctx.society.log.record('work', agent.id, `${agent.name} brought ${load.amount} ${load.key} to the store.`, { key: load.key, amount: load.amount, stock: ctx.settlement.stock[load.key] });
  return load;
}
