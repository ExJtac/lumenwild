/**
 * @file How an inhabitant's body moves along the ground.
 *
 * Deliberately not the player's swept-AABB physics. Agents follow a surface
 * path and snap to the walkable floor, which is far cheaper and immune to the
 * tunnelling and wedging a full physics body hits when nobody is watching it.
 * Split out of `agent.js` so the brain and the legs can each grow.
 *
 * @module agents/locomotion
 */

import * as THREE from 'three';
import { floorAt } from './pathfind.js';
import { wornBonus } from './gear.js';
import { onRoad, ROAD_SPEED } from '../world/roads.js';
import { TIME_SCALE } from '../core/constants.js';
import { tiredFactor } from './rest.js';

/** A human walking pace in cells per REAL second, whatever the pace of their days. @type {number} */
const PACE = 1.4;
/** The same pace in cells per in-game second, which is what the tick integrates. @type {number} */
const SPEED = PACE / TIME_SCALE;

/** How close counts as arrived. @type {number} */
const ARRIVE = 0.55;

/** Scratch vector, reused so the tick loop allocates nothing. */
const _to = new THREE.Vector3();

/**
 * Walk one step along the agent's current path.
 * @param {import('./agent.js').Agent} agent The walker.
 * @param {number} dt Elapsed in-game seconds.
 * @returns {void}
 */
export function travelStep(agent, dt) {
  const next = agent.path[0];
  if (!next) {
    agent.state = 'acting';
    agent.dwellLeft = agent.plan ? agent.plan.dwell : 4;
    return;
  }

  _to.set(next.x + 0.5, next.y, next.z + 0.5).sub(agent.position);
  const flat = Math.hypot(_to.x, _to.z);
  if (flat < ARRIVE) {
    agent.position.set(next.x + 0.5, next.y, next.z + 0.5);
    agent.path.shift();
    if (!agent.path.length) {
      agent.state = 'acting';
      agent.dwellLeft = agent.plan ? agent.plan.dwell : 4;
    }
    return;
  }

  const road = onRoad(agent.world, Math.floor(agent.position.x), Math.round(agent.position.y), Math.floor(agent.position.z)) ? ROAD_SPEED : 1;
  const step = Math.min(flat, SPEED * dt * (0.75 + agent.traits.diligence * 0.5) * wornBonus(agent, false).speed * road * tiredFactor(agent));
  agent.position.x += (_to.x / flat) * step;
  agent.position.z += (_to.z / flat) * step;
  agent.facing = Math.atan2(_to.x, _to.z);

  // Track the walkable floor rather than simulating a falling body.
  const fy = floorAt(agent.world, Math.floor(agent.position.x), Math.floor(agent.position.z), agent.position.y);
  if (fy >= 0) agent.position.y += (fy - agent.position.y) * Math.min(1, dt * 9);
}

/**
 * Move a body directly, used when the Leader is possessing it.
 *
 * Refuses a step into a solid cell rather than resolving a collision, which is
 * enough for a walking body on a surface path and cannot wedge the agent inside
 * terrain the way a partial push-out can.
 *
 * @param {import('./agent.js').Agent} agent The possessed inhabitant.
 * @param {number} dx Step along X in cells.
 * @param {number} dz Step along Z in cells.
 * @returns {void}
 */
export function stepBody(agent, dx, dz) {
  const nx = agent.position.x + dx;
  const nz = agent.position.z + dz;
  const cx = Math.floor(nx);
  const cz = Math.floor(nz);
  const fy = floorAt(agent.world, cx, cz, agent.position.y);
  // Refuse a step onto ground that is missing or more than one cell of climb.
  if (fy < 0 || Math.abs(fy - agent.position.y) > 1.35) return;
  agent.position.x = nx;
  agent.position.z = nz;
  agent.position.y += (fy - agent.position.y) * 0.4;
  agent.path.length = 0;
}
