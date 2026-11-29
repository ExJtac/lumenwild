/**
 * @file Fixed-size voxel chunk: flat `Uint8Array` cell storage, bounds-checked
 * local accessors, base64 (de)serialization and GPU-resource disposal.
 * @module world/chunk
 */

import {
  CHUNK_X,
  CHUNK_Y,
  CHUNK_Z,
  CHUNK_VOLUME,
  cellIndex,
  MAT,
} from '../core/constants.js';

/**
 * Bytes fed to `String.fromCharCode` per call. Kept well under the engine
 * argument limit so a full chunk never overflows the call stack.
 * @type {number}
 */
const B64_STRIDE = 0x2000;

/**
 * Encode a byte array as base64 without spreading the whole array at once.
 * @param {Uint8Array} bytes Raw bytes to encode.
 * @returns {string} Base64 text.
 */
function bytesToBase64(bytes) {
  let binary = '';
  for (let i = 0; i < bytes.length; i += B64_STRIDE) {
    const end = Math.min(i + B64_STRIDE, bytes.length);
    binary += String.fromCharCode.apply(null, bytes.subarray(i, end));
  }
  return btoa(binary);
}

/**
 * Decode base64 text back into a byte array.
 * @param {string} text Base64 text produced by {@link bytesToBase64}.
 * @returns {Uint8Array} Decoded bytes, empty when the input is unusable.
 */
function base64ToBytes(text) {
  if (typeof text !== 'string' || text.length === 0) return new Uint8Array(0);
  let binary;
  try {
    binary = atob(text);
  } catch (err) {
    console.error('Chunk: malformed base64 cell payload', err);
    return new Uint8Array(0);
  }
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) out[i] = binary.charCodeAt(i) & 0xff;
  return out;
}

/**
 * Dispose one material and any sibling materials in an array. Textures are owned
 * by the shared atlas, so they are deliberately left alone.
 * @param {Object|Array<Object>|null|undefined} material Material or material list.
 * @returns {void}
 */
function disposeMaterial(material) {
  if (!material) return;
  if (Array.isArray(material)) {
    for (let i = 0; i < material.length; i += 1) disposeMaterial(material[i]);
    return;
  }
  if (typeof material.dispose === 'function') material.dispose();
}

/**
 * Recursively free the geometry and materials held by an object3D subtree.
 * Works for a bare `Mesh` and for a `Group` of meshes alike.
 * @param {Object|null} node Three.js object3D, or null.
 * @returns {void}
 */
function disposeNode(node) {
  if (!node) return;
  const children = node.children;
  if (Array.isArray(children)) {
    for (let i = children.length - 1; i >= 0; i -= 1) disposeNode(children[i]);
    children.length = 0;
  }
  if (node.geometry && typeof node.geometry.dispose === 'function') node.geometry.dispose();
  disposeMaterial(node.material);
  if (node.parent && typeof node.parent.remove === 'function') node.parent.remove(node);
}

/**
 * A single column of the world: `CHUNK_X` by `CHUNK_Y` by `CHUNK_Z` cells of
 * material ids, addressed in LOCAL coordinates.
 */
export class Chunk {
  /**
   * Allocate an empty chunk at the given chunk coordinates.
   * @param {number} cx Chunk X coordinate.
   * @param {number} cz Chunk Z coordinate.
   */
  constructor(cx, cz) {
    /** @type {number} Chunk X coordinate. */
    this.cx = cx | 0;
    /** @type {number} Chunk Z coordinate. */
    this.cz = cz | 0;
    /** @type {Uint8Array} Flat cell storage, indexed by {@link cellIndex}. */
    this.cells = new Uint8Array(CHUNK_VOLUME);
    /** @type {boolean} True when the mesh is stale and must be rebuilt. */
    this.dirty = true;
    /** @type {boolean} True once the generator has filled this chunk. */
    this.generated = false;
    /** @type {Object|null} Built render group or mesh, null until meshed. */
    this.mesh = null;
  }

  /**
   * Read a cell by LOCAL coordinates.
   * @param {number} x Local X, 0..CHUNK_X-1.
   * @param {number} y Local Y, 0..CHUNK_Y-1.
   * @param {number} z Local Z, 0..CHUNK_Z-1.
   * @returns {number} Material id, or `MAT.VOID` when out of range.
   */
  get(x, y, z) {
    if (x < 0 || y < 0 || z < 0 || x >= CHUNK_X || y >= CHUNK_Y || z >= CHUNK_Z) return MAT.VOID;
    return this.cells[cellIndex(x, y, z)];
  }

  /**
   * Write a cell by LOCAL coordinates and mark the chunk dirty.
   * Out-of-range writes are ignored.
   * @param {number} x Local X, 0..CHUNK_X-1.
   * @param {number} y Local Y, 0..CHUNK_Y-1.
   * @param {number} z Local Z, 0..CHUNK_Z-1.
   * @param {number} id Material id to store.
   * @returns {void}
   */
  set(x, y, z, id) {
    if (x < 0 || y < 0 || z < 0 || x >= CHUNK_X || y >= CHUNK_Y || z >= CHUNK_Z) return;
    this.cells[cellIndex(x, y, z)] = id & 0xff;
    this.dirty = true;
  }

  /**
   * Whether every cell in the chunk is `MAT.VOID`.
   * @returns {boolean} True when the chunk holds nothing but void.
   */
  isEmpty() {
    const cells = this.cells;
    for (let i = 0; i < cells.length; i += 1) {
      if (cells[i] !== MAT.VOID) return false;
    }
    return true;
  }

  /**
   * Plain, JSON-safe snapshot of this chunk.
   * @returns {{ cx: number, cz: number, cells: string }} Serialized chunk.
   */
  serialize() {
    return { cx: this.cx, cz: this.cz, cells: bytesToBase64(this.cells) };
  }

  /**
   * Rebuild a chunk from a {@link Chunk#serialize} snapshot.
   * @param {{ cx: number, cz: number, cells: string }} obj Serialized chunk.
   * @returns {Chunk} A fresh chunk holding the decoded cells.
   */
  static deserialize(obj) {
    const source = obj || {};
    const chunk = new Chunk(Number(source.cx) || 0, Number(source.cz) || 0);
    const bytes = base64ToBytes(source.cells);
    const count = Math.min(bytes.length, CHUNK_VOLUME);
    if (count > 0) chunk.cells.set(bytes.subarray(0, count), 0);
    chunk.generated = count === CHUNK_VOLUME;
    chunk.dirty = true;
    return chunk;
  }

  /**
   * Free every GPU resource this chunk owns and drop the mesh reference.
   * Safe to call more than once.
   * @returns {void}
   */
  dispose() {
    disposeNode(this.mesh);
    this.mesh = null;
    this.dirty = true;
  }
}

export default Chunk;
