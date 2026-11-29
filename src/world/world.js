/**
 * @file The Lumenwild world: a sparse map of chunks keyed by chunk coordinate,
 * plus world-space cell access, streaming around the player, pruning, and
 * save/load. Holds no GPU resources of its own — it disposes the chunks it owns.
 * @module world/world
 */

import { CHUNK_X, CHUNK_Y, CHUNK_Z, MAT, DEFAULT_SEED } from '../core/constants.js';
import { Chunk } from './chunk.js';
import { generateChunk } from './generator.js';
import { ChunkKeyCache } from './chunkKeyCache.js';

/**
 * Wraps a world coordinate into a chunk-local coordinate, negatives included.
 * @param {number} n World coordinate on one axis.
 * @param {number} m Chunk size on that axis.
 * @returns {number} Local coordinate in 0..m-1.
 */
const wrapLocal = (n, m) => ((n % m) + m) % m;

/**
 * Detaches a chunk mesh from whatever group holds it so the scene graph does
 * not keep an emptied husk after {@link Chunk#dispose}.
 * @param {Chunk} chunk Chunk whose mesh should leave its parent.
 * @returns {void}
 */
const detachMesh = (chunk) => {
  const mesh = chunk.mesh;
  if (mesh && mesh.parent) mesh.parent.remove(mesh);
};

/**
 * A streaming voxel world.
 *
 * Chunks are created lazily and generated on demand by {@link World#ensureAround}.
 * All public cell accessors take **world** coordinates; conversion to chunk and
 * local coordinates happens here so callers never repeat the wrapping maths.
 */
export class World {
  /** @type {ChunkKeyCache} Memoised `"cx,cz"` strings, so lookups never allocate. */
  #keys = new ChunkKeyCache();

  /**
   * @param {number} [seed=DEFAULT_SEED] Seed driving every deterministic
   *   generation pass for this world.
   */
  constructor(seed = DEFAULT_SEED) {
    /** @type {number} Deterministic world seed. */
    this.seed = Number.isFinite(seed) ? seed : DEFAULT_SEED;
    /** @type {Map<string, Chunk>} Resident chunks, keyed by {@link World#chunkKey}. */
    this.chunks = new Map();
  }

  /**
   * Builds the Map key for a chunk coordinate.
   *
   * The string is memoised per coordinate pair: the mesher routes thousands of
   * neighbour probes per chunk through {@link World#getBlock}, and concatenating
   * a fresh key for each would allocate throughout the render loop.
   * @param {number} cx Chunk X.
   * @param {number} cz Chunk Z.
   * @returns {string} Key of the form `"cx,cz"`.
   */
  chunkKey(cx, cz) {
    return this.#keys.key(cx, cz);
  }

  /**
   * Looks a chunk up, optionally allocating an empty one.
   * @param {number} cx Chunk X.
   * @param {number} cz Chunk Z.
   * @param {boolean} [create=false] Allocate an empty chunk when missing.
   * @returns {Chunk|null} The chunk, or `null` when absent and not created.
   */
  getChunk(cx, cz, create = false) {
    const key = this.chunkKey(cx, cz);
    let chunk = this.chunks.get(key);
    if (chunk === undefined) {
      if (!create) return null;
      chunk = new Chunk(cx, cz);
      this.chunks.set(key, chunk);
    }
    return chunk;
  }

  /**
   * Reads a cell in world coordinates.
   * @param {number} x World X.
   * @param {number} y World Y.
   * @param {number} z World Z.
   * @returns {number} Material id, or `MAT.VOID` outside the loaded world.
   */
  getBlock(x, y, z) {
    const wy = Math.floor(y);
    if (wy < 0 || wy >= CHUNK_Y) return MAT.VOID;
    const wx = Math.floor(x);
    const wz = Math.floor(z);
    const chunk = this.getChunk(Math.floor(wx / CHUNK_X), Math.floor(wz / CHUNK_Z), false);
    if (chunk === null) return MAT.VOID;
    return chunk.get(wrapLocal(wx, CHUNK_X), wy, wrapLocal(wz, CHUNK_Z));
  }

  /**
   * Writes a cell in world coordinates, allocating the owning chunk if needed.
   *
   * Border writes also dirty the touched neighbours — including the diagonal
   * neighbour on a corner cell — because their culled faces and baked ambient
   * occlusion both depend on this cell.
   * @param {number} x World X.
   * @param {number} y World Y.
   * @param {number} z World Z.
   * @param {number} id Material id to store.
   * @returns {boolean} True when the cell actually changed.
   */
  setBlock(x, y, z, id) {
    const wy = Math.floor(y);
    if (wy < 0 || wy >= CHUNK_Y) return false;
    const wx = Math.floor(x);
    const wz = Math.floor(z);
    const cx = Math.floor(wx / CHUNK_X);
    const cz = Math.floor(wz / CHUNK_Z);
    const lx = wrapLocal(wx, CHUNK_X);
    const lz = wrapLocal(wz, CHUNK_Z);
    const chunk = this.getChunk(cx, cz, true);
    if (chunk.get(lx, wy, lz) === id) return false;

    chunk.set(lx, wy, lz, id);

    const atNegX = lx === 0;
    const atPosX = lx === CHUNK_X - 1;
    const atNegZ = lz === 0;
    const atPosZ = lz === CHUNK_Z - 1;
    if (atNegX) this.#touch(cx - 1, cz);
    if (atPosX) this.#touch(cx + 1, cz);
    if (atNegZ) this.#touch(cx, cz - 1);
    if (atPosZ) this.#touch(cx, cz + 1);
    if (atNegX && atNegZ) this.#touch(cx - 1, cz - 1);
    if (atNegX && atPosZ) this.#touch(cx - 1, cz + 1);
    if (atPosX && atNegZ) this.#touch(cx + 1, cz - 1);
    if (atPosX && atPosZ) this.#touch(cx + 1, cz + 1);
    return true;
  }

  /**
   * Flags a resident chunk for remeshing. Absent chunks are ignored: they will
   * mesh from scratch whenever they are generated.
   * @param {number} cx Chunk X.
   * @param {number} cz Chunk Z.
   * @returns {void}
   */
  #touch(cx, cz) {
    const chunk = this.chunks.get(this.chunkKey(cx, cz));
    if (chunk !== undefined) chunk.dirty = true;
  }

  /**
   * Flags the eight chunks surrounding a freshly generated one. Their meshes
   * were built while this chunk was empty, so they culled nothing against it and
   * baked their border ambient occlusion from `MAT.VOID` — diagonals included,
   * because the mesher's AO corner probe reads across both borders at once.
   * @param {number} cx Chunk X of the fresh chunk.
   * @param {number} cz Chunk Z of the fresh chunk.
   * @returns {void}
   */
  #touchNeighbours(cx, cz) {
    this.#touch(cx - 1, cz);
    this.#touch(cx + 1, cz);
    this.#touch(cx, cz - 1);
    this.#touch(cx, cz + 1);
    this.#touch(cx - 1, cz - 1);
    this.#touch(cx - 1, cz + 1);
    this.#touch(cx + 1, cz - 1);
    this.#touch(cx + 1, cz + 1);
  }

  /**
   * Guarantees every chunk within `radius` chunks of a world position exists and
   * has been generated. Chunks are visited nearest first so the ground under the
   * player fills in before the horizon does. Every new chunk also dirties its
   * resident neighbours so the frontier remeshes against solid ground.
   * @param {number} x World X of the centre.
   * @param {number} z World Z of the centre.
   * @param {number} radius Radius in chunks.
   * @returns {Chunk[]} Chunks generated by this call, nearest first. Empty when
   *   everything in range was already resident.
   */
  ensureAround(x, z, radius) {
    const ccx = Math.floor(Math.floor(x) / CHUNK_X);
    const ccz = Math.floor(Math.floor(z) / CHUNK_Z);
    const r = Math.max(0, Math.floor(radius));
    const rSq = r * r;
    const fresh = [];

    for (let ring = 0; ring <= r; ring++) {
      for (let dz = -ring; dz <= ring; dz++) {
        const az = dz < 0 ? -dz : dz;
        for (let dx = -ring; dx <= ring; dx++) {
          const ax = dx < 0 ? -dx : dx;
          if ((ax > az ? ax : az) !== ring) continue;
          if (dx * dx + dz * dz > rSq) continue;
          const chunk = this.getChunk(ccx + dx, ccz + dz, true);
          if (chunk.generated) continue;
          generateChunk(chunk, this.seed);
          chunk.generated = true;
          chunk.dirty = true;
          this.#touchNeighbours(ccx + dx, ccz + dz);
          fresh.push(chunk);
        }
      }
    }
    return fresh;
  }

  /**
   * Disposes and drops every chunk further than `radius` chunks from a world
   * position, keeping resident memory bounded while the player walks.
   * @param {number} x World X of the centre.
   * @param {number} z World Z of the centre.
   * @param {number} radius Radius in chunks to keep.
   * @returns {number} How many chunks were dropped.
   */
  prune(x, z, radius) {
    const ccx = Math.floor(Math.floor(x) / CHUNK_X);
    const ccz = Math.floor(Math.floor(z) / CHUNK_Z);
    const r = Math.max(0, Math.floor(radius));
    const rSq = r * r;
    let dropped = 0;

    for (const [key, chunk] of this.chunks) {
      const dx = chunk.cx - ccx;
      const dz = chunk.cz - ccz;
      if (dx * dx + dz * dz <= rSq) continue;
      detachMesh(chunk);
      chunk.dispose();
      this.chunks.delete(key);
      dropped++;
    }
    return dropped;
  }

  /**
   * Snapshots the world as a plain, JSON-safe object.
   * @returns {{ seed: number, chunks: Array<Object> }} Serialized world.
   */
  serialize() {
    const chunks = [];
    for (const chunk of this.chunks.values()) {
      if (chunk.generated) chunks.push(chunk.serialize());
    }
    return { seed: this.seed, chunks };
  }

  /**
   * Rebuilds a world from {@link World#serialize} output. Malformed or missing
   * entries are skipped rather than thrown, so a partly corrupt save still loads.
   * @param {Object} obj Serialized world.
   * @returns {World} The restored world.
   */
  static deserialize(obj) {
    const src = obj && typeof obj === 'object' ? obj : {};
    const world = new World(typeof src.seed === 'number' ? src.seed : DEFAULT_SEED);
    const list = Array.isArray(src.chunks) ? src.chunks : [];

    for (let i = 0; i < list.length; i++) {
      const entry = list[i];
      if (!entry || typeof entry !== 'object') continue;
      const chunk = Chunk.deserialize(entry);
      if (!chunk) continue;
      chunk.generated = true;
      chunk.dirty = true;
      world.chunks.set(world.chunkKey(chunk.cx, chunk.cz), chunk);
    }
    return world;
  }

  /**
   * Releases every chunk and the GPU resources they hold. The world is reusable
   * afterwards but empty.
   * @returns {void}
   */
  dispose() {
    for (const chunk of this.chunks.values()) {
      detachMesh(chunk);
      chunk.dispose();
    }
    this.chunks.clear();
  }
}
