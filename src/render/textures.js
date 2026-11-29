/**
 * @file Painted texture atlas for Lumenwild. One canvas sheet, a column per
 * material and a row per cube face, each cell a seamless 64 px painterly tile
 * brushed in code from `MATERIALS[id].tint` with `render/paint.js`. Faces that
 * share a design share one tile. Every cell carries a 16 px gutter of its own
 * wrapped content so linear and mipmapped sampling never reaches a neighbour.
 * Bakes only when a 2D canvas exists; under Node the handle still answers
 * `uvFor` and `texture` is null.
 * @module render/textures
 */

import * as THREE from 'three';
import { MAT, MAT_COUNT, MATERIALS } from '../core/constants.js';
import { makeRng } from '../core/rng.js';
import {
  Tile, blade, clamp01, clover, dab, hatch, mixRgb, palette, path, pnoise, stroke, tallPath, tone, wander, wash, wave, wrapIndex,
} from './paint.js';

/** Painted tile edge, gutter on each side, and the resulting atlas cell, in pixels. */
const TILE = 64, GUTTER = 16, CELL = TILE + GUTTER * 2, FACE_ROWS = 6;
/** Atlas pixel size and the fixed baker seed (never the world seed). */
const ATLAS_W = MAT_COUNT * CELL, ATLAS_H = FACE_ROWS * CELL, ATLAS_SEED = 0x5eed17;
/** Default anisotropy; three clamps it to what the device offers. @type {number} */
const ANISOTROPY = 8;
/** Face variants: the top design, the side design, the underside design. */
const TOP = 0, SIDE = 1, BOTTOM = 2;
/** Variant per face in {@link FACE} order; materials absent here use one tile everywhere. */
const VARIANTS = Object.freeze({
  [MAT.DEEPSTONE]: [TOP, TOP, TOP, BOTTOM, TOP, TOP],
  [MAT.MOSS]: [SIDE, SIDE, TOP, BOTTOM, SIDE, SIDE],
  [MAT.EMBERWOOD]: [SIDE, SIDE, TOP, TOP, SIDE, SIDE],
  [MAT.CANOPY]: [TOP, TOP, TOP, BOTTOM, TOP, TOP],
  [MAT.CHALKRIB]: [SIDE, SIDE, TOP, TOP, SIDE, SIDE],
  [MAT.PACKEDEARTH]: [SIDE, SIDE, TOP, SIDE, SIDE, SIDE],
});
/** Variant keys (`matId * 8 + variant`) that do not repeat vertically, so their gutters clamp instead of wrapping. */
const CLAMP_Y = new Set([MAT.MOSS * 8 + SIDE]);
/** Fixed accent colours: sky through leaves, ember glints in bark, lichen on stone, white water. */
const SKY = [0.8, 0.88, 0.96], EMBER = [1, 0.58, 0.22], LICHEN = [0.66, 0.7, 0.4], FOAM = [0.86, 0.95, 1], CORE = [0.93, 1, 1];

/** Atlas geometry, exposed for the verify suite and any HUD that previews tiles. */
export const ATLAS_LAYOUT = Object.freeze({ tile: TILE, gutter: GUTTER, cell: CELL, width: ATLAS_W, height: ATLAS_H, faceRows: FACE_ROWS });

/** Live atlas state: the texture, its backing canvas, and the memoised handle. */
let atlasTexture = null, atlasCanvas = null, atlasHandle = null;

/** Loam: brown wash, clod strokes, pale pebbles and a few root threads. */
function paintLoam(t, p, rng, seed) {
  wash(t, seed, 3, 3, p.dark, p.light, 4);
  hatch(t, rng, seed, 22, 0.15, 0.8, 14, 3.2, [p.dark, p.light, p.base], 0.4);
  for (let i = 0; i < 9; i++) dab(t, rng() * TILE, rng() * TILE, 0.9 + rng() * 1.3, p.pale, 0.7, 0.5);
  for (let i = 0; i < 3; i++) path(t, wander(rng, rng() * TILE, rng() * TILE, 5, 6, 0.7), 1.4, 0.3, p.deep, 0.45, seed + i);
}

/** Deepstone: mottled grey wash, hairline cracks with a lit edge, lichen everywhere but underneath. */
function paintStone(t, p, rng, seed, v) {
  wash(t, seed, 2, 2, p.dark, p.light, 3);
  wash(t, seed + 1, 6, 6, p.deep, p.pale, 2, 0.25);
  hatch(t, rng, seed, 12, 0.4, 0.5, 18, 4, [p.dark, p.light], 0.18);
  for (let i = 0; i < 3; i++) {
    const pts = wander(rng, rng() * TILE, rng() * TILE, 7, 5, 0.9);
    path(t, pts.map(([x, y]) => [x + 0.8, y + 0.8]), 1.2, 0.5, p.pale, 0.3, seed);
    path(t, pts, 1.3, 0.4, p.deep, 0.75, seed + i);
  }
  if (v === BOTTOM) return;
  for (let c = 0; c < 4; c++) {
    const x = rng() * TILE, y = rng() * TILE, col = mixRgb(LICHEN, p.light, 0.3);
    for (let i = 0; i < 6; i++) dab(t, x + (rng() - 0.5) * 8, y + (rng() - 0.5) * 8, 1 + rng() * 2, col, 0.55, 0.7);
  }
}

/** Moss top: green wash with hue drift, blades in four greens, clover clusters. */
function paintMossTop(t, p, rng, seed) {
  wash(t, seed, 3, 3, p.dark, p.light, 4);
  wash(t, seed + 2, 1, 1, p.accent, p.base, 2, 0.3);
  const greens = [p.dark, p.base, p.light, p.accent];
  for (let i = 0; i < 64; i++) blade(t, rng() * TILE, rng() * TILE, rng() * Math.PI * 2, 5 + rng() * 7, 1.2 + rng() * 0.8, greens[i & 3], p.pale, seed + i);
  for (let i = 0; i < 6; i++) clover(t, rng() * TILE, rng() * TILE, 1.6 + rng() * 0.8, tone(p.light, 1.05, 0.4), p.deep);
}

/** Moss side: loam below a ragged green cap whose grass hangs down over the soil. */
function paintMossSide(t, p, rng, seed) {
  paintLoam(t, palette(MATERIALS[MAT.LOAM].tint, seed), rng, seed);
  const greens = [p.dark, p.base, p.light];
  for (let x = 0; x < TILE; x++) {
    const h = 9 + pnoise(seed, x * 5 / TILE, 0, 5, 1) * 9;
    for (let y = 0; y < h + 2; y++) t.blend(x, y, mixRgb(p.dark, p.light, pnoise(seed + 3, x * 6 / TILE, y * 6 / TILE, 6, 6)), y < h ? 1 : (h + 2 - y) * 0.5);
    if ((x & 3) === 0) stroke(t, x + 0.5, h - 3, x + 0.5 + (rng() - 0.5) * 3, h + 4 + rng() * 10, 1.6, greens[(x >> 2) % 3], 0.9, seed + x);
  }
  for (let i = 0; i < 10; i++) dab(t, rng() * TILE, 2 + rng() * 6, 0.8, p.pale, 0.6, 0.5);
}

/** Lumen: dark teal ground threaded with glowing veins, soft halos and sparks. */
function paintLumen(t, p, rng, seed) {
  wash(t, seed, 3, 3, tone(p.base, 0.28, -0.5), tone(p.base, 0.58, -0.2), 3);
  for (let i = 0; i < 3; i++) {
    const pts = wander(rng, rng() * TILE, rng() * TILE, 9, 7, 0.8);
    path(t, pts, 9, 6, p.base, 0.28, seed); path(t, pts, 3.5, 2, p.pale, 0.6, seed); path(t, pts, 1.6, 0.9, CORE, 0.95, seed + i);
  }
  for (let i = 0; i < 7; i++) dab(t, rng() * TILE, rng() * TILE, 4 + rng() * 5, p.light, 0.22, 0.9);
  for (let i = 0; i < 14; i++) dab(t, rng() * TILE, rng() * TILE, 0.6 + rng() * 0.6, CORE, 0.9, 0.4);
}

/** Tidewater: translucent blue wash, warped ripple bands, pale drifting strokes. */
function paintWater(t, p, rng, seed) {
  wash(t, seed, 2, 2, tone(p.base, 0.8, -0.3), tone(p.base, 1.15, 0.1), 3, 0.8);
  wave(t, seed + 1, 0, 3, 4, p.pale, p.deep, 0.35);
  hatch(t, rng, seed, 14, 0, 0.5, 22, 1.8, [p.pale, FOAM, p.light], 0.5);
  hatch(t, rng, seed + 5, 6, 0, 0.4, 16, 2.2, [p.dark], 0.3);
}

/** Emberwood end grain: wobbling growth rings inside a dark bark rim, split by radial checks. */
function paintEmberEnd(t, p, rng, seed) {
  wash(t, seed, 5, 5, p.dark, p.light, 3);
  const cx = TILE * (0.44 + rng() * 0.12), cy = TILE * (0.44 + rng() * 0.12), rim = TILE * 0.38, ring = tone(p.base, 1.3, 0.4);
  for (let y = 0; y < TILE; y++) {
    for (let x = 0; x < TILE; x++) {
      const r = Math.hypot(x + 0.5 - cx, y + 0.5 - cy) + (pnoise(seed + 9, x * 3 / TILE, y * 3 / TILE, 3, 3) - 0.5) * 3;
      if (r < rim) { const band = 0.5 + 0.5 * Math.sin(r * 1.5); t.blend(x, y, mixRgb(p.deep, ring, band * band), 0.7); }
      else t.blend(x, y, p.deep, r < rim + 2.5 ? 0.85 : 0.35);
    }
  }
  for (let i = 0; i < 3; i++) { const a = rng() * 6.283; stroke(t, cx, cy, cx + Math.cos(a) * rim, cy + Math.sin(a) * rim, 1.4, p.deep, 0.7, seed + i); }
}

/** Emberwood bark: stretched grain, dark grooves and lit ridges the full height, two knots, ember glints. */
function paintBark(t, p, rng, seed) {
  wash(t, seed, 7, 2, p.dark, p.light, 3);
  for (let i = 0; i < 9; i++) {
    const pts = tallPath(TILE, rng() * TILE, (rng() - 0.5) * 6, (rng() - 0.5) * 3, rng() * 6.283);
    path(t, pts, 2 + rng() * 2, 1.4, p.deep, 0.55, seed + i);
    path(t, pts.map(([x, y]) => [x + 2.5, y]), 1.4, 1, p.light, 0.3, seed + i);
  }
  for (let i = 0; i < 2; i++) { const x = rng() * TILE, y = rng() * TILE; dab(t, x, y, 3.2, p.deep, 0.8, 0.4); dab(t, x - 0.6, y - 0.6, 1.6, p.base, 0.8, 0.5); }
  for (let i = 0; i < 6; i++) dab(t, rng() * TILE, rng() * TILE, 0.7 + rng() * 0.5, EMBER, 0.85, 0.5);
}

/** Palesand: fine warm wash, wind ripples with lit crests, dark grit and a few shells. */
function paintSand(t, p, rng, seed) {
  wash(t, seed, 6, 6, p.dark, p.light, 3);
  wave(t, seed + 1, 1, 5, 2.5, p.pale, tone(p.dark, 0.95, -0.2), 0.5);
  for (let i = 0; i < 14; i++) dab(t, rng() * TILE, rng() * TILE, 0.5 + rng() * 0.4, p.deep, 0.45, 0.4);
  for (let i = 0; i < 3; i++) dab(t, rng() * TILE, rng() * TILE, 1 + rng() * 0.6, [1, 0.97, 0.9], 0.75, 0.5);
}

/** Canopy: shaded interior, sky showing through gaps, leaf clusters lit from the upper left. */
function paintCanopy(t, p, rng, seed, v) {
  const lit = v === BOTTOM ? 0.75 : 1;
  wash(t, seed, 3, 3, tone(p.base, 0.4, -0.4), tone(p.base, 0.75 * lit, -0.1), 3);
  for (let i = 0; i < 5; i++) dab(t, rng() * TILE, rng() * TILE, 2.5 + rng() * 2.5, SKY, 0.9, 0.35);
  for (let c = 0; c < 14; c++) {
    const x = rng() * TILE, y = rng() * TILE;
    for (let i = 0; i < 7; i++) {
      const dx = (rng() - 0.5) * 9, dy = (rng() - 0.5) * 9, k = clamp01(0.55 - (dx + dy) * 0.06 + rng() * 0.3) * lit;
      dab(t, x + dx, y + dy, 2 + rng() * 1.4, mixRgb(p.dark, p.pale, k), 0.92, 0.55);
    }
  }
  hatch(t, rng, seed, 24, -0.6, 1.2, 6, 2.4, [p.light, tone(p.pale, lit, 0.3), p.base], 0.75);
}

/** Chalkrib: chalky wash cut into wobbling strata with dark seams and lit lips; faint on the top and bottom. */
function paintChalk(t, p, rng, seed, v) {
  wash(t, seed, 6, 6, p.dark, p.light, 3);
  const k = v === SIDE ? 1 : 0.4, edge = (x, y1, last) => { const w = (pnoise(seed + 4, x * 3 / TILE, y1, 3, 64) - 0.5) * 3; return y1 + (last ? Math.abs(w) : w); };
  for (let y0 = 0; y0 < TILE;) {
    const y1 = Math.min(TILE, y0 + 5 + rng() * 8), last = y1 === TILE, col = tone(p.base, 0.82 + rng() * 0.36, rng() - 0.5), pts = [];
    for (let x = 0; x <= TILE; x += 4) pts.push([x, edge(x, y1, last)]);
    for (let x = 0; x < TILE; x++) for (let y = y0, yb = edge(x, y1, last); y < yb; y++) t.blend(x, y, col, 0.5 * k);
    path(t, pts, 1.2, 1.2, p.deep, 0.4 * k, seed);
    path(t, pts.map(([x, y]) => [x, y + 1.4]), 1, 1, p.pale, 0.3 * k, seed + 1);
    y0 = y1;
  }
  for (let i = 0; i < 18; i++) dab(t, rng() * TILE, rng() * TILE, 0.5 + rng() * 0.6, i & 1 ? p.deep : p.pale, 0.5, 0.4);
}

/** Packed earth: trodden wash, scuffed strokes, grit; twin wheel ruts with lit ridges on the road surface. */
function paintPacked(t, p, rng, seed, v) {
  wash(t, seed, 4, 4, p.dark, p.light, 3);
  hatch(t, rng, seed, 18, rng() * 3.14, 0.9, 12, 3, [p.dark, p.light], 0.22);
  for (let r = 0; r < 2 && v === TOP; r++) {
    const pts = tallPath(TILE, TILE * (0.3 + r * 0.4), (rng() - 0.5) * 4, 0, 0);
    path(t, pts, 7, 7, p.deep, 0.3, seed + r); path(t, pts, 3, 3, p.deep, 0.35, seed + r + 2);
    for (const side of [-4.5, 4.5]) path(t, pts.map(([x, y]) => [x + side, y]), 1.6, 1.6, p.light, 0.3, seed);
  }
  for (let i = 0; i < 10; i++) dab(t, rng() * TILE, rng() * TILE, 0.7 + rng() * 0.9, i & 1 ? p.pale : p.deep, 0.55, 0.45);
}

/** Painter per material id; each receives `(tile, palette, rng, seed, variant)`. */
const PAINTERS = Object.freeze({
  [MAT.LOAM]: paintLoam, [MAT.DEEPSTONE]: paintStone, [MAT.LUMEN]: paintLumen, [MAT.TIDEWATER]: paintWater,
  [MAT.PALESAND]: paintSand, [MAT.CANOPY]: paintCanopy, [MAT.CHALKRIB]: paintChalk, [MAT.PACKEDEARTH]: paintPacked,
  [MAT.MOSS]: (t, p, rng, seed, v) => (v === TOP ? paintMossTop(t, p, rng, seed) : v === SIDE ? paintMossSide(t, p, rng, seed) : paintLoam(t, palette(MATERIALS[MAT.LOAM].tint, seed), rng, seed)),
  [MAT.EMBERWOOD]: (t, p, rng, seed, v) => (v === SIDE ? paintBark(t, p, rng, seed) : paintEmberEnd(t, p, rng, seed)),
});

/** Variant index a material uses for one face. @param {number} matId Material. @param {number} face FACE value. @returns {number} Variant. */
function variantOf(matId, face) { const table = VARIANTS[matId]; return table ? table[face] : TOP; }

/**
 * Paint one material variant into a fresh tile. Deterministic for `(matId, variant)`; VOID and unknown ids stay clear.
 * @param {number} matId Material id. @param {number} variant TOP (0), SIDE (1) or BOTTOM (2). @returns {Tile} Painted tile.
 */
export function paintVariant(matId, variant) {
  const t = new Tile(TILE), painter = PAINTERS[matId];
  if (!painter) return t;
  const seed = ATLAS_SEED + matId * 977 + variant * 131;
  painter(t, palette(MATERIALS[matId].tint, ATLAS_SEED ^ (matId * 31)), makeRng(seed), seed, variant);
  return t;
}

/**
 * Tile for one material face. Faces sharing a variant share one painted tile when a `cache` map is supplied.
 * @param {number} matId Material id. @param {number} face FACE value. @param {Map<number, Tile>} [cache] Variant cache. @returns {Tile} Tile.
 */
export function paintFaceTile(matId, face, cache) {
  const key = matId * 8 + variantOf(matId, face);
  if (cache && cache.has(key)) return cache.get(key);
  const t = paintVariant(matId, variantOf(matId, face));
  if (cache) cache.set(key, t);
  return t;
}

/**
 * Copy a tile into its atlas cell, continuing it into the gutters: wrapped, or clamped vertically for `clampY` tiles.
 * @param {ImageData} img Sheet. @param {Tile} tile Tile. @param {number} col Column. @param {number} row Row. @param {boolean} clampY Clamp rows. @returns {void}
 */
function blit(img, tile, col, row, clampY) {
  const d = img.data, src = tile.data, s = tile.size;
  for (let y = 0; y < CELL; y++) {
    const ty = y - GUTTER, sy = (clampY ? Math.min(s - 1, Math.max(0, ty)) : wrapIndex(ty, s)) * s, dy = (row * CELL + y) * ATLAS_W + col * CELL;
    for (let x = 0; x < CELL; x++) {
      const si = (sy + wrapIndex(x - GUTTER, s)) * 4, di = (dy + x) * 4;
      d[di] = src[si] * 255; d[di + 1] = src[si + 1] * 255; d[di + 2] = src[si + 2] * 255; d[di + 3] = src[si + 3] * 255;
    }
  }
}

/**
 * UV rectangle of one material face: the painted square inside its gutters, so no inset is needed.
 * @param {number} matId Material id from {@link MAT}. @param {number} face Face index from {@link FACE}.
 * @returns {number[]} `[u0, v0, u1, v1]`, with `v0` the lower edge.
 */
export function uvFor(matId, face) {
  const col = matId >= 0 && matId < MAT_COUNT ? matId | 0 : 0, row = face >= 0 && face < FACE_ROWS ? face | 0 : 0;
  const x0 = col * CELL + GUTTER, y0 = row * CELL + GUTTER;
  return [x0 / ATLAS_W, 1 - (y0 + TILE) / ATLAS_H, (x0 + TILE) / ATLAS_W, 1 - y0 / ATLAS_H];
}

/** A sized atlas canvas, or null when no DOM canvas exists (Node). @returns {HTMLCanvasElement|null} Canvas. */
function makeCanvas() {
  if (typeof document === 'undefined' || typeof document.createElement !== 'function') return null;
  const canvas = document.createElement('canvas');
  if (!canvas || typeof canvas.getContext !== 'function') return null;
  canvas.width = ATLAS_W; canvas.height = ATLAS_H;
  return canvas;
}

/**
 * Bake the atlas once and hand back a shared handle; repeat calls return the same live handle.
 * Without a canvas the handle still resolves rects and carries a null texture.
 * @param {{anisotropy?: number}} [options] `anisotropy` overrides the default of 8.
 * @returns {{texture: THREE.CanvasTexture|null, uvFor: typeof uvFor, dispose: typeof disposeAtlas}} Atlas handle.
 */
export function buildAtlas(options = {}) {
  if (atlasHandle) return atlasHandle;
  const canvas = makeCanvas(), ctx = canvas ? canvas.getContext('2d') : null;
  if (ctx) {
    const img = ctx.createImageData(ATLAS_W, ATLAS_H), cache = new Map();
    for (let m = 1; m < MAT_COUNT; m++) {
      for (let f = 0; f < FACE_ROWS; f++) blit(img, paintFaceTile(m, f, cache), m, f, CLAMP_Y.has(m * 8 + variantOf(m, f)));
    }
    ctx.putImageData(img, 0, 0);
    atlasCanvas = canvas;
    atlasTexture = new THREE.CanvasTexture(canvas);
    atlasTexture.name = 'lumenwild-atlas';
    atlasTexture.magFilter = THREE.LinearFilter;
    atlasTexture.minFilter = THREE.LinearMipmapLinearFilter;
    atlasTexture.generateMipmaps = true;
    atlasTexture.wrapS = atlasTexture.wrapT = THREE.ClampToEdgeWrapping;
    atlasTexture.colorSpace = THREE.SRGBColorSpace;
    atlasTexture.anisotropy = options.anisotropy >= 1 ? options.anisotropy : ANISOTROPY;
    atlasTexture.needsUpdate = true;
  }
  atlasHandle = { texture: atlasTexture, uvFor, dispose: disposeAtlas };
  return atlasHandle;
}

/**
 * Release the atlas texture and shrink its backing canvas. Safe to call when no
 * atlas is built; a later {@link buildAtlas} rebakes from scratch.
 * @returns {void}
 */
export function disposeAtlas() {
  if (atlasTexture) atlasTexture.dispose();
  if (atlasCanvas) { atlasCanvas.width = 1; atlasCanvas.height = 1; }
  atlasTexture = null; atlasCanvas = null; atlasHandle = null;
}
