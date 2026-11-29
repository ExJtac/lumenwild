/**
 * @file Sparse chunk-edit maps: diffing live chunks against the generator, and
 * keeping edits alive across a prune.
 *
 * A pruned chunk regenerates pristine. Before `World#prune` drops it, its diff
 * is stashed here by chunk key; when `World#ensureAround` brings the chunk back
 * the stash is replayed onto it, so a broken cell stays broken and a built wall
 * stays built without a reload. The stash is primed from the save on load and
 * folded into the next save, so nothing is lost in either direction.
 *
 * Split out of `persistence.js` to keep that file under its line budget.
 *
 * @module systems/edit-diff
 */

import { Chunk } from '../world/chunk.js';
import { generateChunk } from '../world/generator.js';
import { mergeEditMaps } from './edit-merge.js';
import { CHUNK_VOLUME, MAT_COUNT, CHUNK_X, CHUNK_Z } from '../core/constants.js';

/** Chunk keys are `cx + ',' + cz`; the bound also rejects `__proto__`. @type {RegExp} */
export const CHUNK_KEY_RE = /^-?\d{1,7},-?\d{1,7}$/;
/** Reused baseline chunk: diffing allocates nothing but the sparse edit list. @type {Chunk|null} */
let scratchChunk = null;
/** Edits of chunks not currently resident, by chunk key. @type {Object<string, Array<{ i: number, id: number }>>} */
const stash = {};

/**
 * Regenerate the shared baseline chunk in place.
 * @param {number} cx Chunk X. @param {number} cz Chunk Z. @param {number} seed Seed.
 * @returns {Chunk} The reused baseline, freshly generated.
 */
function baselineFor(cx, cz, seed) {
  if (scratchChunk === null) scratchChunk = new Chunk(cx, cz);
  scratchChunk.cx = cx | 0;
  scratchChunk.cz = cz | 0;
  scratchChunk.cells.fill(0);
  scratchChunk.generated = false;
  scratchChunk.mesh = null;
  generateChunk(scratchChunk, seed);
  return scratchChunk;
}

/**
 * Sparse difference between a live chunk and its generated baseline.
 * @param {Chunk} chunk Resident chunk. @param {number} seed World seed.
 * @returns {Array<{ i: number, id: number }>} Changed cells, empty when untouched.
 */
export function diffChunk(chunk, seed) {
  const edits = [];
  const live = chunk.cells;
  if (!live || live.length === 0) return edits;
  const base = baselineFor(chunk.cx, chunk.cz, seed).cells;
  const count = Math.min(live.length, base.length, CHUNK_VOLUME);
  for (let i = 0; i < count; i += 1) if (live[i] !== base[i]) edits.push({ i, id: live[i] });
  return edits;
}

/**
 * Diff every resident chunk of a world.
 * @param {Object} world World holding a `chunks` Map. @param {number} seed World seed.
 * @returns {Object<string, Array<{ i: number, id: number }>>} Edits by chunk key.
 */
export function collectEdits(world, seed) {
  const edits = {};
  const chunks = world && world.chunks;
  if (!chunks || typeof chunks.forEach !== 'function') return edits;
  chunks.forEach((chunk, key) => {
    if (!chunk || !CHUNK_KEY_RE.test(String(key))) return;
    const list = diffChunk(chunk, seed);
    if (list.length > 0) edits[key] = list;
  });
  return edits;
}

/**
 * Validate a parsed edit map, dropping anything malformed.
 * @param {*} source Parsed `edits` field.
 * @returns {Object<string, Array<{ i: number, id: number }>>} Trustworthy edits.
 */
export function sanitizeEdits(source) {
  const out = {};
  if (!source || typeof source !== 'object') return out;
  for (const key of Object.keys(source)) {
    if (!CHUNK_KEY_RE.test(key)) continue;
    const list = source[key];
    if (!Array.isArray(list) || list.length === 0) continue;
    const clean = [];
    for (let n = 0; n < list.length; n += 1) {
      const entry = list[n];
      if (!entry || typeof entry !== 'object') continue;
      const { i, id } = entry;
      if (!Number.isInteger(i) || i < 0 || i >= CHUNK_VOLUME) continue;
      if (Number.isInteger(id) && id >= 0 && id < MAT_COUNT) clean.push({ i, id });
    }
    if (clean.length > 0) out[key] = clean;
  }
  return out;
}

/**
 * Stash the diff of every chunk `World#prune` is about to drop. Mirrors the
 * prune metric exactly. Call immediately before `world.prune(x, z, radius)`.
 * @param {Object} world The world. @param {number} x World X. @param {number} z World Z.
 * @param {number} radius Radius in chunks that will be kept. @param {number} seed World seed.
 * @returns {number} How many chunks had edits stashed.
 */
export function stashPruned(world, x, z, radius, seed) {
  const chunks = world && world.chunks;
  if (!chunks || typeof chunks.forEach !== 'function') return 0;
  const ccx = Math.floor(Math.floor(x) / CHUNK_X);
  const ccz = Math.floor(Math.floor(z) / CHUNK_Z);
  const r = Math.max(0, Math.floor(radius));
  const rSq = r * r;
  let kept = 0;
  chunks.forEach((chunk, key) => {
    if (!chunk || !chunk.generated) return;
    const dx = chunk.cx - ccx;
    const dz = chunk.cz - ccz;
    if (dx * dx + dz * dz <= rSq) return;
    const list = diffChunk(chunk, seed);
    if (list.length > 0) { stash[key] = list; kept += 1; } else delete stash[key];
  });
  return kept;
}

/**
 * Replay stashed edits onto freshly generated chunks and mark them dirty.
 * @param {Array<Chunk>} fresh Chunks just generated by `World#ensureAround`.
 * @returns {number} How many chunks received edits.
 */
export function replayFresh(fresh) {
  if (!Array.isArray(fresh)) return 0;
  let hit = 0;
  for (const chunk of fresh) {
    if (!chunk || !chunk.cells) continue;
    const list = stash[`${chunk.cx},${chunk.cz}`];
    if (!list) continue;
    for (let n = 0; n < list.length; n += 1) chunk.cells[list[n].i] = list[n].id;
    chunk.dirty = true;
    hit += 1;
  }
  return hit;
}

/**
 * Seed the stash from a loaded save, so chunks first visited later in the
 * session come up with their saved edits. Edits already stashed this session
 * are newer and win.
 * @param {Object<string, Array<{ i: number, id: number }>>} saved Sanitized edits from the save.
 * @returns {void}
 */
export function primeStash(saved) {
  mergeEditMaps(stash, saved);
}

/** @returns {Object<string, Array<{ i: number, id: number }>>} The live stash, for folding into a save. */
export function stashEdits() {
  return stash;
}

/** Drop every stashed edit. Call when the world is reseeded. @returns {void} */
export function clearStash() {
  for (const key of Object.keys(stash)) delete stash[key];
}
