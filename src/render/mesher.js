/**
 * @file Turns a chunk's voxel cells into renderable geometry. Faces are culled
 * against their neighbours (across chunk borders, via `world.getBlock`), then
 * written into two non-indexed buffers: one opaque, one liquid. Per-vertex
 * ambient occlusion and `MATERIALS[id].light` are baked into the colour
 * attribute so the scene needs no per-voxel lights.
 * @module render/mesher
 */

import * as THREE from 'three';
import {
  CHUNK_X,
  CHUNK_Y,
  CHUNK_Z,
  FACE_NORMALS,
  MAT,
  MATERIALS,
  MAT_COUNT,
  isLiquid,
  isOpaque,
} from '../core/constants.js';

/** Brightness per ambient-occlusion level, most occluded first. @type {number[]} */
const AO_LEVELS = Object.freeze([0.48, 0.66, 0.84, 1.0]);

/** Directional shade per FACE index, so flat lighting still reads as 3D. @type {number[]} */
const FACE_SHADE = Object.freeze([0.78, 0.72, 1.0, 0.52, 0.9, 0.84]);

/** How far a liquid surface sits below a full cell, in cells. @type {number} */
const LIQUID_DROP = 0.12;

/** Tile rect used when no atlas is supplied. @type {number[]} */
const FULL_TILE = Object.freeze([0, 0, 1, 1]);

/** Opacity of the liquid mesh. @type {number} */
const LIQUID_OPACITY = 0.72;

/**
 * Tangent basis per face: `a` is the normal axis, `s` its sign, `u` and `v` the
 * in-plane axes chosen so `e_u x e_v` points along the face normal. That keeps a
 * single counter-clockwise winding valid for all six faces.
 * @type {ReadonlyArray<{a: number, s: number, u: number, v: number}>}
 */
const FACE_BASIS = Object.freeze(FACE_NORMALS.map((n) => {
  const a = n[0] !== 0 ? 0 : (n[1] !== 0 ? 1 : 2);
  const s = n[a];
  return Object.freeze({
    a,
    s,
    u: s > 0 ? (a + 1) % 3 : (a + 2) % 3,
    v: s > 0 ? (a + 2) % 3 : (a + 1) % 3,
  });
}));

/** Quad corners in (i, j) tangent space; indices 0 and 3 are diagonal. */
const CORNERS = Object.freeze([[0, 0], [1, 0], [0, 1], [1, 1]]);

/** Triangulation across the 0-3 diagonal. @type {number[]} */
const TRIS_DEFAULT = Object.freeze([0, 1, 3, 0, 3, 2]);

/** Triangulation across the 1-2 diagonal, used when AO would smear. @type {number[]} */
const TRIS_FLIPPED = Object.freeze([0, 1, 2, 1, 3, 2]);

/** Reused per-corner scratch, so meshing allocates nothing per face. */
const DU = [0, 0, 0];
const DV = [0, 0, 0];
const CORNER_AO = [0, 0, 0, 0];
const CORNER_LIT = [0, 0, 0, 0];
const CORNER_XYZ = [[0, 0, 0], [0, 0, 0], [0, 0, 0], [0, 0, 0]];
const CORNER_UV = [[0, 0], [0, 0], [0, 0], [0, 0]];

/** Per-atlas cache of tile rects, keyed by `matId * 6 + face`. */
const RECT_CACHE = new WeakMap();

/** Reused vertex buffers, cleared at the start of every build. */
const OPAQUE_BUF = { position: [], normal: [], uv: [], color: [] };
const LIQUID_BUF = { position: [], normal: [], uv: [], color: [] };

/**
 * Empties a vertex buffer without releasing its backing storage.
 * @param {{position: number[], normal: number[], uv: number[], color: number[]}} buf Buffer to clear.
 * @returns {void}
 */
function resetBuffer(buf) {
  buf.position.length = 0; buf.normal.length = 0;
  buf.uv.length = 0; buf.color.length = 0;
}

/**
 * Reads a cell by LOCAL chunk coords, falling through to the world (and so to
 * neighbouring chunks) when the coords leave this chunk.
 * @param {Object} world World providing `getBlock(x, y, z)`.
 * @param {Object} chunk Chunk being meshed.
 * @param {number} lx Local X.
 * @param {number} ly Local Y.
 * @param {number} lz Local Z.
 * @returns {number} Material id, `MAT.VOID` outside the world.
 */
function cellAt(world, chunk, lx, ly, lz) {
  if (lx >= 0 && lx < CHUNK_X && ly >= 0 && ly < CHUNK_Y && lz >= 0 && lz < CHUNK_Z) {
    return chunk.get(lx, ly, lz);
  }
  return world.getBlock(chunk.cx * CHUNK_X + lx, ly, chunk.cz * CHUNK_Z + lz);
}

/**
 * Looks up the atlas rect for one material face, memoised per atlas so the
 * mesher never allocates a rect array while walking a chunk.
 * @param {Object|null} atlas Atlas exposing `uvFor(matId, face)`.
 * @param {number} id Material id.
 * @param {number} face FACE value.
 * @returns {number[]} `[u0, v0, u1, v1]`.
 */
function tileRect(atlas, id, face) {
  if (!atlas || typeof atlas.uvFor !== 'function') return FULL_TILE;
  let table = RECT_CACHE.get(atlas);
  if (!table) {
    table = new Array(MAT_COUNT * 6).fill(null);
    RECT_CACHE.set(atlas, table);
  }
  const key = id * 6 + face;
  let rect = table[key];
  if (!rect) {
    rect = atlas.uvFor(id, face) || FULL_TILE;
    table[key] = rect;
  }
  return rect;
}

/**
 * Classic three-neighbour ambient occlusion test.
 * @param {number} side1 1 when the first edge neighbour occludes.
 * @param {number} side2 1 when the second edge neighbour occludes.
 * @param {number} corner 1 when the diagonal neighbour occludes.
 * @returns {number} Occlusion level 0 (darkest) to 3 (open).
 */
function vertexAo(side1, side2, corner) {
  if (side1 === 1 && side2 === 1) return 0;
  return 3 - (side1 + side2 + corner);
}

/**
 * Appends one voxel face to a vertex buffer, with AO, baked light and the
 * AO-driven diagonal flip that removes the anisotropy artifact.
 * @param {Object} buf Target vertex buffer.
 * @param {Object} world World, for neighbour lookups.
 * @param {Object} chunk Chunk being meshed.
 * @param {number} lx Local X of the cell.
 * @param {number} ly Local Y of the cell.
 * @param {number} lz Local Z of the cell.
 * @param {number} face FACE value.
 * @param {number} id Material id of the cell.
 * @param {number[]} rect Atlas rect for this material and face.
 * @param {number} drop Height removed from the cell top, for liquid surfaces.
 * @returns {void}
 */
function emitFace(buf, world, chunk, lx, ly, lz, face, id, rect, drop) {
  const basis = FACE_BASIS[face];
  const n = FACE_NORMALS[face];
  const ax = lx + n[0];
  const ay = ly + n[1];
  const az = lz + n[2];
  const shade = FACE_SHADE[face];
  const light = MATERIALS[id].light;
  for (let k = 0; k < 4; k++) {
    const i = CORNERS[k][0];
    const j = CORNERS[k][1];
    DU[0] = 0; DU[1] = 0; DU[2] = 0; DU[basis.u] = i ? 1 : -1;
    DV[0] = 0; DV[1] = 0; DV[2] = 0; DV[basis.v] = j ? 1 : -1;
    const s1 = isOpaque(cellAt(world, chunk, ax + DU[0], ay + DU[1], az + DU[2])) ? 1 : 0;
    const s2 = isOpaque(cellAt(world, chunk, ax + DV[0], ay + DV[1], az + DV[2])) ? 1 : 0;
    const c = isOpaque(cellAt(
      world, chunk, ax + DU[0] + DV[0], ay + DU[1] + DV[1], az + DU[2] + DV[2],
    )) ? 1 : 0;
    CORNER_AO[k] = vertexAo(s1, s2, c);
    const lit = shade * AO_LEVELS[CORNER_AO[k]];
    CORNER_LIT[k] = lit + (1 - lit) * light;
    const p = CORNER_XYZ[k];
    p[0] = lx; p[1] = ly; p[2] = lz;
    p[basis.a] += basis.s > 0 ? 1 : 0;
    p[basis.u] += i;
    p[basis.v] += j;
    if (drop > 0 && p[1] - ly === 1) p[1] -= drop;
    const tu = basis.a === 0 ? p[2] - lz : p[0] - lx;
    const tv = basis.a === 1 ? p[2] - lz : p[1] - ly;
    CORNER_UV[k][0] = rect[0] + tu * (rect[2] - rect[0]);
    CORNER_UV[k][1] = rect[1] + tv * (rect[3] - rect[1]);
  }
  const flip = CORNER_AO[0] + CORNER_AO[3] < CORNER_AO[1] + CORNER_AO[2];
  const tris = flip ? TRIS_FLIPPED : TRIS_DEFAULT;
  for (let t = 0; t < 6; t++) {
    const k = tris[t];
    const p = CORNER_XYZ[k];
    buf.position.push(p[0], p[1], p[2]);
    buf.normal.push(n[0], n[1], n[2]);
    buf.uv.push(CORNER_UV[k][0], CORNER_UV[k][1]);
    const v = CORNER_LIT[k];
    buf.color.push(v, v, v);
  }
}

/**
 * Builds one mesh from a filled vertex buffer.
 * @param {Object} buf Vertex buffer.
 * @param {THREE.Texture|null} map Atlas texture.
 * @param {boolean} liquid Whether this is the transparent liquid pass.
 * @returns {THREE.Mesh|null} Mesh, or null when the buffer is empty.
 */
function makeMesh(buf, map, liquid) {
  if (buf.position.length === 0) return null;
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(buf.position, 3));
  geometry.setAttribute('normal', new THREE.Float32BufferAttribute(buf.normal, 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(buf.uv, 2));
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(buf.color, 3));
  geometry.computeBoundingSphere();
  const material = new THREE.MeshLambertMaterial({
    map,
    vertexColors: true,
    transparent: liquid,
    opacity: liquid ? LIQUID_OPACITY : 1,
    depthWrite: !liquid,
    side: liquid ? THREE.DoubleSide : THREE.FrontSide,
  });
  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = liquid ? 'liquid' : 'opaque';
  mesh.castShadow = false;
  mesh.receiveShadow = false;
  if (liquid) mesh.renderOrder = 1;
  return mesh;
}

/**
 * Releases every geometry and material held by a chunk group. Attached to the
 * returned group so callers can free GPU memory without walking it themselves.
 * The shared atlas texture is deliberately left alone.
 * @this {THREE.Group}
 * @returns {void}
 */
function disposeGroup() {
  for (let i = 0; i < this.children.length; i++) {
    const child = this.children[i];
    if (child.geometry) child.geometry.dispose();
    if (child.material) child.material.dispose();
  }
  this.clear();
}

/**
 * Meshes one chunk into a group holding an opaque mesh and, when liquid faces
 * exist, a transparent one. Faces are culled against neighbouring cells in this
 * chunk and in adjacent chunks, so borders stay seamless.
 * @param {Object} world World exposing `getBlock(x, y, z)`.
 * @param {Object} chunk Chunk to mesh; must expose `cx`, `cz` and `get`.
 * @param {Object} atlas Atlas from `buildAtlas()`, with `texture` and `uvFor`.
 * @param {Object} [options] Optional switches; omit for the plain mesh.
 * @param {Set<number>} [options.hidden] Material ids whose faces are never emitted. The cells stay
 *   in place for culling and ambient occlusion, so this suits non-opaque materials drawn by
 *   another module (see `render/props`, which draws `MAT.CANOPY`).
 * @returns {THREE.Group|null} Group at the chunk origin, or null when no faces.
 */
export function buildChunkMesh(world, chunk, atlas, options = {}) {
  if (!world || !chunk || typeof chunk.get !== 'function') return null;
  if (typeof chunk.isEmpty === 'function' && chunk.isEmpty()) return null;
  const hidden = options && options.hidden && typeof options.hidden.has === 'function' ? options.hidden : null;
  resetBuffer(OPAQUE_BUF);
  resetBuffer(LIQUID_BUF);
  for (let y = 0; y < CHUNK_Y; y++) {
    for (let z = 0; z < CHUNK_Z; z++) {
      for (let x = 0; x < CHUNK_X; x++) {
        const id = chunk.get(x, y, z);
        if (id === MAT.VOID || (hidden !== null && hidden.has(id))) continue;
        const liquid = isLiquid(id);
        const buf = liquid ? LIQUID_BUF : OPAQUE_BUF;
        const drop = liquid && !isLiquid(cellAt(world, chunk, x, y + 1, z)) ? LIQUID_DROP : 0;
        for (let face = 0; face < 6; face++) {
          const n = FACE_NORMALS[face];
          const neighbour = cellAt(world, chunk, x + n[0], y + n[1], z + n[2]);
          if (neighbour === id || isOpaque(neighbour)) continue;
          emitFace(buf, world, chunk, x, y, z, face, id, tileRect(atlas, id, face), drop);
        }
      }
    }
  }
  const map = atlas && atlas.texture ? atlas.texture : null;
  const opaqueMesh = makeMesh(OPAQUE_BUF, map, false);
  const liquidMesh = makeMesh(LIQUID_BUF, map, true);
  if (!opaqueMesh && !liquidMesh) return null;
  const group = new THREE.Group();
  group.name = 'chunk:' + chunk.cx + ',' + chunk.cz;
  if (opaqueMesh) group.add(opaqueMesh);
  if (liquidMesh) group.add(liquidMesh);
  group.position.set(chunk.cx * CHUNK_X, 0, chunk.cz * CHUNK_Z);
  group.matrixAutoUpdate = false;
  group.updateMatrix();
  group.dispose = disposeGroup;
  return group;
}
