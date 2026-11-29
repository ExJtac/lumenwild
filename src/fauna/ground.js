/**
 * @file Finding the open-air surface of a column, anywhere in the valley.
 *
 * `floorAt` searches a narrow window around a hint height, which is right for
 * a walker taking a step but wrong for placing an animal far from the hearth,
 * or for recovering one whose remembered floor no longer matches the ground.
 * This scans from the sky down instead, ignoring treetops.
 *
 * @module fauna/ground
 */

import { standable } from '../agents/pathfind.js';
import { CHUNK_Y, MAT, isLiquid } from '../core/constants.js';

/**
 * The highest standable cell of a column that is not on a canopy.
 * @param {import('../world/world.js').World} world Terrain to probe.
 * @param {number} x Cell X.
 * @param {number} z Cell Z.
 * @returns {number} Floor Y, or -1 when the column is water or unloaded.
 */
export function groundAt(world, x, z) {
  for (let y = CHUNK_Y - 3; y > 1; y -= 1) {
    if (!standable(world, x, y, z)) continue;
    if (world.getBlock(x, y - 1, z) === MAT.CANOPY) continue;
    if (isLiquid(world.getBlock(x, y, z))) return -1;
    return y;
  }
  return -1;
}

/**
 * True when every cell in a square around a column is within one step of it.
 * Used to pick calm ground for placement.
 * @param {import('../world/world.js').World} world Terrain to probe.
 * @param {number} x Cell X.
 * @param {number} z Cell Z.
 * @param {number} y Floor Y at the centre.
 * @param {number} [radius=1] Half-width of the square.
 * @returns {boolean} Whether the patch is flat enough.
 */
export function flatAround(world, x, z, y, radius = 1) {
  for (let dx = -radius; dx <= radius; dx += 1) {
    for (let dz = -radius; dz <= radius; dz += 1) {
      const fy = groundAt(world, x + dx, z + dz);
      if (fy < 0 || Math.abs(fy - y) > 1) return false;
    }
  }
  return true;
}
