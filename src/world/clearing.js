/**
 * @file Ground zero: the founding ground is a flat clearing at the origin,
 * blended into the terrain beyond and ringed by forest so there is timber to
 * cut. Every function is pure in `(x, z)` so generation stays deterministic.
 * @module world/clearing
 */

import { SEA_LEVEL } from '../core/constants.js';
import { smoothstep } from './shaping.js';

/** Radius of the flat founding ground, in cells. @type {number} */
export const CLEARING_RADIUS = 26;
/** Width of the band over which the clearing eases into the land. @type {number} */
export const CLEARING_BLEND = 14;
/** Height of the founding ground. @type {number} */
export const CLEARING_HEIGHT = SEA_LEVEL + 18;
/** The forest ring just beyond the clearing. */
export const FOREST_RING_INNER = 30;
export const FOREST_RING_OUTER = 48;

/**
 * Pull a raw elevation toward the clearing height near the origin.
 * @param {number} h Raw elevation. @param {number} x World X. @param {number} z World Z.
 * @returns {number} Blended elevation.
 */
export function blendClearing(h, x, z) {
  const d = Math.sqrt(x * x + z * z);
  if (d >= CLEARING_RADIUS + CLEARING_BLEND) return h;
  const k = smoothstep(CLEARING_RADIUS + CLEARING_BLEND, CLEARING_RADIUS, d);
  return h * (1 - k) + CLEARING_HEIGHT * k;
}

/**
 * Whether a column may carry a tree here: never on the founding ground, always
 * eligible in the ring, otherwise as the grove noise decides.
 * @param {number} x World X. @param {number} z World Z.
 * @returns {'never'|'ring'|'grove'} Tree policy for the column.
 */
export function treePolicy(x, z) {
  const d = Math.sqrt(x * x + z * z);
  if (d < CLEARING_RADIUS) return 'never';
  if (d >= FOREST_RING_INNER && d <= FOREST_RING_OUTER) return 'ring';
  return 'grove';
}
