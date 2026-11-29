/**
 * @file The `craft` action: make the tool or garment that would help most.
 *
 * A herder wants shears and a bucket, a mason a pickaxe and an axe, anyone
 * cold a cloak, anyone uneasy after dark a torch. The action scores from how
 * badly the best missing piece is wanted and how easily the stock covers it,
 * walks to the workbench (the hearth until it stands), and on completion takes
 * the cost from the store and hands over the piece. Merged into `ACTIONS` by
 * `actions.js`.
 *
 * @module agents/actionsCraft
 */

import { MAT } from '../core/constants.js';
import { want } from './score.js';
import { spark } from './affect.js';
import { hasTool, canCraft, costOf, equip, WORKBENCH } from './gear.js';

/** Where the workbench stands relative to the hearth. */
export const WORKBENCH_OFFSET = Object.freeze({ x: -3, z: 6 });

/**
 * The workbench: a 2x2 chalkrib base with an emberwood bench on top, just off
 * the hearth. Registered in `blueprints.js` at priority 1.7.
 * @param {{x:number,y:number,z:number}} o Origin (hearth) cell.
 * @returns {Array<Object>} Cells to place.
 */
export function workbenchPlan(o) {
  const x0 = o.x + WORKBENCH_OFFSET.x;
  const z0 = o.z + WORKBENCH_OFFSET.z;
  const cells = [];
  for (let dx = 0; dx < 2; dx += 1) {
    for (let dz = 0; dz < 2; dz += 1) cells.push({ x: x0 + dx, y: o.y, z: z0 + dz, id: MAT.CHALKRIB });
  }
  cells.push({ x: x0, y: o.y + 1, z: z0, id: MAT.EMBERWOOD });
  cells.push({ x: x0 + 1, y: o.y + 1, z: z0, id: MAT.EMBERWOOD });
  return cells;
}

/**
 * Where to stand and craft: beside the workbench once it stands, at the hearth
 * until then.
 * @param {Object} settlement The settlement.
 * @returns {{x:number,y:number,z:number}} A standable cell.
 */
export function craftSpot(settlement) {
  const h = settlement.hearth;
  if (settlement.built && settlement.built.has(WORKBENCH) && typeof settlement.standNear === 'function') {
    return settlement.standNear({ x: h.x + WORKBENCH_OFFSET.x, y: h.y + 1, z: h.z + WORKBENCH_OFFSET.z });
  }
  return h;
}

/** What each role reaches for first. @type {Object<string, ReadonlyArray<string>>} */
export const ROLE_WISHES = Object.freeze({
  herder: ['shears', 'bucket'],
  mason: ['pickaxe', 'axe'],
  digger: ['pickaxe', 'axe'],
  forager: ['hoe', 'bucket'],
  cook: ['hoe', 'bucket'],
  warden: ['knife', 'torch'],
  scout: ['knife', 'torch'],
  tinker: ['pickaxe', 'lantern'],
  apprentice: ['axe', 'torch'],
  quartermaster: ['axe', 'lantern'],
  healer: ['knife', 'lantern'],
  archivist: ['lantern', 'torch'],
  cartographer: ['torch', 'knife'],
  elder: ['lantern', 'cloak'],
});

/** Dwell at the bench, in in-game seconds. @type {number} */
export const CRAFT_DWELL = 12;

/**
 * The pieces this inhabitant wishes for, most pressing first, each with how
 * badly it is wanted (0..1).
 * @param {Object} a The inhabitant.
 * @param {Object} ctx Sim context: { night, settlement }.
 * @returns {Array<{kind: string, need: number}>} Wishes.
 */
export function wishlist(a, ctx) {
  const wishes = [];
  if (a.needs.warmth < 0.5) wishes.push({ kind: 'cloak', need: 0.5 + want(a.needs.warmth) });
  if (ctx.night && a.needs.safety < 0.5) wishes.push({ kind: 'torch', need: 0.5 + want(a.needs.safety) });
  const roleWish = ROLE_WISHES[a.role] || ['axe', 'torch'];
  for (let i = 0; i < roleWish.length; i += 1) wishes.push({ kind: roleWish[i], need: 0.5 - i * 0.12 });
  // A lantern lights better than a torch; the timid want one at night.
  if (ctx.night && a.traits.grit < 0.4) wishes.push({ kind: 'lantern', need: 0.3 });
  return wishes;
}

/**
 * The first wished-for piece this inhabitant lacks and the settlement can make.
 * @param {Object} a The inhabitant.
 * @param {Object} ctx Sim context.
 * @returns {{kind: string, need: number, cost: Object<string, number>}|null} The pick, or null.
 */
export function pickCraft(a, ctx) {
  const settlement = ctx.settlement;
  const stock = settlement.stock;
  const wishes = wishlist(a, ctx);
  for (const wish of wishes) {
    if (hasTool(a, wish.kind)) continue;
    // A torch is not wanted by someone already carrying a lantern.
    if (wish.kind === 'torch' && hasTool(a, 'lantern')) continue;
    if (!canCraft(wish.kind, stock, settlement)) continue;
    return { kind: wish.kind, need: wish.need, cost: costOf(wish.kind, stock) };
  }
  return null;
}

/**
 * How comfortably the stock covers a recipe: 1 when there is plenty left
 * after, falling toward 0.3 when the recipe would empty a shelf.
 * @param {Object<string, number>} cost The recipe.
 * @param {Object<string, number>} stock The settlement's stock.
 * @returns {number} Affordability, 0.3..1.
 */
export function affordability(cost, stock) {
  let worst = 1;
  for (const key in cost) {
    const left = (stock[key] || 0) - cost[key];
    worst = Math.min(worst, Math.min(1, left / (cost[key] * 3)));
  }
  return 0.3 + Math.max(0, worst) * 0.7;
}

/**
 * The word before a kind: shears and boots come in pairs.
 * @param {string} kind Gear kind.
 * @returns {string} 'a' or 'a pair of'.
 */
export const article = (kind) => (kind === 'shears' || kind === 'boots' ? 'a pair of' : 'a');

/** @type {ReadonlyArray<Object>} */
export const CRAFT_ACTIONS = Object.freeze([
  {
    id: 'craft',
    verb: 'crafting',
    score: (a, ctx) => {
      const pick = pickCraft(a, ctx);
      if (!pick) return 0;
      const afford = affordability(pick.cost, ctx.settlement.stock);
      const role = a.role === 'tinker' ? 0.2 : 0;
      return (pick.need * 0.9 + role + 0.15) * afford * (0.45 + a.traits.diligence * 0.6);
    },
    begin: (a, ctx) => {
      const pick = pickCraft(a, ctx);
      const kind = pick ? pick.kind : 'torch';
      return {
        action: 'craft', verb: `making ${article(kind)} ${kind}`,
        destination: craftSpot(ctx.settlement), dwell: CRAFT_DWELL, working: true, kind,
        complete: (agent, c, plan) => { craftComplete(agent, c, plan.kind); },
      };
    },
  },
]);

/**
 * Finish a craft: pay the recipe from stock, hand over the piece, record it.
 * Does nothing if the stock ran short while they walked.
 * @param {Object} agent The crafter.
 * @param {Object} ctx Sim context.
 * @param {string} kind Gear kind.
 * @returns {boolean} Whether the piece was made.
 */
export function craftComplete(agent, ctx, kind) {
  const settlement = ctx.settlement;
  if (!canCraft(kind, settlement.stock, settlement)) return false;
  const cost = costOf(kind, settlement.stock);
  for (const key in cost) settlement.take(key, cost[key]);
  equip(agent, kind);
  agent.credit('crafted', 1);
  agent.needs.purpose = Math.min(1, agent.needs.purpose + 0.2);
  spark(agent, 0.15);
  const paid = Object.keys(cost).map((k) => `${cost[k]} ${k}`).join(' and ');
  if (ctx.society && ctx.society.log) {
    ctx.society.log.record('work', agent.id, `${agent.name} made ${article(kind)} ${kind} from ${paid}.`, { item: kind, cost });
  }
  if (typeof agent.remember === 'function') agent.remember(`I made myself ${article(kind)} ${kind}.`);
  return true;
}
