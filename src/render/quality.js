/**
 * @file Render quality tiers for Lumenwild. A tier is chosen once, from the
 * device (pixel ratio, cores, screen size, touch) or a `?quality=` query, and
 * maps to a shadow preset. `detectProfile` is the only function that looks at
 * the browser, it does so inside try/catch, and nothing runs at import time,
 * so the headless suites can import this under Node.
 * @module render/quality
 */

/** Tier names, cheapest first. @type {ReadonlyArray<string>} */
export const QUALITY_TIERS = Object.freeze(['low', 'medium', 'high']);

/**
 * Shadow settings per tier. `mapSize` is the square shadow map edge; `bias`
 * is in shadow depth units and `normalBias` in cells, both scaled to roughly
 * one shadow texel of a 70-cell square so no tier shows acne. "low" has no
 * shadows at all, its map size is only a fallback for texel maths.
 * @type {Readonly<Object<string, {shadows: boolean, mapSize: number, bias: number, normalBias: number}>>}
 */
export const QUALITY_PRESETS = Object.freeze({
  low: Object.freeze({ shadows: false, mapSize: 512, bias: -0.0003, normalBias: 0.16 }),
  medium: Object.freeze({ shadows: true, mapSize: 1024, bias: -0.0003, normalBias: 0.09 }),
  high: Object.freeze({ shadows: true, mapSize: 2048, bias: -0.0002, normalBias: 0.05 }),
});

/* Screens no wider than this on their short side, at a high pixel ratio, count as handheld. */
const HANDHELD_SHORT_SIDE = 900;
const HANDHELD_MIN_DPR = 1.5;
/* Cores needed for shadows on a handheld, and for the high tier on anything else. */
const STRONG_CORES = 8;
const MEDIUM_CORES = 4;
/* Physical pixels (with the renderer's pixel-ratio cap of 2) past which fill rate outranks shadows. */
const HUGE_PIXELS = 9e6;
const DPR_CAP = 2;

/**
 * Reads a forced tier out of a query string.
 * @param {string|null|undefined} search Query string such as `?quality=low`.
 * @returns {string|null} A tier name, or null when absent or unknown.
 */
export function readQualityQuery(search) {
  if (typeof search !== 'string' || search.length === 0) return null;
  let raw = null;
  try {
    raw = new URLSearchParams(search).get('quality');
  } catch (err) {
    raw = null;
  }
  if (raw === null) return null;
  const tier = raw.trim().toLowerCase();
  return QUALITY_TIERS.indexOf(tier) === -1 ? null : tier;
}

/**
 * Gathers the device facts a tier decision needs, degrading to a mid-range
 * desktop profile wherever the browser does not answer, including under Node.
 * @returns {{dpr: number, cores: number, width: number, height: number, touch: boolean, search: string}} Profile.
 */
export function detectProfile() {
  const profile = { dpr: 1, cores: 4, width: 1280, height: 720, touch: false, search: '' };
  try {
    const w = typeof window === 'undefined' ? null : window;
    // Node also exposes navigator; only use facts owned by a browser window.
    const nav = w?.navigator;
    const scr = w?.screen;
    if (w && Number.isFinite(w.devicePixelRatio) && w.devicePixelRatio > 0) profile.dpr = w.devicePixelRatio;
    if (nav && Number.isInteger(nav.hardwareConcurrency) && nav.hardwareConcurrency > 0) profile.cores = nav.hardwareConcurrency;
    if (scr && scr.width > 0 && scr.height > 0) { profile.width = scr.width; profile.height = scr.height; }
    if (nav && Number.isInteger(nav.maxTouchPoints)) profile.touch = nav.maxTouchPoints > 1;
    if (w && w.location && typeof w.location.search === 'string') profile.search = w.location.search;
  } catch (err) {
    // A sandboxed frame or a headless import: the defaults above stand.
  }
  return profile;
}

/**
 * Picks a tier from a profile. A `quality` query wins outright; otherwise
 * handhelds get shadows only with a strong CPU, and everything else steps up
 * with cores unless the screen is so large that fill rate is the real cost.
 * @param {Object} [profile] Facts from {@link detectProfile}; missing fields take that function's defaults.
 * @returns {string} One of {@link QUALITY_TIERS}.
 */
export function chooseQuality(profile = {}) {
  const forced = readQualityQuery(profile.search);
  if (forced) return forced;
  const dpr = Number.isFinite(profile.dpr) && profile.dpr > 0 ? profile.dpr : 1;
  const cores = Number.isInteger(profile.cores) && profile.cores > 0 ? profile.cores : 4;
  const width = profile.width > 0 ? profile.width : 1280;
  const height = profile.height > 0 ? profile.height : 720;
  const shortSide = Math.min(width, height);
  const handheld = profile.touch === true || (shortSide <= HANDHELD_SHORT_SIDE && dpr >= HANDHELD_MIN_DPR);
  if (handheld) return cores >= STRONG_CORES ? 'medium' : 'low';
  if (cores < MEDIUM_CORES) return 'low';
  const capped = Math.min(dpr, DPR_CAP);
  const physical = width * height * capped * capped;
  if (cores >= STRONG_CORES && physical <= HUGE_PIXELS) return 'high';
  return 'medium';
}
