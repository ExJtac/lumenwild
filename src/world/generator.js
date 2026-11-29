/**
 * @file Deterministic terrain generation: layered plateaus and ridged valleys
 * under a continent mask, with strata, palesand beaches, tidewater, lumen veins
 * and emberwood groves. Every cell is a pure function of `(seed, x, y, z)`, so
 * chunks generated in any order agree exactly across their shared borders.
 * @module world/generator
 */

import { CHUNK_X, CHUNK_Y, CHUNK_Z, cellIndex, MAT, SEA_LEVEL } from '../core/constants.js';
import { hash2, hash3, valueNoise3, fbm2 } from '../core/rng.js';
import { saltSeed, smoothstep, expand, terrace } from './shaping.js';
import { blendClearing, treePolicy } from './clearing.js';

/** Sea level, in cells, re-exported for callers that only import the generator. */
export { SEA_LEVEL };

/** Per-layer seed salts, so independent noise fields never correlate. */
const SALT_CONTINENT = 0x1a2b3c;
const SALT_PLATEAU = 0x2c5f11;
const SALT_VALLEY = 0x3d77a5;
const SALT_DETAIL = 0x4e19b7;
const SALT_MOISTURE = 0x51c3d9;
const SALT_STRATA = 0x62b087;
const SALT_VEIN = 0x6af2e3;
const SALT_GROVE = 0x7b1d45;
const SALT_TREE = 0x8c93f1;
const SALT_TRUNK = 0x9df061;
const SALT_CROWN = 0xae2c8d;

/** Horizontal frequencies of the terrain layers. */
const CONTINENT_SCALE = 0.0160;
const PLATEAU_SCALE = 0.0240;
const VALLEY_SCALE = 0.0320;
const DETAIL_SCALE = 0.0900;
const MOISTURE_SCALE = 0.0280;
const GROVE_SCALE = 0.0200;

/** Contrast gains: fractal noise clusters near 0.5, so fields are stretched about it. */
const CONTINENT_GAIN = 2.4;
const PLATEAU_GAIN = 1.9;
const VALLEY_GAIN = 2.5;
const MOISTURE_GAIN = 2.0;
const GROVE_GAIN = 2.0;
const DETAIL_GAIN = 14;

/** Vertical shaping, in cells. */
const PLATEAU_STEPS = 5;
const PLATEAU_RELIEF = 26;
const VALLEY_DEPTH = 12;
const OCEAN_FLOOR = SEA_LEVEL - 16;
const SHORE_LEVEL = SEA_LEVEL + 4;
const MIN_HEIGHT = 4;
const MAX_HEIGHT = CHUNK_Y - 26;

/** Beaches hug the waterline; strata thicknesses vary per column. */
const BEACH_BAND = 2;
const BEACH_DEPTH = 3;

/** Lumen veins never reach daylight. */
const LUMEN_CEILING = 46;
const LUMEN_MIN_DEPTH = 3;
const VEIN_SCALE_XZ = 0.105;
const VEIN_SCALE_Y = 0.155;
const VEIN_THRESHOLD = 0.80;
const VEIN_DEPTH_BIAS = 0.07;

/** Emberwood grove tuning. Crowns reach CROWN_RADIUS, so a 3 column margin is safe. */
const TREE_MARGIN = 3;
const TREE_MIN_HASH = 0.62;
const TREE_SPACING = 2;
const GROVE_THRESHOLD = 0.52;
const CROWN_RADIUS = 2;
const CROWN_RAGGED_R2 = 4;
const TREE_HEADROOM = 10;

/** Crown layers as flat `[dy, squaredRadius]` pairs from the top trunk cell. */
const CROWN_LAYERS = Object.freeze([-1, 5, 0, 5, 1, 4, 2, 1]);

/** Reused column scan buffers, so generation allocates nothing per chunk. */
const SCAN_X = CHUNK_X + TREE_MARGIN * 2;
const SCAN_Z = CHUNK_Z + TREE_MARGIN * 2;
const scanHeight = new Int16Array(SCAN_X * SCAN_Z);
const scanCap = new Uint8Array(SCAN_X * SCAN_Z);

/**
 * Continuous terrain elevation, in cells, before clamping and rounding.
 * A continent mask lifts the land off the ocean floor, terraced fbm stacks the
 * plateaus on top, and a ridged term carves narrow valleys back out of them.
 */
function elevation(seed, x, z) {
  const continent = fbm2(saltSeed(seed, SALT_CONTINENT), x * CONTINENT_SCALE, z * CONTINENT_SCALE, 3, 2, 0.5);
  const mask = smoothstep(0.20, 0.56, expand(continent, CONTINENT_GAIN));
  const tiers = fbm2(saltSeed(seed, SALT_PLATEAU), x * PLATEAU_SCALE, z * PLATEAU_SCALE, 5, 2, 0.5);
  const plateau = terrace(expand(tiers, PLATEAU_GAIN), PLATEAU_STEPS);
  const ridgeRaw = fbm2(saltSeed(seed, SALT_VALLEY), x * VALLEY_SCALE, z * VALLEY_SCALE, 4, 2.07, 0.5);
  const ridge = 1 - Math.abs(expand(ridgeRaw, VALLEY_GAIN) * 2 - 1);
  const valley = smoothstep(0.72, 1, ridge);
  const detail = fbm2(saltSeed(seed, SALT_DETAIL), x * DETAIL_SCALE, z * DETAIL_SCALE, 3, 2, 0.5) - 0.5;
  const land = SHORE_LEVEL + plateau * PLATEAU_RELIEF;
  let h = OCEAN_FLOOR + (land - OCEAN_FLOOR) * mask;
  h -= valley * VALLEY_DEPTH * (0.3 + 0.7 * mask);
  h += detail * DETAIL_GAIN * (0.35 + 0.65 * mask);
  return blendClearing(h, x, z);
}

/**
 * Topmost solid terrain cell of a column. Foliage is not counted, so this is
 * the ground a player stands on and the height the strata are measured from.
 * @param {number} seed World seed.
 * @param {number} x World X.
 * @param {number} z World Z.
 * @returns {number} Integer Y of the topmost solid cell.
 */
export function surfaceHeight(seed, x, z) {
  const h = Math.floor(elevation(seed, Math.floor(x), Math.floor(z)));
  return Math.min(MAX_HEIGHT, Math.max(MIN_HEIGHT, h));
}

/** Cap material: palesand at the waterline, moss on damp ground, else loam. */
function capMaterial(seed, x, z, height) {
  if (height >= SEA_LEVEL - BEACH_BAND && height <= SEA_LEVEL + BEACH_BAND) return MAT.PALESAND;
  if (height > SEA_LEVEL + 1) {
    const damp = fbm2(saltSeed(seed, SALT_MOISTURE), x * MOISTURE_SCALE, z * MOISTURE_SCALE, 3, 2, 0.5);
    const moist = expand(damp, MOISTURE_GAIN);
    return moist > 0.47 ? MAT.MOSS : MAT.LOAM;
  }
  return MAT.LOAM;
}

/** True when a buried stone cell belongs to a lumen vein. */
function isVein(seed, x, y, z) {
  if (y >= LUMEN_CEILING || y <= 1) return false;
  const n = valueNoise3(saltSeed(seed, SALT_VEIN), x * VEIN_SCALE_XZ, y * VEIN_SCALE_Y, z * VEIN_SCALE_XZ);
  return n > VEIN_THRESHOLD + VEIN_DEPTH_BIAS * (y / LUMEN_CEILING);
}

/** Fills one in-chunk column with strata, lumen veins and tidewater. */
function fillColumn(cells, seed, lx, lz, wx, wz, height, cap) {
  const soil = hash2(saltSeed(seed, SALT_STRATA), wx, wz);
  const loamDepth = 2 + Math.floor(soil * 3);
  const chalkDepth = loamDepth + 3 + Math.floor(soil * 5);
  const top = Math.min(height, CHUNK_Y - 1);
  for (let y = 0; y <= top; y++) {
    const depth = height - y;
    let id;
    if (y === 0) {
      id = MAT.DEEPSTONE;
    } else if (depth === 0) {
      id = cap;
    } else if (depth <= BEACH_DEPTH && y >= SEA_LEVEL - BEACH_BAND && y <= SEA_LEVEL + BEACH_BAND) {
      id = MAT.PALESAND;
    } else if (depth <= loamDepth) {
      id = MAT.LOAM;
    } else if (depth <= chalkDepth) {
      id = MAT.CHALKRIB;
    } else {
      id = MAT.DEEPSTONE;
    }
    if (depth >= LUMEN_MIN_DEPTH && (id === MAT.DEEPSTONE || id === MAT.CHALKRIB) && isVein(seed, wx, y, wz)) {
      id = MAT.LUMEN;
    }
    cells[cellIndex(lx, y, lz)] = id;
  }
  for (let y = top + 1; y <= SEA_LEVEL && y < CHUNK_Y; y++) {
    cells[cellIndex(lx, y, lz)] = MAT.TIDEWATER;
  }
}

/**
 * Writes one world cell if it lands inside this chunk. Foliage only fills void
 * and tidewater; `force` also lets a trunk claim its own crown cells.
 */
function paint(cells, ox, oz, wx, y, wz, id, force) {
  const lx = wx - ox, lz = wz - oz;
  if (lx < 0 || lx >= CHUNK_X || lz < 0 || lz >= CHUNK_Z) return;
  if (y < 0 || y >= CHUNK_Y) return;
  const i = cellIndex(lx, y, lz);
  const cur = cells[i];
  if (cur !== MAT.VOID && cur !== MAT.TIDEWATER && !(force && cur === MAT.CANOPY)) return;
  cells[i] = id;
}

/**
 * True when a column carries an emberwood trunk: it sits inside a grove and its
 * per-column hash is the strict maximum of its neighbourhood, which spaces
 * trunks apart using nothing but world coordinates.
 */
function isTrunkColumn(seed, x, z) {
  const s = saltSeed(seed, SALT_TREE);
  const h = hash2(s, x, z);
  if (h < TREE_MIN_HASH) return false;
  const policy = treePolicy(x, z);
  if (policy === 'never') return false;
  const grove = expand(fbm2(saltSeed(seed, SALT_GROVE), x * GROVE_SCALE, z * GROVE_SCALE, 3, 2, 0.5), GROVE_GAIN);
  if (policy !== 'ring' && grove < GROVE_THRESHOLD) return false;
  for (let dz = -TREE_SPACING; dz <= TREE_SPACING; dz++) {
    for (let dx = -TREE_SPACING; dx <= TREE_SPACING; dx++) {
      if (dx === 0 && dz === 0) continue;
      if (hash2(s, x + dx, z + dz) >= h) return false;
    }
  }
  return true;
}

/**
 * Carves an emberwood trunk and its ragged canopy crown. Cells outside the
 * chunk are dropped, so a trunk just past the border still leaves the part of
 * its crown that overhangs it.
 */
function plantTree(cells, seed, ox, oz, wx, wz, groundY) {
  const trunkHeight = 4 + Math.floor(hash2(saltSeed(seed, SALT_TRUNK), wx, wz) * 4);
  const topY = groundY + trunkHeight;
  const crownSeed = saltSeed(seed, SALT_CROWN);
  for (let k = 0; k < CROWN_LAYERS.length; k += 2) {
    const y = topY + CROWN_LAYERS[k];
    const r2 = CROWN_LAYERS[k + 1];
    for (let dz = -CROWN_RADIUS; dz <= CROWN_RADIUS; dz++) {
      for (let dx = -CROWN_RADIUS; dx <= CROWN_RADIUS; dx++) {
        const d2 = dx * dx + dz * dz;
        if (d2 > r2) continue;
        if (d2 >= CROWN_RAGGED_R2 && hash3(crownSeed, wx + dx, y, wz + dz) < 0.30) continue;
        paint(cells, ox, oz, wx + dx, y, wz + dz, MAT.CANOPY, false);
      }
    }
  }
  for (let y = groundY + 1; y <= topY; y++) {
    paint(cells, ox, oz, wx, y, wz, MAT.EMBERWOOD, true);
  }
}

/**
 * Generates a chunk in place: strata, beaches, tidewater, lumen veins and
 * emberwood groves. Trees come from a column scan reaching `TREE_MARGIN` cells
 * past every border, so crowns are never clipped at chunk seams.
 * @param {{cx: number, cz: number, cells: Uint8Array, dirty: boolean, generated: boolean}} chunk Chunk to fill.
 * @param {number} seed World seed.
 * @returns {void}
 */
export function generateChunk(chunk, seed) {
  const ox = chunk.cx * CHUNK_X;
  const oz = chunk.cz * CHUNK_Z;
  const cells = chunk.cells;
  cells.fill(MAT.VOID);

  for (let sz = 0; sz < SCAN_Z; sz++) {
    const wz = oz - TREE_MARGIN + sz;
    const lz = sz - TREE_MARGIN;
    const inZ = lz >= 0 && lz < CHUNK_Z;
    for (let sx = 0; sx < SCAN_X; sx++) {
      const wx = ox - TREE_MARGIN + sx;
      const i = sz * SCAN_X + sx;
      const height = surfaceHeight(seed, wx, wz);
      const cap = capMaterial(seed, wx, wz, height);
      scanHeight[i] = height;
      scanCap[i] = cap;
      const lx = sx - TREE_MARGIN;
      if (inZ && lx >= 0 && lx < CHUNK_X) {
        fillColumn(cells, seed, lx, lz, wx, wz, height, cap);
      }
    }
  }

  for (let sz = 0; sz < SCAN_Z; sz++) {
    const wz = oz - TREE_MARGIN + sz;
    for (let sx = 0; sx < SCAN_X; sx++) {
      const i = sz * SCAN_X + sx;
      const cap = scanCap[i];
      if (cap !== MAT.MOSS && cap !== MAT.LOAM) continue;
      const height = scanHeight[i];
      if (height <= SEA_LEVEL || height + TREE_HEADROOM >= CHUNK_Y) continue;
      const wx = ox - TREE_MARGIN + sx;
      if (!isTrunkColumn(seed, wx, wz)) continue;
      plantTree(cells, seed, ox, oz, wx, wz, height);
    }
  }

  chunk.dirty = true;
  chunk.generated = true;
}
