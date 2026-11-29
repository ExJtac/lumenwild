/**
 * @file Painterly brush helpers for the texture atlas. Everything here works on
 * a plain RGBA float tile and is pure given its arguments, so the same calls
 * lay down the same pixels in the browser and under Node. The noise is periodic
 * over the tile and every brush writes through wrapped coordinates, so a tile
 * repeats seamlessly across neighbouring cells. Nothing here touches the DOM.
 * @module render/paint
 */

import { hash2, makeRng, valueNoise2 } from '../core/rng.js';

/** Softness, in pixels, of every brush edge. @type {number} */
const EDGE = 1.5;
/** Contrast stretch applied inside {@link wash}; raw fbm clusters near 0.5. @type {number} */
const STRETCH = 1.8;
/** Red/blue shift per unit of `warm` in {@link tone}. @type {number} */
const WARM = 0.08;
/** Bristle streak depth along a stroke, 0 for a flat brush. @type {number} */
const BRISTLE = 0.3;
/** Scratch coverage buffer shared by {@link path}, resized to the last tile used. */
const COVER = { size: 0, buf: null, touched: [] };

/** Clamp a number to 0..1. @param {number} v Value. @returns {number} Clamped value. */
export const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);

/** Quintic fade for noise interpolation. @param {number} t 0..1. @returns {number} Eased 0..1. */
const fade = (t) => t * t * t * (t * (t * 6 - 15) + 10);

/**
 * Wrap a coordinate into 0..size-1, negatives and fractions included.
 * @param {number} n Any coordinate. @param {number} size Period. @returns {number} Integer in 0..size-1.
 */
export function wrapIndex(n, size) { return ((Math.floor(n) % size) + size) % size; }

/**
 * Periodic value noise that repeats every `px` lattice cells in x and `py` in y.
 * @param {number} seed Noise seed. @param {number} x Sample x, lattice units. @param {number} y Sample y.
 * @param {number} px Period in x, whole cells. @param {number} py Period in y. @returns {number} 0..1.
 */
export function pnoise(seed, x, y, px, py) {
  const xf = Math.floor(x), yf = Math.floor(y), u = fade(x - xf), v = fade(y - yf);
  const x0 = wrapIndex(xf, px), x1 = wrapIndex(xf + 1, px), y0 = wrapIndex(yf, py), y1 = wrapIndex(yf + 1, py);
  const a = hash2(seed, x0, y0), b = hash2(seed, x1, y0), c = hash2(seed, x0, y1), d = hash2(seed, x1, y1);
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}

/**
 * Periodic fractal noise: `octaves` layers of {@link pnoise}, each twice the frequency, normalised to 0..1.
 * @param {number} seed Seed. @param {number} x Sample x. @param {number} y Sample y. @param {number} px Period x.
 * @param {number} py Period y. @param {number} [octaves=3] Layers. @param {number} [gain=0.5] Amplitude falloff.
 * @returns {number} 0..1.
 */
export function pfbm(seed, x, y, px, py, octaves = 3, gain = 0.5) {
  let sum = 0, norm = 0, amp = 1, f = 1;
  for (let i = 0; i < octaves; i++) {
    sum += pnoise(seed + i * 7919, x * f, y * f, px * f, py * f) * amp;
    norm += amp; amp *= gain; f *= 2;
  }
  return sum / norm;
}

/** Unpack a 0xRRGGBB tint into [r, g, b] in 0..1. @param {number} tint Packed colour. @returns {number[]} RGB. */
export function unpackTint(tint) { return [((tint >> 16) & 255) / 255, ((tint >> 8) & 255) / 255, (tint & 255) / 255]; }

/**
 * Scale a colour by `k` and push it warm (positive) or cool (negative), clamped.
 * @param {number[]} rgb Colour. @param {number} k Lightness factor. @param {number} [warm=0] Hue push. @returns {number[]} New colour.
 */
export function tone(rgb, k, warm = 0) {
  return [clamp01(rgb[0] * k + warm * WARM), clamp01(rgb[1] * k + warm * WARM * 0.25), clamp01(rgb[2] * k - warm * WARM)];
}

/** Linear blend of two colours. @param {number[]} a From. @param {number[]} b To. @param {number} t 0..1. @returns {number[]} Colour. */
export function mixRgb(a, b, t) { return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t]; }

/**
 * A painter's palette from one material tint: cool shadows, warm lights and a hue-shifted
 * accent, each jittered a few percent by `seed` so the result is deterministic per seed.
 * @param {number} tint Packed 0xRRGGBB base colour. @param {number} seed Palette seed.
 * @returns {{base: number[], deep: number[], dark: number[], light: number[], pale: number[], accent: number[]}} Palette.
 */
export function palette(tint, seed) {
  const rng = makeRng(seed), base = unpackTint(tint), j = () => 0.92 + rng() * 0.16, accentWarm = rng() < 0.5 ? 1.4 : -1.4;
  return Object.freeze({
    base, deep: tone(base, 0.42 * j(), -0.6), dark: tone(base, 0.7 * j(), -0.35),
    light: tone(base, 1.22 * j(), 0.3), pale: tone(base, 1.5 * j(), 0.55), accent: tone(base, 1.05 * j(), accentWarm),
  });
}

/** One square RGBA float tile, 0..1 per channel, addressed with wrapping coordinates. */
export class Tile {
  /** @param {number} size Edge length in pixels. */
  constructor(size) { this.size = size; this.data = new Float32Array(size * size * 4); }

  /**
   * Composite `rgb` over one pixel with opacity `a` (the usual "over" operator); coordinates wrap.
   * @param {number} x Pixel x. @param {number} y Pixel y. @param {number[]} rgb Colour. @param {number} a Opacity. @returns {void}
   */
  blend(x, y, rgb, a) {
    if (!(a > 0)) return;
    if (a > 1) a = 1;
    const d = this.data, i = (wrapIndex(x, this.size) + wrapIndex(y, this.size) * this.size) * 4;
    const under = d[i + 3] * (1 - a), out = a + under, wa = a / out, wu = under / out;
    d[i] = d[i] * wu + rgb[0] * wa; d[i + 1] = d[i + 1] * wu + rgb[1] * wa; d[i + 2] = d[i + 2] * wu + rgb[2] * wa; d[i + 3] = out;
  }

  /** Read one pixel as [r, g, b, a]; coordinates wrap. @param {number} x Pixel x. @param {number} y Pixel y. @returns {number[]} RGBA. */
  at(x, y) {
    const d = this.data, i = (wrapIndex(x, this.size) + wrapIndex(y, this.size) * this.size) * 4;
    return [d[i], d[i + 1], d[i + 2], d[i + 3]];
  }
}

/**
 * Flood the tile with fractal noise blended from `dark` to `light`, at `alpha` opacity.
 * @param {Tile} tile Target. @param {number} seed Seed. @param {number} fx Noise repeats across the tile.
 * @param {number} fy Noise repeats down the tile. @param {number[]} dark Low colour. @param {number[]} light High colour.
 * @param {number} [octaves=3] Layers. @param {number} [alpha=1] Opacity. @returns {void}
 */
export function wash(tile, seed, fx, fy, dark, light, octaves = 3, alpha = 1) {
  const s = tile.size, c = [0, 0, 0];
  for (let y = 0; y < s; y++) {
    for (let x = 0; x < s; x++) {
      const n = clamp01((pfbm(seed, (x + 0.5) * fx / s, (y + 0.5) * fy / s, fx, fy, octaves) - 0.5) * STRETCH + 0.5);
      c[0] = dark[0] + (light[0] - dark[0]) * n; c[1] = dark[1] + (light[1] - dark[1]) * n; c[2] = dark[2] + (light[2] - dark[2]) * n;
      tile.blend(x, y, c, alpha);
    }
  }
}

/**
 * A round brush dab with a soft rim. `soft` is the fraction of the radius that fades out.
 * @param {Tile} tile Target. @param {number} x Centre x. @param {number} y Centre y. @param {number} r Radius.
 * @param {number[]} rgb Colour. @param {number} alpha Opacity. @param {number} [soft=0.6] Rim fraction. @returns {void}
 */
export function dab(tile, x, y, r, rgb, alpha, soft = 0.6) {
  const inner = r * (1 - soft), outer = r + 0.5, x0 = Math.floor(x - outer), x1 = Math.ceil(x + outer);
  for (let py = Math.floor(y - outer); py <= Math.ceil(y + outer); py++) {
    for (let px = x0; px <= x1; px++) {
      const d = Math.hypot(px + 0.5 - x, py + 0.5 - y);
      if (d < outer) tile.blend(px, py, rgb, alpha * (d <= inner ? 1 : (outer - d) / (outer - inner)));
    }
  }
}

/**
 * A tapered polyline brush stroke with soft edges and bristle streaks. Coverage is
 * resolved per wrapped pixel before compositing, so a stroke that leaves the tile
 * continues on the far side without doubling up where it overlaps itself.
 * @param {Tile} tile Target. @param {number[][]} pts Points `[x, y]`, at least two. @param {number} w0 Start width.
 * @param {number} w1 End width. @param {number[]} rgb Colour. @param {number} alpha Opacity. @param {number} [seed=0] Bristle seed.
 * @returns {void}
 */
export function path(tile, pts, w0, w1, rgb, alpha, seed = 0) {
  const n = pts.length, size = tile.size;
  if (n < 2 || !(alpha > 0)) return;
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (let i = 0; i < n; i++) {
    minX = Math.min(minX, pts[i][0]); maxX = Math.max(maxX, pts[i][0]); minY = Math.min(minY, pts[i][1]); maxY = Math.max(maxY, pts[i][1]);
  }
  const pad = Math.max(w0, w1) * 0.5 + EDGE;
  if (COVER.size !== size) { COVER.size = size; COVER.buf = new Float32Array(size * size); }
  const buf = COVER.buf, touched = COVER.touched;
  for (let py = Math.floor(minY - pad); py <= Math.ceil(maxY + pad); py++) {
    for (let px = Math.floor(minX - pad); px <= Math.ceil(maxX + pad); px++) {
      let best = Infinity, u = 0, along = 0, across = 0;
      for (let s = 0; s < n - 1; s++) {
        const ax = pts[s][0], ay = pts[s][1], dx = pts[s + 1][0] - ax, dy = pts[s + 1][1] - ay, len2 = dx * dx + dy * dy || 1e-6;
        const t = clamp01(((px + 0.5 - ax) * dx + (py + 0.5 - ay) * dy) / len2);
        const qx = ax + dx * t - px - 0.5, qy = ay + dy * t - py - 0.5, d = Math.sqrt(qx * qx + qy * qy), len = Math.sqrt(len2);
        if (d < best) { best = d; u = (s + t) / (n - 1); along = (s + t) * len; across = (qx * dy - qy * dx) / len; }
      }
      const cover = clamp01(((w0 + (w1 - w0) * u) * 0.5 + EDGE * 0.5 - best) / EDGE);
      if (cover <= 0) continue;
      const v = cover * (1 - BRISTLE + BRISTLE * valueNoise2(seed, along * 0.2, across * 1.3 + 7.7));
      const i = wrapIndex(px, size) + wrapIndex(py, size) * size;
      if (buf[i] === 0) touched.push(i);
      if (v > buf[i]) buf[i] = v;
    }
  }
  for (let k = 0; k < touched.length; k++) { const i = touched[k]; tile.blend(i % size, (i / size) | 0, rgb, alpha * buf[i]); buf[i] = 0; }
  touched.length = 0;
}

/**
 * A single tapered stroke from one point to another.
 * @param {Tile} tile Target. @param {number} x0 Start x. @param {number} y0 Start y. @param {number} x1 End x. @param {number} y1 End y.
 * @param {number} w Start width; the stroke thins to a third of it. @param {number[]} rgb Colour. @param {number} alpha Opacity.
 * @param {number} [seed=0] Bristle seed. @returns {void}
 */
export function stroke(tile, x0, y0, x1, y1, w, rgb, alpha, seed = 0) { path(tile, [[x0, y0], [x1, y1]], w, w * 0.35, rgb, alpha, seed); }

/**
 * Random-walk polyline for cracks, veins and roots: `steps` segments of `len`, turning by up to `turn` radians each.
 * @param {function(): number} rng Seeded stream. @param {number} x Start x. @param {number} y Start y. @param {number} steps Segments.
 * @param {number} len Segment length. @param {number} turn Max turn per step. @param {number} [dir] Initial heading, random when omitted.
 * @returns {number[][]} Points `[x, y]`.
 */
export function wander(rng, x, y, steps, len, turn, dir) {
  let heading = dir === undefined ? rng() * Math.PI * 2 : dir;
  const pts = [[x, y]];
  for (let i = 0; i < steps; i++) {
    heading += (rng() - 0.5) * turn; x += Math.cos(heading) * len; y += Math.sin(heading) * len;
    pts.push([x, y]);
  }
  return pts;
}

/**
 * Scatter gently bowed strokes near one heading, cycling through `colours`: the underpainting brushwork.
 * @param {Tile} tile Target. @param {function(): number} rng Seeded stream. @param {number} seed Bristle seed. @param {number} count Strokes.
 * @param {number} angle Heading, radians. @param {number} spread Heading jitter. @param {number} len Mean length. @param {number} width Mean width.
 * @param {number[][]} colours Colours cycled per stroke. @param {number} alpha Opacity. @returns {void}
 */
export function hatch(tile, rng, seed, count, angle, spread, len, width, colours, alpha) {
  for (let i = 0; i < count; i++) {
    const a = angle + (rng() - 0.5) * spread, l = len * (0.6 + rng() * 0.8), x = rng() * tile.size, y = rng() * tile.size;
    const cx = Math.cos(a), cy = Math.sin(a), bow = (rng() - 0.5) * l * 0.3;
    const pts = [[x, y], [x + cx * l * 0.5 - cy * bow, y + cy * l * 0.5 + cx * bow], [x + cx * l, y + cy * l]];
    path(tile, pts, width * (0.7 + rng() * 0.6), width * 0.4, colours[i % colours.length], alpha, seed + i);
  }
}

/**
 * One grass blade: a short bowed, tapered stroke with a bright tip dab.
 * @param {Tile} tile Target. @param {number} x Root x. @param {number} y Root y. @param {number} dir Heading, radians.
 * @param {number} len Length. @param {number} w Root width. @param {number[]} rgb Blade colour. @param {number[]} tip Tip colour.
 * @param {number} [seed=0] Bristle seed. @returns {void}
 */
export function blade(tile, x, y, dir, len, w, rgb, tip, seed = 0) {
  const cx = Math.cos(dir), cy = Math.sin(dir), bow = len * 0.25;
  path(tile, [[x, y], [x + cx * len * 0.5 - cy * bow, y + cy * len * 0.5 + cx * bow], [x + cx * len, y + cy * len]], w, 0.35, rgb, 0.9, seed);
  dab(tile, x + cx * len, y + cy * len, 0.7, tip, 0.8, 0.5);
}

/**
 * Clover: three round leaflets around a darker heart.
 * @param {Tile} tile Target. @param {number} x Centre x. @param {number} y Centre y. @param {number} r Leaflet radius.
 * @param {number[]} rgb Leaf colour. @param {number[]} heart Centre colour. @returns {void}
 */
export function clover(tile, x, y, r, rgb, heart) {
  for (let k = 0; k < 3; k++) { const a = k * 2.094 + 0.5; dab(tile, x + Math.cos(a) * r * 0.9, y + Math.sin(a) * r * 0.9, r, rgb, 0.85, 0.5); }
  dab(tile, x, y, r * 0.4, heart, 0.6, 0.6);
}

/**
 * Points for a full-height path whose x wanders periodically, so it meets itself across the top and bottom edges.
 * @param {number} size Tile size. @param {number} x0 Mean x. @param {number} a1 One-wave sway. @param {number} a2 Two-wave sway.
 * @param {number} phase Two-wave phase. @returns {number[][]} Nine points from y = 0 to y = size.
 */
export function tallPath(size, x0, a1, a2, phase) {
  const pts = [];
  for (let k = 0; k <= 8; k++) { const y = k * size / 8, s = (y / size) * Math.PI * 2; pts.push([x0 + a1 * Math.sin(s) + a2 * Math.sin(2 * s + phase), y]); }
  return pts;
}

/**
 * Periodic ripple bands, warped by noise: crests take `crest`, troughs take `trough`.
 * @param {Tile} tile Target. @param {number} seed Warp seed. @param {number} kx Whole waves across the tile.
 * @param {number} ky Whole waves down the tile. @param {number} warp Warp strength, radians. @param {number[]} crest Lit colour.
 * @param {number[]} trough Shaded colour. @param {number} alpha Peak opacity. @returns {void}
 */
export function wave(tile, seed, kx, ky, warp, crest, trough, alpha) {
  const s = tile.size;
  for (let y = 0; y < s; y++) {
    for (let x = 0; x < s; x++) {
      const d = (pnoise(seed, (x + 0.5) * 2 / s, (y + 0.5) * 2 / s, 2, 2) - 0.5) * warp;
      const v = Math.sin(Math.PI * 2 * (kx * x + ky * y) / s + d);
      tile.blend(x, y, v > 0 ? crest : trough, Math.pow(Math.abs(v), 2.5) * alpha);
    }
  }
}
