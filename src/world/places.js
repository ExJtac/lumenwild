/**
 * @file Named places: what a map needs to say where things are. Built
 * structures take their blueprint's name at its footprint's centre; the
 * natural country gets names from what is there — groves by the compass,
 * the shore, the cairns — all deterministic from the world, so every viewer
 * and every report agrees on them.
 * @module world/places
 */

import { BLUEPRINTS } from '../agents/blueprints.js';
import { MAT, CHUNK_Y, SEA_LEVEL, isLiquid } from '../core/constants.js';
import { surfaceHeight } from './generator.js';

/** Compass names by octant, clockwise from north (-z). @type {ReadonlyArray<string>} */
const COMPASS = Object.freeze(['North', 'Northeast', 'East', 'Southeast', 'South', 'Southwest', 'West', 'Northwest']);
/** Cells scanned each way from the hearth for natural places. @type {number} */
const REACH = 64;
/** Fewest trunk tops that make a grove. @type {number} */
const GROVE_MIN = 6;

/**
 * The topmost non-void cell of a column.
 * @param {import('./world.js').World} world The world.
 * @param {number} x World X. @param {number} z World Z. @param {number} [from] Y to start from.
 * @returns {{y: number, id: number}} The cell, id 0 for nothing.
 */
export function topOf(world, x, z, from = CHUNK_Y - 1) {
  for (let y = from; y >= 0; y -= 1) {
    const id = world.getBlock(x, y, z);
    if (id !== MAT.VOID) return { y, id };
  }
  return { y: -1, id: MAT.VOID };
}

/**
 * The topmost solid, dry cell of a column — the one a body stands on and a
 * prop rests on — with an answer even when the chunk has not streamed in
 * yet. A column that is void here (unloaded) falls back to the terrain
 * function, which needs no chunk; a column that is water, or below the sea,
 * falls back to the caller's own reference height. It never returns a
 * negative, so nothing is ever placed under the map.
 * @param {import('./world.js').World} world The world.
 * @param {number} x World X. @param {number} z World Z.
 * @param {number} from Y to scan down from.
 * @param {number} fallback Height to use when the column cannot be trusted.
 * @returns {number} The cell to stand on.
 */
export function solidTop(world, x, z, from, fallback) {
  const cx = Math.floor(x), cz = Math.floor(z);
  const start = Math.min(CHUNK_Y - 1, Math.floor(from));
  // A crown is not ground and a trunk is not a floor: look through the wood.
  for (let y = start; y >= SEA_LEVEL; y -= 1) {
    const id = world.getBlock(cx, y, cz);
    if (id === MAT.VOID || id === MAT.CANOPY || id === MAT.EMBERWOOD) continue;
    if (isLiquid(id)) break;
    return y;
  }
  const guess = world && typeof world.seed === 'number' ? surfaceHeight(world.seed, cx, cz) : -1;
  if (guess >= SEA_LEVEL) return guess;
  return Math.max(SEA_LEVEL, Math.floor(fallback));
}

/**
 * Octant of a direction from the hearth.
 * @param {number} dx East offset. @param {number} dz South offset.
 * @returns {number} 0..7 clockwise from north.
 */
export const octantOf = (dx, dz) => ((Math.round(Math.atan2(dx, -dz) / (Math.PI / 4)) % 8) + 8) % 8;

/**
 * Built structures, named and placed at their footprint's centre.
 * @param {import('../agents/settlement.js').Settlement} settlement The settlement.
 * @returns {Array<{id: string, name: string, kind: string, x: number, z: number, y: number}>} Places.
 */
export function builtPlaces(settlement) {
  const out = [{ id: 'hearth', name: 'the hearth', kind: 'hearth', x: settlement.hearth.x, z: settlement.hearth.z, y: settlement.hearth.y }];
  for (const bp of BLUEPRINTS) {
    if (bp.id === 'hearth' || !settlement.built.has(bp.id)) continue;
    const cells = bp.plan(settlement.hearth);
    if (!cells.length) continue;
    const xs = cells.map((c) => c.x), zs = cells.map((c) => c.z);
    out.push({ id: bp.id, name: `the ${bp.label}`, kind: bp.label, x: Math.round((Math.min(...xs) + Math.max(...xs)) / 2), z: Math.round((Math.min(...zs) + Math.max(...zs)) / 2), y: settlement.hearth.y });
  }
  return out;
}

/**
 * The natural country around the hearth: groves, the shore, the founding clearing.
 * @param {import('./world.js').World} world The world.
 * @param {{x: number, y: number, z: number}} hearth The hearth cell.
 * @param {number} [clearingRadius] Radius of the founding clearing.
 * @returns {Array<{id: string, name: string, kind: string, x: number, z: number, count?: number}>} Places.
 */
export function naturalPlaces(world, hearth, clearingRadius = 26) {
  const groves = Array.from({ length: 8 }, () => ({ n: 0, sx: 0, sz: 0 }));
  let water = null;
  for (let dx = -REACH; dx <= REACH; dx += 2) {
    for (let dz = -REACH; dz <= REACH; dz += 2) {
      const x = hearth.x + dx, z = hearth.z + dz;
      const top = topOf(world, x, z, hearth.y + 24);
      if (top.id === MAT.CANOPY || (top.id === MAT.EMBERWOOD && dx * dx + dz * dz > clearingRadius * clearingRadius)) {
        const g = groves[octantOf(dx, dz)]; g.n += 1; g.sx += x; g.sz += z;
      } else if (top.id === MAT.TIDEWATER) {
        const d = dx * dx + dz * dz;
        if (!water || d < water.d) water = { x, z, d };
      }
    }
  }
  const out = [{ id: 'clearing', name: 'the founding clearing', kind: 'clearing', x: hearth.x, z: hearth.z }];
  groves.forEach((g, i) => { if (g.n >= GROVE_MIN) out.push({ id: `grove-${i}`, name: `the ${COMPASS[i]} Grove`, kind: 'grove', x: Math.round(g.sx / g.n), z: Math.round(g.sz / g.n), count: g.n }); });
  if (water) out.push({ id: 'shore', name: `the ${COMPASS[octantOf(water.x - hearth.x, water.z - hearth.z)]} Shore`, kind: 'shore', x: water.x, z: water.z });
  return out;
}

/**
 * The cairns, opened or not.
 * @param {Object|null} treasure The treasure system, with `caches`.
 * @returns {Array<{id: string, name: string, kind: string, x: number, z: number, opened: boolean}>} Places.
 */
export function cairnPlaces(treasure) {
  if (!treasure || !Array.isArray(treasure.caches)) return [];
  return treasure.caches.map((c, i) => ({ id: `cairn-${i}`, name: c.opened ? 'an opened cairn' : 'an old cairn', kind: 'cairn', x: c.x, z: c.z, opened: Boolean(c.opened) }));
}

/**
 * Everything named, built first.
 * @param {Object} deps { world, settlement, treasure?, clearingRadius? }.
 * @returns {Array<Object>} Places.
 */
export function allPlaces({ world, settlement, treasure = null, clearingRadius }) {
  return [...builtPlaces(settlement), ...naturalPlaces(world, settlement.hearth, clearingRadius), ...cairnPlaces(treasure)];
}
