/**
 * @file Seeded deterministic noise for Lumenwild.
 * Pure 32-bit integer hashing only — no `Math.random`, no `Date`, no global
 * state. The same arguments always produce the same output, on every machine
 * and every run, which is what lets the world generator rebuild a chunk from
 * nothing but its seed and coordinates.
 *
 * Interpolation uses Perlin's quintic fade `6t^5 - 15t^4 + 10t^3`, whose first
 * and second derivatives vanish at both ends. That kills the directional
 * creasing a plain linear or cubic blend leaves along integer lattice lines, so
 * terrain shows no visible grid artifacts.
 *
 * All routines are allocation-free: they work on plain numbers in locals, so
 * they are safe to call inside a mesh or chunk loop.
 * @module core/rng
 */

/** Reciprocal of 2^32, converting a uint32 to a float in [0,1). @type {number} */
const UINT32_SCALE = 2.3283064365386963e-10;

/** Largest float below 1, used to keep results strictly inside [0,1). @type {number} */
const ONE_MINUS_EPSILON = 0.9999999999999999;

/** Odd mixing prime for the seed lane. @type {number} */
const PRIME_SEED = 0x85ebca6b;
/** Odd mixing prime for the X lane. @type {number} */
const PRIME_X = 0x27d4eb2f;
/** Odd mixing prime for the Y lane. @type {number} */
const PRIME_Y = 0x9e3779b1;
/** Odd mixing prime for the Z lane. @type {number} */
const PRIME_Z = 0x165667b1;

/** Mulberry32 stream increment. @type {number} */
const MULBERRY_INC = 0x6d2b79f5;

/** Default octave count for {@link fbm2}. @type {number} */
const DEFAULT_OCTAVES = 4;
/** Default frequency multiplier per octave. @type {number} */
const DEFAULT_LACUNARITY = 2;
/** Default amplitude multiplier per octave. @type {number} */
const DEFAULT_GAIN = 0.5;

/**
 * Wang-style avalanche mix (the "lowbias32" finalizer). Every input bit affects
 * every output bit, so neighbouring integers scatter instead of correlating.
 * @param {number} n Any 32-bit integer.
 * @returns {number} A well-mixed unsigned 32-bit integer.
 */
function mix32(n) {
  let h = n | 0;
  h ^= h >>> 16;
  h = Math.imul(h, 0x7feb352d);
  h ^= h >>> 15;
  h = Math.imul(h, 0x846ca68b);
  h ^= h >>> 16;
  return h >>> 0;
}

/**
 * Truncate a coordinate to a lattice-safe 32-bit integer.
 * @param {number} v Any finite number.
 * @returns {number} `Math.floor(v)` wrapped into int32, or 0 when not finite.
 */
function toLattice(v) {
  return Number.isFinite(v) ? Math.floor(v) | 0 : 0;
}

/**
 * Integer hash of a seeded 2D lattice point.
 * @param {number} seed World seed.
 * @param {number} xi Integer lattice X.
 * @param {number} zi Integer lattice Z.
 * @returns {number} Unsigned 32-bit hash.
 */
function hashInt2(seed, xi, zi) {
  let h = Math.imul(seed | 0, PRIME_SEED);
  h = Math.imul(h ^ xi, PRIME_X);
  h ^= h >>> 13;
  h = Math.imul(h ^ zi, PRIME_Z);
  return mix32(h);
}

/**
 * Integer hash of a seeded 3D lattice point.
 * @param {number} seed World seed.
 * @param {number} xi Integer lattice X.
 * @param {number} yi Integer lattice Y.
 * @param {number} zi Integer lattice Z.
 * @returns {number} Unsigned 32-bit hash.
 */
function hashInt3(seed, xi, yi, zi) {
  let h = Math.imul(seed | 0, PRIME_SEED);
  h = Math.imul(h ^ xi, PRIME_X);
  h ^= h >>> 13;
  h = Math.imul(h ^ yi, PRIME_Y);
  h ^= h >>> 11;
  h = Math.imul(h ^ zi, PRIME_Z);
  return mix32(h);
}

/**
 * Quintic fade curve. Flat at `t = 0` and `t = 1` to first and second order,
 * which is what removes lattice-aligned creases from the interpolated field.
 * @param {number} t Fractional position in 0..1.
 * @returns {number} Eased position in 0..1.
 */
function fade(t) {
  return t * t * t * (t * (t * 6 - 15) + 10);
}

/**
 * Linear blend.
 * @param {number} a Value at `t = 0`.
 * @param {number} b Value at `t = 1`.
 * @param {number} t Blend factor in 0..1.
 * @returns {number} Interpolated value.
 */
function lerp(a, b, t) {
  return a + (b - a) * t;
}

/**
 * Clamp a value into [0,1), keeping it strictly below 1.
 * @param {number} v Value to clamp.
 * @returns {number} Value in [0,1).
 */
function clamp01(v) {
  if (!(v > 0)) return 0;
  return v < ONE_MINUS_EPSILON ? v : ONE_MINUS_EPSILON;
}

/**
 * Build a deterministic pseudo-random stream (mulberry32).
 *
 * Each call to the returned function advances the stream, so the sequence is
 * reproducible for a given seed but never repeats a value pattern within a
 * practical run. Useful for one-off decisions; for anything addressed by world
 * coordinates prefer {@link hash2} or {@link hash3}, which are positional and
 * therefore order-independent.
 * @param {number} seed Any finite number; fractional seeds are truncated.
 * @returns {function(): number} Generator yielding floats in [0,1).
 */
export function makeRng(seed) {
  let state = (mix32(toLattice(seed)) + MULBERRY_INC) | 0;
  return function next() {
    state = (state + MULBERRY_INC) | 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) * UINT32_SCALE;
  };
}

/**
 * Deterministic white noise over a 2D integer lattice. Coordinates are floored,
 * so every cell in a column shares one value.
 * @param {number} seed World seed.
 * @param {number} x World X.
 * @param {number} z World Z.
 * @returns {number} Float in [0,1), stable for the same arguments.
 */
export function hash2(seed, x, z) {
  return hashInt2(seed, toLattice(x), toLattice(z)) * UINT32_SCALE;
}

/**
 * Deterministic white noise over a 3D integer lattice.
 * @param {number} seed World seed.
 * @param {number} x World X.
 * @param {number} y World Y.
 * @param {number} z World Z.
 * @returns {number} Float in [0,1), stable for the same arguments.
 */
export function hash3(seed, x, y, z) {
  return hashInt3(seed, toLattice(x), toLattice(y), toLattice(z)) * UINT32_SCALE;
}

/**
 * Smooth 2D value noise: bilinear blend of four hashed lattice corners through
 * the quintic fade. Continuous in value and slope across cell boundaries.
 * @param {number} seed World seed.
 * @param {number} x Sample X, may be fractional.
 * @param {number} z Sample Z, may be fractional.
 * @returns {number} Float in [0,1).
 */
export function valueNoise2(seed, x, z) {
  const sx = Number.isFinite(x) ? x : 0;
  const sz = Number.isFinite(z) ? z : 0;
  const xi = Math.floor(sx) | 0;
  const zi = Math.floor(sz) | 0;
  const u = fade(sx - Math.floor(sx));
  const v = fade(sz - Math.floor(sz));
  const x1 = (xi + 1) | 0;
  const z1 = (zi + 1) | 0;

  const n00 = hashInt2(seed, xi, zi) * UINT32_SCALE;
  const n10 = hashInt2(seed, x1, zi) * UINT32_SCALE;
  const n01 = hashInt2(seed, xi, z1) * UINT32_SCALE;
  const n11 = hashInt2(seed, x1, z1) * UINT32_SCALE;

  return clamp01(lerp(lerp(n00, n10, u), lerp(n01, n11, u), v));
}

/**
 * Smooth 3D value noise: trilinear blend of eight hashed lattice corners
 * through the quintic fade. Used for volumetric features such as Lumen veins.
 * @param {number} seed World seed.
 * @param {number} x Sample X, may be fractional.
 * @param {number} y Sample Y, may be fractional.
 * @param {number} z Sample Z, may be fractional.
 * @returns {number} Float in [0,1).
 */
export function valueNoise3(seed, x, y, z) {
  const sx = Number.isFinite(x) ? x : 0;
  const sy = Number.isFinite(y) ? y : 0;
  const sz = Number.isFinite(z) ? z : 0;
  const xi = Math.floor(sx) | 0;
  const yi = Math.floor(sy) | 0;
  const zi = Math.floor(sz) | 0;
  const u = fade(sx - Math.floor(sx));
  const v = fade(sy - Math.floor(sy));
  const w = fade(sz - Math.floor(sz));
  const x1 = (xi + 1) | 0;
  const y1 = (yi + 1) | 0;
  const z1 = (zi + 1) | 0;

  const n000 = hashInt3(seed, xi, yi, zi) * UINT32_SCALE;
  const n100 = hashInt3(seed, x1, yi, zi) * UINT32_SCALE;
  const n010 = hashInt3(seed, xi, y1, zi) * UINT32_SCALE;
  const n110 = hashInt3(seed, x1, y1, zi) * UINT32_SCALE;
  const n001 = hashInt3(seed, xi, yi, z1) * UINT32_SCALE;
  const n101 = hashInt3(seed, x1, yi, z1) * UINT32_SCALE;
  const n011 = hashInt3(seed, xi, y1, z1) * UINT32_SCALE;
  const n111 = hashInt3(seed, x1, y1, z1) * UINT32_SCALE;

  const front = lerp(lerp(n000, n100, u), lerp(n010, n110, u), v);
  const back = lerp(lerp(n001, n101, u), lerp(n011, n111, u), v);
  return clamp01(lerp(front, back, w));
}

/**
 * Fractional Brownian motion over {@link valueNoise2}: stacked octaves of value
 * noise, each at `lacunarity` times the frequency and `gain` times the
 * amplitude of the last. The sum is divided by the total amplitude, so the
 * result stays normalised in [0,1) whatever the octave count.
 *
 * Each octave is offset by a decorrelated seed so the layers do not share
 * lattice alignment and pile up into a visible cross-hatch.
 * @param {number} seed World seed.
 * @param {number} x Sample X.
 * @param {number} z Sample Z.
 * @param {number} [octaves=4] Number of layers; clamped to 1..12.
 * @param {number} [lacunarity=2] Frequency multiplier per octave.
 * @param {number} [gain=0.5] Amplitude multiplier per octave.
 * @returns {number} Float in [0,1).
 */
export function fbm2(seed, x, z, octaves = DEFAULT_OCTAVES, lacunarity = DEFAULT_LACUNARITY, gain = DEFAULT_GAIN) {
  let layers = Number.isFinite(octaves) ? Math.floor(octaves) : DEFAULT_OCTAVES;
  if (layers < 1) layers = 1;
  if (layers > 12) layers = 12;
  const lac = Number.isFinite(lacunarity) && lacunarity > 0 ? lacunarity : DEFAULT_LACUNARITY;
  const amp = Number.isFinite(gain) && gain > 0 ? gain : DEFAULT_GAIN;

  let frequency = 1;
  let amplitude = 1;
  let total = 0;
  let norm = 0;

  for (let i = 0; i < layers; i += 1) {
    const octaveSeed = mix32((seed | 0) + Math.imul(i + 1, PRIME_Y)) | 0;
    total += valueNoise2(octaveSeed, x * frequency, z * frequency) * amplitude;
    norm += amplitude;
    frequency *= lac;
    amplitude *= amp;
  }

  return norm > 0 ? clamp01(total / norm) : 0;
}
