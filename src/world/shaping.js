/**
 * @file Small pure shaping functions the terrain generator is built from.
 * Split out of `generator.js` to keep it under its line budget.
 * @module world/shaping
 */

/**
 * Derives an independent 32-bit sub-seed for one noise layer.
 * @param {number} seed World seed. @param {number} tag Layer tag.
 * @returns {number} Sub-seed.
 */
export function saltSeed(seed, tag) {
  return ((seed | 0) ^ tag) | 0;
}

/**
 * Hermite interpolation of `t` between two edges, clamped to 0..1.
 * @param {number} e0 Lower edge. @param {number} e1 Upper edge. @param {number} t Value.
 * @returns {number} 0..1.
 */
export function smoothstep(e0, e1, t) {
  const u = Math.min(1, Math.max(0, (t - e0) / (e1 - e0)));
  return u * u * (3 - 2 * u);
}

/**
 * Stretches a 0..1 noise value about its 0.5 midpoint, then clamps.
 * @param {number} n Value. @param {number} gain Contrast gain.
 * @returns {number} 0..1.
 */
export function expand(n, gain) {
  return Math.min(1, Math.max(0, 0.5 + (n - 0.5) * gain));
}

/**
 * Quantises a 0..1 field into flat tops with steep risers: the plateaus.
 * @param {number} t Value. @param {number} steps Number of terraces.
 * @returns {number} 0..1.
 */
export function terrace(t, steps) {
  const s = t * steps;
  const i = Math.floor(s);
  const f = s - i;
  return (i + f * f * (3 - 2 * f) * 0.55 + f * f * f * 0.45) / steps;
}
