/**
 * @file Colour and intensity keyframes for the Lumenwild day, plus the pure
 * helpers that blend them. Phase convention, shared with every consumer:
 * 0 midnight, 0.25 dawn, 0.5 noon, 0.75 dusk. Nothing here touches a scene, so
 * the headless suites and `render/lighting.js` can read the palette without a
 * renderer. Light intensities are in three's physical units, where Lambert
 * shading divides by pi, so a bright noon sun sits well above 1.
 * @module render/skyPalette
 */

import * as THREE from 'three';

/**
 * Wraps any phase value into 0..1.
 * @param {number} p Phase, any real number.
 * @returns {number} Equivalent phase in [0, 1).
 */
export const wrap01 = (p) => ((p % 1) + 1) % 1;

/**
 * Hermite smoothstep on an input clamped to 0..1.
 * @param {number} t Input; values outside 0..1 clamp.
 * @returns {number} Eased value, 0..1.
 */
export const smoothstep = (t) => {
  const c = t < 0 ? 0 : t > 1 ? 1 : t;
  return c * c * (3 - 2 * c);
};

/**
 * Sine of the sun's elevation: -1 at midnight, 0 at dawn and dusk, 1 at noon.
 * @param {number} phase Day phase; values outside 0..1 wrap naturally.
 * @returns {number} Elevation sine, -1..1.
 */
export const sunElevation = (phase) => Math.sin((phase - 0.25) * Math.PI * 2);

/**
 * Builds one frozen keyframe of the cycle.
 * @param {number} at Phase the keyframe sits at.
 * @param {number} zenith Sky colour straight up.
 * @param {number} horizon Sky colour at the horizon; the fog always matches it.
 * @param {number} hemiSky Hemisphere light sky colour.
 * @param {number} hemiGround Hemisphere light ground colour.
 * @param {number} hemiIntensity Hemisphere light intensity.
 * @param {number} sun Directional light colour: the sun by day, the moon by night.
 * @param {number} sunIntensity Directional light intensity.
 * @param {number} stars Star field opacity, 0..1.
 * @returns {Object} Frozen keyframe with `THREE.Color` fields.
 */
const key = (at, zenith, horizon, hemiSky, hemiGround, hemiIntensity, sun, sunIntensity, stars) => Object.freeze({
  at,
  zenith: new THREE.Color(zenith),
  horizon: new THREE.Color(horizon),
  hemiSky: new THREE.Color(hemiSky),
  hemiGround: new THREE.Color(hemiGround),
  hemiIntensity,
  sun: new THREE.Color(sun),
  sunIntensity,
  stars,
});

/**
 * The cycle, ordered by phase and wrapping from the last entry back to the
 * first. Two invariants are relied on by `verify.mjs`: `sunIntensity` peaks
 * only at 0.5 and bottoms out only at 0. Dawn and dusk run warm, night keeps a
 * blue cast in the ambient, and the stars are gone by the time the sun is up.
 * @type {ReadonlyArray<Object>}
 */
export const KEYS = Object.freeze([
  key(0.00, 0x070c1a, 0x161f36, 0x6d84b8, 0x1c2130, 1.70, 0xc4d3f0, 1.00, 1.00), // midnight, moonlit blue
  key(0.17, 0x0c1430, 0x26314f, 0x6d84b8, 0x1c2130, 1.70, 0xc2d0ec, 1.02, 0.85), // small hours
  key(0.25, 0x4c5f9a, 0xf4a26c, 0xe9b494, 0x3d2b24, 1.10, 0xffa262, 1.55, 0.00), // sunrise, apricot horizon
  key(0.32, 0x5b95d9, 0xcadcec, 0xbdd4ee, 0x53523f, 1.30, 0xffe3bf, 2.20, 0.00), // morning
  key(0.50, 0x3d84d8, 0xc0daef, 0xd0e4ff, 0x5f6c4b, 1.40, 0xfff7e6, 2.60, 0.00), // noon
  key(0.68, 0x4c8ed0, 0xcad8e5, 0xc6daf0, 0x5b5c47, 1.30, 0xffe7c3, 2.15, 0.00), // afternoon
  key(0.75, 0x484d8e, 0xf28c56, 0xe8a283, 0x352329, 1.10, 0xff8d4d, 1.45, 0.00), // sunset, ember horizon
  key(0.80, 0x1b2148, 0x6f4b63, 0x6d6a9c, 0x22212e, 1.40, 0xa494c2, 1.15, 0.30), // afterglow
  key(0.86, 0x0a1026, 0x1d2742, 0x6a80b4, 0x1b2030, 1.70, 0xc2d0ec, 1.02, 0.95), // nightfall
]);

/**
 * Allocates a reusable sample record for {@link sampleInto}.
 * @returns {Object} Mutable record with `THREE.Color` and number fields.
 */
export function makeSample() {
  return {
    zenith: new THREE.Color(),
    horizon: new THREE.Color(),
    hemiSky: new THREE.Color(),
    hemiGround: new THREE.Color(),
    sun: new THREE.Color(),
    hemiIntensity: 0,
    sunIntensity: 0,
    stars: 0,
  };
}

/**
 * Interpolates {@link KEYS} at a phase with smoothstep easing between
 * neighbours, mutating and returning `out` so nothing allocates per frame.
 * @param {number} phase Day phase; values outside 0..1 wrap.
 * @param {Object} out Record from {@link makeSample}.
 * @returns {Object} The same `out` record, filled.
 */
export function sampleInto(phase, out) {
  const p = wrap01(phase);
  const n = KEYS.length;
  let i = n - 1;
  for (let k = 0; k < n; k++) {
    if (p >= KEYS[k].at) i = k;
    else break;
  }
  const a = KEYS[i];
  const b = KEYS[(i + 1) % n];
  const end = b.at > a.at ? b.at : b.at + 1;
  const t = smoothstep((p - a.at) / (end - a.at));
  out.zenith.copy(a.zenith).lerp(b.zenith, t);
  out.horizon.copy(a.horizon).lerp(b.horizon, t);
  out.hemiSky.copy(a.hemiSky).lerp(b.hemiSky, t);
  out.hemiGround.copy(a.hemiGround).lerp(b.hemiGround, t);
  out.sun.copy(a.sun).lerp(b.sun, t);
  out.hemiIntensity = a.hemiIntensity + (b.hemiIntensity - a.hemiIntensity) * t;
  out.sunIntensity = a.sunIntensity + (b.sunIntensity - a.sunIntensity) * t;
  out.stars = a.stars + (b.stars - a.stars) * t;
  return out;
}
