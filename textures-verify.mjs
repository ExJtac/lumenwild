/**
 * @file Headless checks for the painted texture atlas: `src/render/textures.js`
 * and its brush helpers in `src/render/paint.js`. Runs under Node with no
 * canvas, no WebGL and no network. Prints PASS/FAIL per check and exits 1 on
 * any failure. Run with: `node textures-verify.mjs`
 * @module textures-verify
 */

import { readFileSync } from 'node:fs';
import * as THREE from 'three';
import { FACE, MAT, MATERIALS, MAT_COUNT } from './src/core/constants.js';
import { makeRng } from './src/core/rng.js';
import {
  Tile, blade, clamp01, clover, dab, hatch, mixRgb, palette, path, pfbm, pnoise, stroke, tallPath, tone, unpackTint, wander, wash, wave, wrapIndex,
} from './src/render/paint.js';
import { ATLAS_LAYOUT, buildAtlas, disposeAtlas, paintFaceTile, paintVariant, uvFor } from './src/render/textures.js';

let pass = 0, fail = 0;
/** Record one check. @param {string} name Label. @param {boolean} cond Outcome. @param {string} [extra] Detail. @returns {void} */
const ok = (name, cond, extra = '') => {
  if (cond) pass += 1; else fail += 1;
  console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra ? ' :: ' + extra : ''));
};
/** Byte-identical Float32 buffers. */
const same = (a, b) => a.length === b.length && a.every((v, i) => v === b[i]);
/** Luminance of one tile pixel. */
const lum = (t, x, y) => { const p = t.at(x, y); return 0.3 * p[0] + 0.59 * p[1] + 0.11 * p[2]; };
/** Mean RGBA and luminance spread of a tile. */
function stats(t) {
  const d = t.data, n = t.size * t.size, mean = [0, 0, 0, 0];
  let sq = 0, ml = 0, minA = 1, maxA = 0, finite = true;
  for (let i = 0; i < d.length; i += 4) {
    for (let c = 0; c < 4; c++) { mean[c] += d[i + c]; if (!(d[i + c] >= 0 && d[i + c] <= 1)) finite = false; }
    const l = 0.3 * d[i] + 0.59 * d[i + 1] + 0.11 * d[i + 2]; sq += l * l; ml += l;
    minA = Math.min(minA, d[i + 3]); maxA = Math.max(maxA, d[i + 3]);
  }
  for (let c = 0; c < 4; c++) mean[c] /= n;
  ml /= n;
  return { mean, sd: Math.sqrt(Math.max(0, sq / n - ml * ml)), lum: ml, minA, maxA, finite };
}
/** Mean absolute luminance step across each adjacent row (or column) pair; the last entry is the wrap pair. */
function pairSteps(t, rows) {
  const s = t.size, out = [];
  for (let k = 0; k < s; k++) {
    let sum = 0;
    for (let i = 0; i < s; i++) sum += rows ? Math.abs(lum(t, i, k) - lum(t, i, k + 1)) : Math.abs(lum(t, k, i) - lum(t, k + 1, i));
    out.push(sum / s);
  }
  return out;
}
/** Index of the largest entry. */
const argmax = (v) => v.indexOf(Math.max(...v));

/* ---------------- environment and static rules ---------------- */
ok('runs without a DOM canvas', typeof document === 'undefined');
for (const file of ['src/render/textures.js', 'src/render/paint.js']) {
  const src = readFileSync(new URL('./' + file, import.meta.url), 'utf8'), lines = src.split('\n').length;
  ok(file + ' is at most 300 lines', lines <= 300, String(lines));
  ok(file + ' has no console.log', !/console\.log/.test(src));
  ok(file + ' reads no env or process', !/process\.|import\.meta\.env/.test(src));
  ok(file + ' carries a module header', /@module render\//.test(src));
}

/* ---------------- uv rects ---------------- */
const { tile: T, gutter: G, cell: C, width: W, height: H } = ATLAS_LAYOUT;
ok('atlas layout is 64 px tiles in gutters', T === 64 && G >= 8 && C === T + 2 * G && W === MAT_COUNT * C && H === 6 * C, JSON.stringify(ATLAS_LAYOUT));
const rects = new Map();
let inRange = true, ordered = true, sized = true, onGrid = true;
for (let m = 0; m < MAT_COUNT; m++) {
  for (let f = 0; f < 6; f++) {
    const r = uvFor(m, f);
    if (!r.every((v) => v >= 0 && v <= 1)) inRange = false;
    if (!(r[0] < r[2] && r[1] < r[3])) ordered = false;
    if (Math.abs((r[2] - r[0]) * W - T) > 1e-6 || Math.abs((r[3] - r[1]) * H - T) > 1e-6) sized = false;
    if (Math.abs(r[0] * W - (m * C + G)) > 1e-6 || Math.abs((1 - r[3]) * H - (f * C + G)) > 1e-6) onGrid = false;
    rects.set(r.join(','), m + ':' + f);
  }
}
ok('uvFor rects lie within 0..1', inRange);
ok('uvFor rects are ordered (u0 < u1, v0 < v1)', ordered);
ok('uvFor rects are exactly one painted tile wide and high', sized);
ok('uvFor rects sit inside their gutters on the cell grid', onGrid);
ok('uvFor rects differ per material and per face', rects.size === MAT_COUNT * 6, rects.size + ' distinct');
ok('uvFor v axis is flipped (top row has the highest v)', uvFor(1, 0)[3] > uvFor(1, 5)[3]);
ok('uvFor tolerates bad ids and faces', [uvFor(-3, 0), uvFor(99, 2), uvFor(1, -1), uvFor(1, 9), uvFor(NaN, NaN)].every((r) => r.every((v) => v >= 0 && v <= 1)));

/* ---------------- atlas handle without a canvas ---------------- */
const handle = buildAtlas();
ok('buildAtlas returns a handle without a canvas', handle && handle.texture === null && handle.uvFor === uvFor && typeof handle.dispose === 'function');
ok('handle.uvFor answers like the module uvFor', same(handle.uvFor(MAT.MOSS, FACE.PY), uvFor(MAT.MOSS, FACE.PY)));
ok('buildAtlas memoises its handle', buildAtlas() === handle);
disposeAtlas();
ok('disposeAtlas is safe without a texture and resets the handle', buildAtlas() !== handle);
disposeAtlas();

/* ---------------- atlas bake through a stub canvas ---------------- */
const sheet = { width: 0, height: 0, data: null, puts: 0 };
globalThis.document = {
  createElement: () => ({
    set width(v) { sheet.width = v; }, get width() { return sheet.width; },
    set height(v) { sheet.height = v; }, get height() { return sheet.height; },
    getContext: () => ({
      createImageData: (w, h) => { sheet.data = new Uint8ClampedArray(w * h * 4); return { data: sheet.data }; },
      putImageData: () => { sheet.puts += 1; },
    }),
  }),
};
const baked = buildAtlas({ anisotropy: 4 });
const tex = baked.texture;
ok('bake through a canvas yields a CanvasTexture', tex instanceof THREE.CanvasTexture && sheet.width === W && sheet.height === H && sheet.puts === 1);
ok('texture filters are linear with mipmaps, anisotropy set, sRGB', tex && tex.magFilter === THREE.LinearFilter && tex.minFilter === THREE.LinearMipmapLinearFilter
  && tex.generateMipmaps === true && tex.anisotropy === 4 && tex.colorSpace === THREE.SRGBColorSpace && tex.version >= 1);
/** Byte at sheet pixel. */
const px = (x, y) => sheet.data[(y * W + x) * 4];
const mossCol = MAT.MOSS * C, sideRow = FACE.PX * C, topRow = FACE.PY * C;
ok('sheet is painted (void column stays clear)', px(mossCol + G + 10, topRow + G + 10) > 0 && px(G + 10, topRow + G + 10) === 0);
let wrapped = true, clamped = true;
for (let i = 0; i < T; i += 3) {
  // Horizontal gutter of the moss top continues the tile's far edge.
  if (px(mossCol + G - 1, topRow + G + i) !== px(mossCol + G + T - 1, topRow + G + i)) wrapped = false;
  if (px(mossCol + G + T, topRow + G + i) !== px(mossCol + G, topRow + G + i)) wrapped = false;
  // Vertical gutter of the moss side (cap over loam) clamps rather than wraps.
  if (px(mossCol + G + i, sideRow + G - 1) !== px(mossCol + G + i, sideRow + G)) clamped = false;
  if (px(mossCol + G + i, sideRow + G + T) !== px(mossCol + G + i, sideRow + G + T - 1)) clamped = false;
}
ok('gutters repeat the tile so linear taps and mipmaps never reach a neighbour', wrapped);
ok('moss side gutter clamps its cap and soil vertically', clamped);
disposeAtlas();
delete globalThis.document;
ok('stub canvas removed, handle rebuilt without texture', buildAtlas().texture === null);
disposeAtlas();

/* ---------------- brush helpers ---------------- */
ok('wrapIndex wraps negatives, overflow and fractions', wrapIndex(-1, 64) === 63 && wrapIndex(64, 64) === 0 && wrapIndex(130, 64) === 2 && wrapIndex(-0.5, 64) === 63 && wrapIndex(3.9, 64) === 3);
ok('clamp01 clamps', clamp01(-2) === 0 && clamp01(2) === 1 && clamp01(0.25) === 0.25);
ok('unpackTint splits a packed colour', same(unpackTint(0xff8000), [1, 128 / 255, 0]));
ok('tone scales, warms and clamps', same(tone([0.5, 0.5, 0.5], 2), [1, 1, 1]) && tone([0.5, 0.5, 0.5], 1, 1)[0] > 0.5 && tone([0.5, 0.5, 0.5], 1, 1)[2] < 0.5 && tone([0.5, 0.5, 0.5], 1, -1)[2] > 0.5);
ok('mixRgb interpolates', same(mixRgb([0, 0, 0], [1, 0.5, 0], 0.5), [0.5, 0.25, 0]));

const rngN = makeRng(7);
let noiseRange = true, periodic = true, smooth = true, fbmRange = true, fbmPeriodic = true;
for (let i = 0; i < 2000; i++) {
  const x = rngN() * 40 - 20, y = rngN() * 40 - 20, v = pnoise(11, x, y, 4, 3);
  if (!(v >= 0 && v < 1)) noiseRange = false;
  if (Math.abs(pnoise(11, x + 4, y, 4, 3) - v) > 1e-12 || Math.abs(pnoise(11, x, y - 3, 4, 3) - v) > 1e-12) periodic = false;
  if (Math.abs(pnoise(11, x + 0.01, y, 4, 3) - v) > 0.05) smooth = false;
  const f = pfbm(11, x, y, 4, 3, 4);
  if (!(f >= 0 && f < 1)) fbmRange = false;
  if (Math.abs(pfbm(11, x + 4, y, 4, 3, 4) - f) > 1e-12 || Math.abs(pfbm(11, x, y + 3, 4, 3, 4) - f) > 1e-12) fbmPeriodic = false;
}
ok('pnoise stays in 0..1', noiseRange);
ok('pnoise repeats every px cells in x and py cells in y', periodic);
ok('pnoise is smooth', smooth);
ok('pnoise is deterministic', pnoise(5, 1.3, 2.7, 4, 4) === pnoise(5, 1.3, 2.7, 4, 4) && pnoise(5, 1.3, 2.7, 4, 4) !== pnoise(6, 1.3, 2.7, 4, 4));
ok('pfbm stays in 0..1 and repeats with its periods', fbmRange && fbmPeriodic);

const palA = palette(0x4e7c42, 21), palB = palette(0x4e7c42, 21), palC = palette(0x4e7c42, 22), palD = palette(0x6b5136, 21);
/** Every palette entry is an RGB triple in range. */
const palOk = (p) => ['base', 'deep', 'dark', 'light', 'pale', 'accent'].every((k) => p[k].length === 3 && p[k].every((v) => v >= 0 && v <= 1));
/** Luminance of an RGB triple. */
const l3 = (c) => 0.3 * c[0] + 0.59 * c[1] + 0.11 * c[2];
ok('palette is deterministic from its seed', JSON.stringify(palA) === JSON.stringify(palB));
ok('palette changes with the seed and with the tint', JSON.stringify(palA) !== JSON.stringify(palC) && JSON.stringify(palA) !== JSON.stringify(palD));
ok('palette colours stay in range and are frozen', palOk(palA) && palOk(palD) && Object.isFrozen(palA));
ok('palette orders deep < dark < base < light < pale', l3(palA.deep) < l3(palA.dark) && l3(palA.dark) < l3(palA.base) && l3(palA.base) < l3(palA.light) && l3(palA.light) < l3(palA.pale));
ok('palette starts from the material tint', same(palD.base, unpackTint(0x6b5136)));

const t1 = new Tile(8);
t1.blend(2, 2, [1, 1, 1], 0.5);
ok('blend over a clear pixel keeps the colour and takes the alpha', same(t1.at(2, 2), [1, 1, 1, 0.5]));
t1.blend(2, 2, [0, 0, 0], 0.5);
ok('blend composites with the over operator', t1.at(2, 2).map((v) => v.toFixed(3)).join() === '0.333,0.333,0.333,0.750', t1.at(2, 2).map((v) => v.toFixed(3)).join());
t1.blend(-1, -1, [0, 1, 0], 1);
ok('blend wraps coordinates', same(t1.at(7, 7), [0, 1, 0, 1]));
t1.blend(0, 0, [1, 0, 0], 0);
t1.blend(0, 0, [1, 0, 0], NaN);
ok('blend ignores zero and NaN opacity', same(t1.at(0, 0), [0, 0, 0, 0]));

const grey = [0.5, 0.5, 0.5], w1 = new Tile(16), w2 = new Tile(16);
wash(w1, 3, 2, 2, [0.1, 0.2, 0.3], [0.5, 0.6, 0.7], 3); wash(w2, 3, 2, 2, [0.1, 0.2, 0.3], [0.5, 0.6, 0.7], 3);
const w3 = new Tile(16); wash(w3, 4, 2, 2, [0.1, 0.2, 0.3], [0.5, 0.6, 0.7], 3);
const w1s = stats(w1);
ok('wash fills every pixel opaque, between its two colours', w1s.minA === 1 && w1s.finite && w1.data.every((v, i) => i % 4 === 3 || (v >= 0.1 + (i % 4) * 0.1 - 1e-6 && v <= 0.5 + (i % 4) * 0.1 + 1e-6)));
ok('wash is deterministic and seed-sensitive', same(w1.data, w2.data) && !same(w1.data, w3.data) && w1s.sd > 0.01);
const w4 = new Tile(16); wash(w4, 3, 2, 2, [0, 0, 0], [1, 1, 1], 1, 0.5);
ok('wash honours its alpha', stats(w4).minA === 0.5 && stats(w4).maxA === 0.5);

const d1 = new Tile(16), d2 = new Tile(16), d3 = new Tile(16);
wash(d1, 1, 1, 1, grey, grey, 1); wash(d2, 1, 1, 1, grey, grey, 1); wash(d3, 1, 1, 1, grey, grey, 1);
dab(d1, 14.5, 15.5, 2, [1, 1, 1], 1, 0.5); dab(d2, 14.5 + 16, 15.5 - 16, 2, [1, 1, 1], 1, 0.5); dab(d3, 14.5, 15.5 - 32, 2, [1, 1, 1], 1, 0.5);
ok('dab paints its centre fully and fades at the rim', d1.at(14, 15)[0] === 1 && d1.at(14, 13)[0] > 0.5 && d1.at(14, 13)[0] < 1 && d1.at(14, 10)[0] === 0.5);
ok('dab wraps across the tile edges', d1.at(14, 0)[0] > 0.5 && d1.at(14, 0)[0] === d1.at(14, 14)[0]);
ok('dab is invariant under shifts by whole tiles', same(d1.data, d2.data) && same(d1.data, d3.data));

const pts = [[2, 15.5], [8, 15.5], [14, 15.5]], copy = JSON.stringify(pts);
const s1 = new Tile(16), s2 = new Tile(16), s3 = new Tile(16);
for (const t of [s1, s2, s3]) wash(t, 1, 1, 1, grey, grey, 1);
path(s1, pts, 3, 3, [1, 1, 1], 1, 9);
path(s2, pts.map(([x, y]) => [x - 16, y + 16]), 3, 3, [1, 1, 1], 1, 9);
path(s3, pts.map(([x, y]) => [x, y - 16]), 3, 3, [1, 1, 1], 1, 9);
ok('path does not mutate its points', JSON.stringify(pts) === copy);
ok('path is invariant under shifts by whole tiles', same(s1.data, s2.data) && same(s1.data, s3.data));
ok('path straddling the bottom edge continues on row 0', s1.at(8, 15)[0] > 0.8 && s1.at(8, 0)[0] > 0.6 && s1.at(8, 14)[0] > 0.6 && s1.at(8, 8)[0] === 0.5);
const s4 = new Tile(16); wash(s4, 1, 1, 1, [0, 0, 0], [0, 0, 0], 1);
path(s4, [[6, 0], [6, 16]], 2, 2, [1, 1, 1], 0.5, 2);
ok('path resolves coverage per wrapped pixel, no doubling where it meets itself', s4.at(6, 0)[0] <= 0.5 + 1e-6 && s4.at(6, 0)[0] > 0.3 && s4.at(6, 8)[0] <= 0.5 + 1e-6);
const s5 = new Tile(16); wash(s5, 1, 1, 1, grey, grey, 1);
path(s5, [[2, 8], [14, 8]], 4, 0.5, [1, 1, 1], 1, 1);
ok('path tapers from w0 to w1', s5.at(3, 6)[0] > 0.5 && s5.at(13, 6)[0] === 0.5);
ok('path with fewer than two points or no opacity is a no-op', (() => { const t = new Tile(4); path(t, [[1, 1]], 2, 2, [1, 1, 1], 1); path(t, [[0, 0], [3, 3]], 2, 2, [1, 1, 1], 0); return t.data.every((v) => v === 0); })());

const st = new Tile(16); wash(st, 1, 1, 1, grey, grey, 1); stroke(st, 1, 8, 15, 8, 3, [1, 1, 1], 1, 4);
ok('stroke is a tapered two-point path', st.at(2, 8)[0] > 0.8 && st.at(14, 8)[0] > 0.5 && st.at(2, 5)[0] === 0.5 && st.at(14, 6)[0] === 0.5);
const wA = wander(makeRng(3), 1, 2, 5, 3, 0.5), wB = wander(makeRng(3), 1, 2, 5, 3, 0.5), wC = wander(makeRng(4), 1, 2, 5, 3, 0.5, 0);
ok('wander yields steps + 1 points, deterministically per rng seed', wA.length === 6 && JSON.stringify(wA) === JSON.stringify(wB) && JSON.stringify(wA) !== JSON.stringify(wC) && wA[0][0] === 1 && wA[0][1] === 2);
ok('wander honours a fixed heading', Math.abs(wC[1][1] - 2) < 0.9 && wC[1][0] > 3);
const tp = tallPath(64, 20, 3, 2, 1);
ok('tallPath runs the full height and meets itself across the wrap', tp.length === 9 && tp[0][1] === 0 && tp[8][1] === 64 && Math.abs(tp[0][0] - tp[8][0]) < 1e-9);
const hA = new Tile(16), hB = new Tile(16);
for (const t of [hA, hB]) wash(t, 1, 1, 1, grey, grey, 1);
hatch(hA, makeRng(5), 5, 6, 0.3, 0.4, 8, 2, [[1, 1, 1], [0, 0, 0]], 0.5); hatch(hB, makeRng(5), 5, 6, 0.3, 0.4, 8, 2, [[1, 1, 1], [0, 0, 0]], 0.5);
ok('hatch paints deterministically in range', same(hA.data, hB.data) && !same(hA.data, st.data) && stats(hA).finite && stats(hA).sd > 0.01);
const wv = new Tile(16); wash(wv, 1, 1, 1, grey, grey, 1); wave(wv, 2, 1, 0, 0, [1, 1, 1], [0, 0, 0], 1);
let rowsEqual = true, banded = false;
for (let x = 0; x < 16; x++) for (let y = 1; y < 16; y++) if (wv.at(x, y)[0] !== wv.at(x, 0)[0]) rowsEqual = false;
if (wv.at(4, 0)[0] > 0.8 && wv.at(12, 0)[0] < 0.2) banded = true;
ok('wave with kx=1, ky=0 and no warp lays one lit and one shaded band across', rowsEqual && banded);
const bl = new Tile(16); wash(bl, 1, 1, 1, grey, grey, 1); blade(bl, 4, 8, 0, 8, 2, [0, 1, 0], [1, 1, 1], 1);
ok('blade lays a bowed green stroke with a bright tip', bl.at(8, 9)[1] > 0.75 && bl.at(8, 9)[0] < 0.3 && bl.at(12, 8)[0] > 0.6 && bl.at(8, 4)[1] === 0.5);
const cl = new Tile(16); wash(cl, 1, 1, 1, grey, grey, 1); clover(cl, 8, 8, 2, [0, 1, 0], [0, 0, 0]);
ok('clover paints leaflets around a darker heart', cl.at(6, 9)[1] > 0.8 && cl.at(8, 8)[1] < cl.at(6, 9)[1] - 0.2 && cl.at(2, 2)[1] === 0.5);

/* ---------------- painted material tiles ---------------- */
const cache = new Map(), faces = [FACE.PX, FACE.NX, FACE.PY, FACE.NY, FACE.PZ, FACE.NZ];
for (let m = 1; m < MAT_COUNT; m++) for (const f of faces) paintFaceTile(m, f, cache);
ok('shared designs are painted once (17 variants for 60 faces)', cache.size === 17, cache.size + ' tiles');
/** Dominant colour channel of an RGB(A) array. */
const dominant = (c) => argmax(c.slice(0, 3));
for (let m = 1; m < MAT_COUNT; m++) {
  const name = MATERIALS[m].name;
  for (const [key, t] of cache) {
    if (key >> 3 !== m) continue;
    // Moss sides and underside are soil, so they follow the loam tint by design.
    const tint = unpackTint(MATERIALS[m === MAT.MOSS && (key & 7) !== 0 ? MAT.LOAM : m].tint);
    const s = stats(t), label = name + ' v' + (key & 7);
    ok(label + ' paints finite 0..1 pixels with brushwork variance', s.finite && s.sd > 0.02, 'sd ' + s.sd.toFixed(3));
    ok(label + ' takes its hue from MATERIALS.tint', dominant(s.mean) === dominant(tint), s.mean.slice(0, 3).map((v) => v.toFixed(2)).join());
    if (m === MAT.TIDEWATER) ok(label + ' is translucent with more opaque light strokes', s.minA > 0.5 && s.minA < 0.85 && s.maxA > 0.85 && s.mean[3] < 0.95);
    else ok(label + ' is opaque', s.minA >= 0.999);
    const rows = pairSteps(t, true), cols = pairSteps(t, false);
    const med = (v) => [...v].sort((a, b) => a - b)[v.length >> 1];
    const colOk = cols[cols.length - 1] <= 4 * med(cols) + 0.005, rowOk = rows[rows.length - 1] <= 4 * med(rows) + 0.005;
    if (m === MAT.MOSS && (key & 7) === 1) ok(label + ' wraps seamlessly left to right', colOk);
    else ok(label + ' wraps seamlessly in both axes', colOk && rowOk, 'wrap/median cols ' + (cols[cols.length - 1] / med(cols)).toFixed(2) + ' rows ' + (rows[rows.length - 1] / med(rows)).toFixed(2));
  }
}
ok('painting is deterministic', same(paintVariant(MAT.LOAM, 0).data, paintVariant(MAT.LOAM, 0).data) && same(paintVariant(MAT.MOSS, 1).data, paintFaceTile(MAT.MOSS, FACE.PX).data));
ok('moss sides share one tile and differ from the top and the underside', paintFaceTile(MAT.MOSS, FACE.PX, cache) === paintFaceTile(MAT.MOSS, FACE.NZ, cache)
  && !same(paintFaceTile(MAT.MOSS, FACE.PY, cache).data, paintFaceTile(MAT.MOSS, FACE.PX, cache).data) && !same(paintFaceTile(MAT.MOSS, FACE.NY, cache).data, paintFaceTile(MAT.MOSS, FACE.PX, cache).data));
ok('emberwood end grain differs from its bark', !same(paintFaceTile(MAT.EMBERWOOD, FACE.PY, cache).data, paintFaceTile(MAT.EMBERWOOD, FACE.PX, cache).data) && paintFaceTile(MAT.EMBERWOOD, FACE.PY, cache) === paintFaceTile(MAT.EMBERWOOD, FACE.NY, cache));
ok('loam uses one tile on every face', faces.every((f) => paintFaceTile(MAT.LOAM, f, cache) === paintFaceTile(MAT.LOAM, FACE.PX, cache)));
ok('materials paint differently from each other', new Set([...cache.values()].map((t) => stats(t).mean.map((v) => v.toFixed(3)).join())).size === cache.size);
ok('void and unknown ids paint clear tiles', paintVariant(MAT.VOID, 0).data.every((v) => v === 0) && paintVariant(42, 0).data.every((v) => v === 0));

/** Summed RGB over a horizontal band of rows. */
const band = (t, y0, y1) => { const m = [0, 0, 0]; for (let y = y0; y < y1; y++) for (let x = 0; x < 64; x++) { const p = t.at(x, y); m[0] += p[0]; m[1] += p[1]; m[2] += p[2]; } return m; };
const mossSide = paintFaceTile(MAT.MOSS, FACE.PX, cache);
const cap = band(mossSide, 0, 6), soil = band(mossSide, 40, 64);
ok('moss side hangs a green cap over brown loam', cap[1] > cap[0] && soil[0] > soil[1]);
const mossTop = paintFaceTile(MAT.MOSS, FACE.PY, cache), topM = band(mossTop, 0, 64);
ok('moss top is green throughout', topM[1] > topM[0] * 1.2 && topM[1] > topM[2] * 1.5);
const canopy = paintFaceTile(MAT.CANOPY, FACE.PY, cache);
let skyPx = 0, lumenWhite = 0;
for (let i = 0; i < canopy.data.length; i += 4) if (canopy.data[i + 2] > 0.75 && canopy.data[i] > 0.65) skyPx += 1;
const lumen = paintFaceTile(MAT.LUMEN, FACE.PY, cache);
for (let i = 0; i < lumen.data.length; i += 4) if (Math.min(lumen.data[i], lumen.data[i + 1], lumen.data[i + 2]) > 0.7) lumenWhite += 1;
ok('canopy shows sky through its gaps', skyPx > 20, skyPx + ' sky pixels');
ok('lumen carries bright vein cores on a darker ground', lumenWhite > 40 && stats(lumen).lum < 0.6, lumenWhite + ' core pixels');
ok('palesand is the brightest tile and deepstone is dim', stats(paintFaceTile(MAT.PALESAND, FACE.PY, cache)).lum > 0.6 && stats(paintFaceTile(MAT.DEEPSTONE, FACE.PY, cache)).lum < 0.4);
const bark = paintFaceTile(MAT.EMBERWOOD, FACE.PX, cache), rowsB = pairSteps(bark, true), colsB = pairSteps(bark, false);
ok('bark grain runs vertically (columns vary more than rows)', colsB.reduce((a, b) => a + b) > 2 * rowsB.reduce((a, b) => a + b));
const chalkSide = paintFaceTile(MAT.CHALKRIB, FACE.PX, cache), rowsC = pairSteps(chalkSide, true), colsC = pairSteps(chalkSide, false);
ok('chalkrib bands run horizontally on its sides', rowsC.reduce((a, b) => a + b) > 1.5 * colsC.reduce((a, b) => a + b));
const packedTop = paintFaceTile(MAT.PACKEDEARTH, FACE.PY, cache), packedSide = paintFaceTile(MAT.PACKEDEARTH, FACE.PX, cache);
ok('packed earth wears wheel ruts only on its surface', !same(packedTop.data, packedSide.data) && stats(packedTop).lum < stats(packedSide).lum);

console.log('');
console.log(`${pass} passed, ${fail} failed`);
process.exit(fail === 0 ? 0 : 1);
