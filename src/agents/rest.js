/**
 * @file Sleep and rest. Energy is a day-scale need: a waking day drains it,
 * a night in a bed restores it, a nap or an hour by the fire takes the edge
 * off. Beds are inside the lodges and houses once they stand; before that,
 * people sleep near the hearth. Nothing here is scripted by the hour — the
 * scorer still chooses — but the numbers make a night's sleep the obvious
 * choice after dusk and a nap the obvious one when exhausted at noon.
 * @module agents/rest
 */

import { BLUEPRINTS } from './blueprints.js';
import { floorAt } from './pathfind.js';
import { DAY_SECONDS } from '../core/constants.js';

/** Recovery per in-game second: a night's sleep (eight hours) fills the tank; a nap is slower. @readonly */
export const RECOVER = Object.freeze({ sleep: 1 / 480, nap: 1 / 260, fire: 1 / 900 });
/** Phase of dawn and dusk (0 midnight, 0.5 noon). @readonly */
export const HOURS = Object.freeze({ dawn: 0.25, dusk: 0.75 });
/** Blueprints people sleep in, in the order beds are handed out. @type {ReadonlyArray<string>} */
export const HOMES = Object.freeze(['lodgeA', 'lodgeB', 'houseA', 'houseB', 'longhouse', 'houseC']);
/** Shortest night rest, in in-game seconds, when dawn is nearly here. @type {number} */
const MIN_SLEEP = 120;

/**
 * In-game seconds until dawn from a sky phase; 0 by day.
 * @param {number} phase 0..1.
 * @returns {number} Seconds.
 */
export function secondsUntilDawn(phase) {
  const p = ((Number(phase) || 0) % 1 + 1) % 1;
  if (p >= HOURS.dusk) return (1 - p + HOURS.dawn) * DAY_SECONDS;
  if (p < HOURS.dawn) return (HOURS.dawn - p) * DAY_SECONDS;
  return 0;
}

/**
 * How long a night's sleep should last from now.
 * @param {number} phase Sky phase.
 * @returns {number} In-game seconds, never under `MIN_SLEEP`.
 */
export const sleepLength = (phase) => Math.max(MIN_SLEEP, secondsUntilDawn(phase));

/**
 * Whether someone is asleep right now.
 * @param {Object} agent The inhabitant.
 * @returns {boolean} True while lying in bed.
 */
export const asleep = (agent) => Boolean(agent.plan && agent.plan.sleep && agent.state === 'acting');

/**
 * Walking pace factor from tiredness: the exhausted move at seventy percent.
 * @param {Object} agent The inhabitant.
 * @returns {number} 0.7..1.
 */
export const tiredFactor = (agent) => 0.7 + 0.3 * Math.max(0, Math.min(1, agent.needs.energy));

/**
 * Recover while resting: continuous, so an interrupted night still counts.
 * @param {Object} agent The inhabitant, resting and acting.
 * @param {number} dt In-game seconds.
 * @param {Object} ctx Sim context.
 * @returns {void}
 */
export function restStep(agent, dt, ctx) {
  const plan = agent.plan;
  if (!plan || agent.state !== 'acting') return;
  const rate = plan.sleep ? RECOVER.sleep : plan.action === 'relax' ? RECOVER.fire : RECOVER.nap;
  agent.needs.energy = Math.min(1, agent.needs.energy + rate * dt);
  if (plan.sleep && ctx.settlement.shelters(agent.position)) agent.needs.safety = Math.min(1, agent.needs.safety + dt / 900);
  if (plan.action === 'relax') {
    agent.affect.weariness = Math.max(0, agent.affect.weariness - dt / 400);
    agent.affect.contentment = Math.min(1, agent.affect.contentment + dt / 600);
  }
}

/**
 * The interior floor cells of a built home, from its blueprint's wall footprint.
 * @param {Object} blueprint The blueprint. @param {{x:number,y:number,z:number}} origin The hearth.
 * @returns {Array<{x:number,y:number,z:number}>} Cells inside the walls.
 */
export function interiorOf(blueprint, origin) {
  const floor = blueprint.plan(origin).filter((c) => c.y === origin.y);
  if (!floor.length) return [];
  const xs = floor.map((c) => c.x), zs = floor.map((c) => c.z);
  const x0 = Math.min(...xs), x1 = Math.max(...xs), z0 = Math.min(...zs), z1 = Math.max(...zs);
  const out = [];
  for (let x = x0 + 1; x < x1; x += 1) for (let z = z0 + 1; z < z1; z += 1) out.push({ x, y: origin.y, z });
  return out;
}

/**
 * Where this person sleeps: a bed in a standing home, handed out in roster
 * order across every built home, else a spot near the hearth.
 * @param {Object} agent The inhabitant.
 * @param {import('./settlement.js').Settlement} settlement The settlement.
 * @param {number} index Their roster index.
 * @returns {{x:number,y:number,z:number}} A standable cell.
 */
export function bedFor(agent, settlement, index) {
  const beds = [];
  for (const id of HOMES) {
    if (!settlement.built.has(id)) continue;
    const bp = BLUEPRINTS.find((b) => b.id === id);
    if (bp) beds.push(...interiorOf(bp, settlement.hearth));
  }
  if (!beds.length) return settlement.restSpot(agent);
  const bed = beds[index % beds.length];
  const y = floorAt(settlement.world, bed.x, bed.z, bed.y);
  return y >= 0 ? { x: bed.x, y, z: bed.z } : settlement.restSpot(agent);
}
