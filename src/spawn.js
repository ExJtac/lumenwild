/**
 * @file Spawn selection for Lumenwild, and the seed from the page URL. Picks a
 * dry column near the origin and probes the world's real cells for a standing
 * position, because terrain height alone ignores emberwood trunks and canopy
 * crowns. Split out of `main.js` to keep that file inside the 300 line budget.
 * @module spawn
 */

import { isSolid, PLAYER_AABB, SEA_LEVEL, DEFAULT_SEED } from './core/constants.js';
import { surfaceHeight } from './world/generator.js';

/** Resolve `?seed=`, folding a word into an integer. @returns {number} Seed, or `DEFAULT_SEED`. */
export function readSeed() {
  let raw = null, h = 2166136261;
  try { raw = new URLSearchParams(window.location.search).get('seed'); } catch (err) { raw = null; }
  if (raw === null || raw.length === 0) return DEFAULT_SEED;
  const n = Number.parseInt(raw, 10);
  if (Number.isFinite(n) && String(n) === raw.trim()) return n;
  for (let i = 0; i < raw.length; i += 1) h = Math.imul(h ^ raw.charCodeAt(i), 16777619);
  return (h >>> 1) || DEFAULT_SEED;
}

/** Candidate columns tried, and the X and Z stride between them, in cells. @type {number} */
const SPAWN_TRIES = 24, SPAWN_STRIDE_X = 7, SPAWN_STRIDE_Z = 5;
/** Cells climbed above the ground before a column is abandoned, which covers
 * the tallest emberwood trunk plus its crown. @type {number} */
const SPAWN_HEADROOM = 10;
/** Gap left between the feet and the floor they spawn on, in cells. @type {number} */
const SPAWN_CLEARANCE = 0.2;

/**
 * Lowest cell in a column that a player can stand in: `PLAYER_AABB.height`
 * worth of consecutive non-solid cells resting on a solid floor. The generated
 * cells are probed directly, so a trunk or a crown is seen for what it is.
 * @param {import('./world/world.js').World} world Generated world to probe.
 * @param {number} x World X of the column.
 * @param {number} z World Z of the column.
 * @param {number} h Topmost solid terrain cell of the column.
 * @returns {number} Integer Y of the feet cell, or `-1` when the column is full.
 */
function standingY(world, x, z, h) {
  const need = Math.ceil(PLAYER_AABB.height);
  for (let y = h + 1; y <= h + SPAWN_HEADROOM; y += 1) {
    if (!isSolid(world.getBlock(x, y - 1, z))) continue;
    let clear = true;
    for (let k = 0; k < need && clear; k += 1) clear = !isSolid(world.getBlock(x, y + k, z));
    if (clear) return y;
  }
  return -1;
}

/**
 * Picks a spawn whose cells are genuinely clear, generating each candidate
 * column before probing it. A column standing straight on the terrain cap wins
 * outright; one only clear further up — the player would be perched on a canopy
 * crown — is kept as a fallback, so the feet never start inside geometry.
 * @param {import('./world/world.js').World} world World to generate into and probe.
 * @returns {{x: number, y: number, z: number}} Feet position.
 */
export function findSpawn(world) {
  let perched = null;
  for (let step = 0; step < SPAWN_TRIES; step += 1) {
    const x = step * SPAWN_STRIDE_X, z = step * SPAWN_STRIDE_Z;
    const h = surfaceHeight(world.seed, x, z);
    if (h <= SEA_LEVEL + 1) continue;
    world.ensureAround(x, z, 0);
    const y = standingY(world, x, z, h);
    if (y === h + 1) return { x: x + 0.5, y: y + SPAWN_CLEARANCE, z: z + 0.5 };
    if (y !== -1 && perched === null) perched = { x: x + 0.5, y: y + SPAWN_CLEARANCE, z: z + 0.5 };
  }
  return perched !== null ? perched : { x: 0.5, y: SEA_LEVEL + 8, z: 0.5 };
}
