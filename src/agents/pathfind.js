/**
 * @file Surface A* for inhabitants walking the Lumenwild.
 *
 * Searches the walkable skin of the terrain rather than the full voxel volume:
 * a node is a column position whose floor is solid and which has head clearance.
 * Vertical movement is limited to one cell per step, which is what keeps paths
 * looking like walking instead of climbing. Every search is capped by
 * `maxNodes`, and the caller is expected to spread searches across frames.
 *
 * @module agents/pathfind
 */

import { isSolid, isLiquid, CHUNK_Y } from '../core/constants.js';

/** Height, in cells, an inhabitant needs above the floor. @type {number} */
const CLEARANCE = 2;

/** How far up or down a single step may move. @type {number} */
const STEP = 1;

/** Neighbour offsets: 4-connected, so paths hug the terrain honestly. */
const OFFSETS = Object.freeze([[1, 0], [-1, 0], [0, 1], [0, -1]]);

/**
 * Find the standing floor for a column near a target height.
 * @param {import('../world/world.js').World} world World to probe.
 * @param {number} x Cell X.
 * @param {number} z Cell Z.
 * @param {number} nearY Height to search around.
 * @returns {number} Y of the cell an inhabitant stands on, or -1 when none.
 */
export function floorAt(world, x, z, nearY) {
  const start = Math.max(1, Math.min(CHUNK_Y - CLEARANCE - 1, Math.round(nearY)));
  for (let d = 0; d <= 6; d += 1) {
    for (const y of d === 0 ? [start] : [start + d, start - d]) {
      if (y < 1 || y >= CHUNK_Y - CLEARANCE) continue;
      if (!isSolid(world.getBlock(x, y - 1, z))) continue;
      let clear = true;
      for (let h = 0; h < CLEARANCE; h += 1) {
        const cell = world.getBlock(x, y + h, z);
        if (isSolid(cell)) { clear = false; break; }
      }
      if (clear) return y;
    }
  }
  return -1;
}

/**
 * True when an inhabitant can stand at this exact cell.
 * @param {import('../world/world.js').World} world World to probe.
 * @param {number} x Cell X.
 * @param {number} y Cell Y of the feet.
 * @param {number} z Cell Z.
 * @returns {boolean} Whether the cell is standable.
 */
export function standable(world, x, y, z) {
  if (y < 1 || y >= CHUNK_Y - CLEARANCE) return false;
  if (!isSolid(world.getBlock(x, y - 1, z))) return false;
  for (let h = 0; h < CLEARANCE; h += 1) if (isSolid(world.getBlock(x, y + h, z))) return false;
  return true;
}

/** @param {number} x @param {number} y @param {number} z @returns {string} Node key. */
const keyOf = (x, y, z) => `${x},${y},${z}`;

/**
 * A* across the walkable surface.
 * @param {import('../world/world.js').World} world World to search.
 * @param {{x:number,y:number,z:number}} from Start cell.
 * @param {{x:number,y:number,z:number}} to Goal cell.
 * @param {Object} [options] Tuning.
 * @param {number} [options.maxNodes=1400] Expansion budget before giving up.
 * @param {number} [options.tolerance=1] Accept arriving within this many cells.
 * @returns {Array<{x:number,y:number,z:number}>} Path excluding the start, empty when unreachable.
 */
export function findPath(world, from, to, options = {}) {
  const maxNodes = options.maxNodes || 1400;
  const tolerance = options.tolerance === undefined ? 1 : options.tolerance;

  const sy = floorAt(world, from.x, from.z, from.y);
  const gy = floorAt(world, to.x, to.z, to.y);
  if (sy < 0 || gy < 0) return [];

  const start = { x: from.x, y: sy, z: from.z };
  const goal = { x: to.x, y: gy, z: to.z };
  const heuristic = (x, y, z) =>
    Math.abs(x - goal.x) + Math.abs(z - goal.z) + Math.abs(y - goal.y) * 1.4;

  const open = [{ ...start, g: 0, f: heuristic(start.x, start.y, start.z), key: keyOf(start.x, start.y, start.z) }];
  const cameFrom = new Map();
  const bestG = new Map([[open[0].key, 0]]);
  let expanded = 0;
  let closest = open[0];
  let closestH = open[0].f;

  while (open.length && expanded < maxNodes) {
    // Linear scan beats a heap at these node counts and allocates nothing.
    let bi = 0;
    for (let i = 1; i < open.length; i += 1) if (open[i].f < open[bi].f) bi = i;
    const current = open.splice(bi, 1)[0];
    expanded += 1;

    const h = Math.abs(current.x - goal.x) + Math.abs(current.z - goal.z);
    if (h < closestH) { closestH = h; closest = current; }
    if (h <= tolerance && Math.abs(current.y - goal.y) <= 2) return rebuild(cameFrom, current);

    for (const [dx, dz] of OFFSETS) {
      const nx = current.x + dx;
      const nz = current.z + dz;
      let ny = -1;
      for (let dy = STEP; dy >= -STEP - 1; dy -= 1) {
        if (standable(world, nx, current.y + dy, nz)) { ny = current.y + dy; break; }
      }
      if (ny < 0) continue;

      const nKey = keyOf(nx, ny, nz);
      // Wading is allowed but discouraged; climbing costs more than walking.
      const wet = isLiquid(world.getBlock(nx, ny, nz)) ? 1.6 : 0;
      const climb = Math.abs(ny - current.y) * 0.7;
      const g = current.g + 1 + wet + climb;
      if (bestG.has(nKey) && bestG.get(nKey) <= g) continue;

      bestG.set(nKey, g);
      cameFrom.set(nKey, current);
      open.push({ x: nx, y: ny, z: nz, g, f: g + heuristic(nx, ny, nz), key: nKey });
    }
  }

  // Budget spent without arriving: walk as far as we got rather than standing still.
  return closest === open[0] ? [] : rebuild(cameFrom, closest);
}

/**
 * Walk the parent chain back into a forward path.
 * @param {Map<string, Object>} cameFrom Parent links.
 * @param {Object} node Terminal node.
 * @returns {Array<{x:number,y:number,z:number}>} Path excluding the start.
 */
function rebuild(cameFrom, node) {
  const path = [];
  let cursor = node;
  while (cursor) {
    path.push({ x: cursor.x, y: cursor.y, z: cursor.z });
    cursor = cameFrom.get(keyOf(cursor.x, cursor.y, cursor.z));
  }
  path.reverse();
  path.shift();
  return path;
}
