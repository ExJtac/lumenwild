/**
 * @file Trees and grass drawn over the cell grid without touching it. The world
 * keeps its emberwood trunks and canopy cells (timber is cut cell by cell,
 * regrowth puts cells back, paths treat them as solid, saves are untouched);
 * only the drawing changes. The mesher skips `PROP_HIDDEN` and this module
 * draws, per chunk, a faceted crown over every crowned trunk, a root flare at
 * every grounded trunk base, grass tufts on a seeded third of the moss outside
 * the founding clearing, and an atlas-tiled box for every canopy cell that
 * belongs to no tree (hut roofs, ripe-crop markers), so nothing solid ever goes
 * invisible. A trunk top is emberwood with canopy above (crowned), or with
 * nothing solid above and at least two cells tall (bare), and no emberwood
 * beside it, which keeps walls, pens, planks and posts out. Crowns are found by
 * the generator's own pattern, including trunks up to two cells into the
 * neighbouring chunks, so they never split at a seam. Everything is instanced
 * over one shared shape set; one clock uniform sways crowns and grass.
 * @module render/props
 */

import * as THREE from 'three';
import { CHUNK_X, CHUNK_Y, CHUNK_Z, CHUNK_VOLUME, MAT, cellIndex, isSolid } from '../core/constants.js';
import { hash2 } from '../core/rng.js';
import { CLEARING_RADIUS, CLEARING_BLEND } from '../world/clearing.js';
import {
  BLOBS_PER_TREE, SWAY_PERIOD, buildShapes, crownOf, instanced, makeRoofMaterial, makeSwayMaterial, place, placeCrown,
  placeFlare, placeTuft, roll,
} from './propShapes.js';

/** Material ids the mesher leaves to this module: pass as `options.hidden` to `buildChunkMesh`. @type {Set<number>} */
export const PROP_HIDDEN = new Set([MAT.CANOPY]);
/** Moss tops per grass tuft, at most. @type {number} */
export const GRASS_PER_MOSS = 3;
/** Crown pattern as `[dy, squaredRadius]` from the trunk top, mirroring the generator's `CROWN_LAYERS`. */
const CROWN = Object.freeze([[-1, 5], [0, 5], [1, 4], [2, 1]]);
/** Horizontal reach of a crown in cells, its lowest and highest layer, and the four horizontal neighbours. */
const CROWN_R = 2, CROWN_DY_MIN = -1, CROWN_DY_MAX = 2, SIDES = Object.freeze([[1, 0], [-1, 0], [0, 1], [0, -1]]);
/** A bare trunk shorter than `MIN_BARE_HEIGHT` is a post or a stump; `LAYER` is cells per Y layer; the grass hash salt. */
const MIN_BARE_HEIGHT = 2, LAYER = CHUNK_X * CHUNK_Z, SALT_GRASS = 0xc4d2e7;
/** Crown mask scratch (1 where a cell lies in the pattern of a crowned trunk top) and one unpacked cell coordinate. */
const MASK = new Uint8Array(CHUNK_VOLUME), CELL = [0, 0, 0];
/** Scan scratch, reused between rebuilds so a rebuild allocates only its meshes. */
const SCAN = { trees: [], moss: [], canopy: [], loose: [], tufts: [] };

/** @param {Object} chunk Chunk. @returns {string} Its map key. */
const keyOf = (chunk) => chunk.cx + ',' + chunk.cz;

/** @param {number} i Index from {@link cellIndex}. @returns {number[]} `[lx, y, lz]` in the shared `CELL` scratch. */
const unpack = (i) => { CELL[0] = i % CHUNK_X; CELL[1] = (i / LAYER) | 0; CELL[2] = ((i / CHUNK_X) | 0) % CHUNK_Z; return CELL; };

/**
 * Read a cell by local coords, falling through to the world past the borders.
 * @param {Object} world World. @param {Object} chunk Chunk. @param {number} lx Local X. @param {number} y Y. @param {number} lz Local Z. @returns {number} Material id.
 */
function cellAt(world, chunk, lx, y, lz) {
  if (lx >= 0 && lx < CHUNK_X && y >= 0 && y < CHUNK_Y && lz >= 0 && lz < CHUNK_Z) return chunk.get(lx, y, lz);
  return world.getBlock(chunk.cx * CHUNK_X + lx, y, chunk.cz * CHUNK_Z + lz);
}

/**
 * Whether emberwood touches a cell on any horizontal side: the mark of a wall.
 * @param {Object} world World. @param {Object} chunk Chunk. @param {number} lx Local X. @param {number} y Y. @param {number} lz Local Z. @returns {boolean} Beside wood.
 */
function woodBeside(world, chunk, lx, y, lz) {
  return SIDES.some((s) => cellAt(world, chunk, lx + s[0], y, lz + s[1]) === MAT.EMBERWOOD);
}

/**
 * Mark the crown pattern of a crowned trunk top in `MASK` and, when a tree record is given, measure the canopy found there.
 * @param {Object} world World. @param {Object} chunk Chunk. @param {number} lx Top local X. @param {number} y Top Y. @param {number} lz Top local Z.
 * @param {Object|null} tree Record whose bounds and `leaves` grow, or null to mask only. @returns {void}
 */
function stampCrown(world, chunk, lx, y, lz, tree) {
  for (let k = 0; k < CROWN.length; k++) {
    const cy = y + CROWN[k][0], r2 = CROWN[k][1];
    if (cy < 0 || cy >= CHUNK_Y) continue;
    for (let dz = -CROWN_R; dz <= CROWN_R; dz++) {
      for (let dx = -CROWN_R; dx <= CROWN_R; dx++) {
        if (dx * dx + dz * dz > r2) continue;
        const cx = lx + dx, cz = lz + dz;
        let id;
        if (cx >= 0 && cx < CHUNK_X && cz >= 0 && cz < CHUNK_Z) { const i = cellIndex(cx, cy, cz); MASK[i] = 1; id = chunk.cells[i]; }
        else if (tree) id = world.getBlock(chunk.cx * CHUNK_X + cx, cy, chunk.cz * CHUNK_Z + cz);
        else continue;
        if (!tree || id !== MAT.CANOPY) continue;
        tree.leaves += 1;
        tree.minX = Math.min(tree.minX, cx); tree.maxX = Math.max(tree.maxX, cx);
        tree.minY = Math.min(tree.minY, cy); tree.maxY = Math.max(tree.maxY, cy);
        tree.minZ = Math.min(tree.minZ, cz); tree.maxZ = Math.max(tree.maxZ, cz);
      }
    }
  }
}

/**
 * Judge the top of an emberwood run and record it when it is a tree.
 * @param {Object} world World. @param {Object} chunk Chunk. @param {number} lx Local X. @param {number} y Top Y. @param {number} lz Local Z.
 * @param {number} base Y of the lowest cell in the run. @param {number} above Material above the top. @returns {void}
 */
function noteTrunk(world, chunk, lx, y, lz, base, above) {
  const crowned = above === MAT.CANOPY;
  if (!crowned && (isSolid(above) || y - base + 1 < MIN_BARE_HEIGHT)) return;
  if (woodBeside(world, chunk, lx, y, lz)) return;
  const below = base > 0 ? chunk.cells[cellIndex(lx, base - 1, lz)] : MAT.VOID;
  const tree = { lx, y, lz, base, crowned, grounded: isSolid(below) && below !== MAT.CANOPY, leaves: 0, minX: lx, maxX: lx, minY: y + 1, maxY: y + 1, minZ: lz, maxZ: lz };
  if (crowned) stampCrown(world, chunk, lx, y, lz, tree);
  SCAN.trees.push(tree);
}

/**
 * Mask the crowns of crowned trunk tops up to `CROWN_R` cells outside the chunk, at the heights where it has canopy near its border.
 * @param {Object} world World. @param {Object} chunk Chunk. @param {number} yLo Lowest such canopy. @param {number} yHi Highest. @returns {void}
 */
function stampNeighbours(world, chunk, yLo, yHi) {
  const ox = chunk.cx * CHUNK_X, oz = chunk.cz * CHUNK_Z;
  const y0 = Math.max(0, yLo - CROWN_DY_MAX), y1 = Math.min(CHUNK_Y - 2, yHi - CROWN_DY_MIN);
  for (let lz = -CROWN_R; lz < CHUNK_Z + CROWN_R; lz++) {
    const zIn = lz >= 0 && lz < CHUNK_Z;
    for (let lx = -CROWN_R; lx < CHUNK_X + CROWN_R; lx++) {
      if (zIn && lx >= 0 && lx < CHUNK_X) continue;
      for (let y = y0; y <= y1; y++) {
        if (world.getBlock(ox + lx, y, oz + lz) !== MAT.EMBERWOOD || world.getBlock(ox + lx, y + 1, oz + lz) !== MAT.CANOPY) continue;
        if (!woodBeside(world, chunk, lx, y, lz)) stampCrown(world, chunk, lx, y, lz, null);
      }
    }
  }
}

/**
 * One pass over the chunk: trunk tops, moss tops and canopy cells, then the mask that separates tree canopy from roofs
 * and other loose canopy. Results land in `SCAN`.
 * @param {Object} world World exposing `getBlock`. @param {Object} chunk Chunk exposing `cx`, `cz`, `cells` and `get`. @returns {void}
 */
function scanChunk(world, chunk) {
  const cells = chunk.cells, { trees, moss, canopy, loose } = SCAN;
  trees.length = 0; moss.length = 0; canopy.length = 0; loose.length = 0;
  MASK.fill(0);
  let edgeLo = CHUNK_Y, edgeHi = -1;
  for (let lz = 0; lz < CHUNK_Z; lz++) {
    for (let lx = 0; lx < CHUNK_X; lx++) {
      const edge = lx < CROWN_R || lz < CROWN_R || lx >= CHUNK_X - CROWN_R || lz >= CHUNK_Z - CROWN_R;
      let base = -1;
      for (let y = 0, i = lx + lz * CHUNK_X; y < CHUNK_Y; y++, i += LAYER) {
        const id = cells[i];
        if (id === MAT.EMBERWOOD) {
          if (base < 0) base = y;
          const above = y + 1 < CHUNK_Y ? cells[i + LAYER] : MAT.VOID;
          if (above !== MAT.EMBERWOOD) { noteTrunk(world, chunk, lx, y, lz, base, above); base = -1; }
        } else if (id === MAT.MOSS) {
          if (y + 1 < CHUNK_Y && cells[i + LAYER] === MAT.VOID) moss.push(i);
        } else if (id === MAT.CANOPY) {
          canopy.push(i);
          if (edge) { if (y < edgeLo) edgeLo = y; if (y > edgeHi) edgeHi = y; }
        }
      }
    }
  }
  if (edgeHi >= 0) stampNeighbours(world, chunk, edgeLo, edgeHi);
  for (let k = 0; k < canopy.length; k++) if (MASK[canopy[k]] === 0) loose.push(canopy[k]);
}

/**
 * Choose the moss tops that carry a tuft: a staggered lattice of every third column, never inside the clearing, thinning
 * in over its blend band, capped at one tuft per {@link GRASS_PER_MOSS} moss tops. Chosen indices land in `SCAN.tufts`.
 * @param {Object} chunk Chunk. @param {number} seed World seed. @param {number} clearingRadius Grass-free radius; 0 disables it. @returns {void}
 */
function pickGrass(chunk, seed, clearingRadius) {
  const { moss, tufts } = SCAN, ox = chunk.cx * CHUNK_X, oz = chunk.cz * CHUNK_Z;
  const cap = Math.floor(moss.length / GRASS_PER_MOSS); tufts.length = 0;
  for (let k = 0; k < moss.length && tufts.length < cap; k++) {
    const c = unpack(moss[k]), wx = ox + c[0], wz = oz + c[2];
    if ((((wx + 2 * wz) % 3) + 3) % 3 !== 0) continue;
    if (clearingRadius > 0) {
      const d = Math.hypot(wx + 0.5, wz + 0.5) - clearingRadius;
      if (d < 0) continue;
      const t = d / CLEARING_BLEND;
      if (t < 1 && hash2((seed ^ SALT_GRASS) | 0, wx, wz) > t * t * (3 - 2 * t)) continue;
    }
    tufts.push(moss[k]);
  }
}

/**
 * Build the chunk's group from the current scan.
 * @param {Object} chunk Chunk. @param {number} seed World seed. @param {Object} shapes Shared shapes. @param {THREE.Material} sway Swaying material.
 * @param {THREE.Material} roofMat Roof material. @param {{crowned: number, flares: number}} stats Scan counts.
 * @returns {THREE.Group|null} Group at the chunk origin, or null when there is nothing to draw.
 */
function assemble(chunk, seed, shapes, sway, roofMat, stats) {
  const { trees, tufts, loose } = SCAN, ox = chunk.cx * CHUNK_X, oz = chunk.cz * CHUNK_Z;
  const canopy = instanced(shapes.canopy, sway, stats.crowned * BLOBS_PER_TREE, 'props-canopy');
  const flare = instanced(shapes.flare, sway, stats.flares, 'props-flare');
  const grass = instanced(shapes.grass, sway, tufts.length, 'props-grass');
  const roof = instanced(shapes.roof, roofMat, loose.length, 'props-roof');
  for (let k = 0, c = 0, f = 0; k < trees.length; k++) {
    const t = trees[k], r = roll(seed, ox + t.lx, t.y, oz + t.lz);
    if (t.crowned) { placeCrown(canopy, c, crownOf(t), r); c += BLOBS_PER_TREE; }
    if (t.grounded) { placeFlare(flare, f, t.lx + 0.5, t.base, t.lz + 0.5, r); f += 1; }
  }
  for (let k = 0; k < tufts.length; k++) {
    const c = unpack(tufts[k]);
    placeTuft(grass, k, c[0] + 0.5, c[1] + 1, c[2] + 0.5, roll(seed, ox + c[0], c[1], oz + c[2]));
  }
  for (let k = 0; k < loose.length; k++) {
    const c = unpack(loose[k]);
    place(roof, k, c[0] + 0.5, c[1] + 0.5, c[2] + 0.5, 0, 1, 1, null);
  }
  const group = new THREE.Group();
  for (const mesh of [canopy, flare, grass, roof]) {
    if (!mesh) continue;
    mesh.instanceMatrix.needsUpdate = true; if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    mesh.computeBoundingSphere();
    group.add(mesh);
  }
  if (group.children.length === 0) return null;
  group.name = 'props:' + keyOf(chunk); group.position.set(ox, 0, oz);
  group.matrixAutoUpdate = false; group.updateMatrix();
  return group;
}

/** Per-chunk trees, root flares, grass and loose canopy, drawn over the cells. */
export class Props {
  /**
   * @param {THREE.Scene} scene Scene to draw into.
   * @param {Object} world World exposing `getBlock` and `seed`.
   * @param {Object} [options] Options.
   * @param {Object} [options.atlas] Atlas from `buildAtlas()`, for the loose canopy tiles.
   * @param {number} [options.clearingRadius] Grass-free radius about the origin; defaults to the founding clearing.
   */
  constructor(scene, world, options = {}) {
    this.scene = scene; this.world = world;
    this.seed =world && Number.isFinite(world.seed) ? world.seed | 0 : 0;
    this.clearingRadius = Number.isFinite(options.clearingRadius) ? options.clearingRadius : CLEARING_RADIUS;
    /** Shared sway clock in seconds, wrapped at {@link SWAY_PERIOD}. @type {{value: number}} */
    this.time = { value: 0 };
    this.shapes = buildShapes(options.atlas || null);
    this.swayMaterial = makeSwayMaterial(this.time);
    this.roofMaterial = makeRoofMaterial(options.atlas && options.atlas.texture ? options.atlas.texture : null);
    /** @type {Map<string, {group: THREE.Group|null, stats: Object}>} */
    this.entries = new Map();
  }

  /**
   * Replace the chunk's props from its current cells. Never writes a cell.
   * @param {Object} chunk Chunk exposing `cx`, `cz`, `cells`, `get` and `isEmpty`. @returns {THREE.Group|null} The new group, or null when it draws nothing.
   */
  rebuild(chunk) {
    this.drop(chunk);
    if (!chunk || !chunk.cells || (typeof chunk.isEmpty === 'function' && chunk.isEmpty())) return null;
    scanChunk(this.world, chunk);
    pickGrass(chunk, this.seed, this.clearingRadius);
    const stats = { trees: SCAN.trees.length, crowned: 0, flares: 0, grass: SCAN.tufts.length, loose: SCAN.loose.length, mossTops: SCAN.moss.length };
    for (const t of SCAN.trees) { if (t.crowned) stats.crowned += 1; if (t.grounded) stats.flares += 1; }
    const group = assemble(chunk, this.seed, this.shapes, this.swayMaterial, this.roofMaterial, stats);
    if (group) this.scene.add(group);
    this.entries.set(keyOf(chunk), { group, stats });
    return group;
  }

  /**
   * Remove and free the chunk's props; the shared shapes and materials stay.
   * @param {Object|string} chunk Chunk, or its key. @returns {boolean} True when something was dropped.
   */
  drop(chunk) {
    const key = typeof chunk === 'string' ? chunk : chunk ? keyOf(chunk) : '';
    const entry = this.entries.get(key);
    if (!entry) return false;
    this.entries.delete(key);
    const group = entry.group;
    if (!group) return true;
    if (group.parent) group.parent.remove(group);
    for (const mesh of group.children) mesh.dispose();
    group.clear(); return true;
  }

  /**
   * Drop the props of every chunk the world no longer holds; call after `world.prune`.
   * @returns {number} Entries dropped.
   */
  prune() {
    let n = 0;
    for (const key of Array.from(this.entries.keys())) if (!(this.world.chunks && this.world.chunks.has(key))) n += this.drop(key) ? 1 : 0;
    return n;
  }

  /** @param {Object} chunk Chunk. @returns {THREE.Group|null} Its live group, if any. */
  groupOf(chunk) { return (this.entries.get(keyOf(chunk)) || {}).group || null; }

  /** @param {Object} chunk Chunk. @returns {{trees: number, crowned: number, flares: number, grass: number, loose: number, mossTops: number}|null} Counts from its last rebuild. */
  stats(chunk) { return (this.entries.get(keyOf(chunk)) || {}).stats || null; }

  /** Advance the shared sway clock; the shader does the rest. @param {number} dt Seconds since the last frame. @returns {void} */
  update(dt) { if (Number.isFinite(dt) && dt > 0) this.time.value = (this.time.value + dt) % SWAY_PERIOD; }

  /** Free every group, the shared shapes and both materials. @returns {void} */
  dispose() {
    for (const key of Array.from(this.entries.keys())) this.drop(key);
    for (const key of Object.keys(this.shapes)) this.shapes[key].dispose();
    this.swayMaterial.dispose(); this.roofMaterial.dispose();
  }
}
