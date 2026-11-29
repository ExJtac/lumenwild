/**
 * @file Session persistence. Saves a *diff*, never the world: each resident chunk
 * is diffed against a freshly generated chunk of the same coordinates and only the
 * differing cells are stored, with seed, player transform, inventory, lumen and sky
 * phase. Loading regenerates from the seed and replays those edits. Every
 * `localStorage` access is guarded, so private mode or a full quota degrades
 * silently rather than breaking the session. Edits of pruned chunks live on in
 * `edit-diff.js` between saves, so nothing is lost mid-session either.
 * @module systems/persistence
 */

import { generateChunk } from '../world/generator.js';
import { mergeEditMaps } from './edit-merge.js';
import { collectEdits, sanitizeEdits, primeStash, stashEdits, clearStash } from './edit-diff.js';
import { SAVE_KEY, VIEW_RADIUS, DEFAULT_SEED } from '../core/constants.js';

export { stashPruned, replayFresh } from './edit-diff.js';

/** Payload format version. Saves from another version are rejected. @type {number} */
const SAVE_VERSION = 1;

/** True for a real, finite number. @param {*} n Candidate. @returns {boolean} Usable. */
function isNum(n) {
  return typeof n === 'number' && Number.isFinite(n);
}

/** Coerce to a finite number. @param {*} n Candidate. @returns {number} `n`, or 0. */
function num(n) {
  return isNum(n) ? n : 0;
}

/** Read the raw save string; never throws. @returns {string|null} Text, or null. */
function readStorage() {
  try {
    if (typeof localStorage === 'undefined') return null;
    return localStorage.getItem(SAVE_KEY);
  } catch (err) {
    return null;
  }
}

/** Write the raw save string; a full quota just fails. @param {string} text Payload. @returns {boolean} Stored. */
function writeStorage(text) {
  try {
    if (typeof localStorage === 'undefined') return false;
    localStorage.setItem(SAVE_KEY, text);
    return true;
  } catch (err) {
    console.warn('Lumenwild: save skipped, storage unavailable or full');
    return false;
  }
}

/**
 * Carry forward saved edits, so a save never discards work done before the
 * player wandered off. Residency is deliberately not consulted: a pruned chunk
 * regenerates pristine, so a chunk that is resident again still diffs clean and
 * its stored edits must survive. Same-seed saves only.
 * @param {Object<string, Array<{ i: number, id: number }>>} edits Fresh edits, mutated.
 * @param {number} seed Current seed.
 * @returns {void}
 */
function mergePrunedEdits(edits, seed) {
  const previous = loadGame();
  if (!previous || previous.seed !== seed) return;
  mergeEditMaps(edits, sanitizeEdits(previous.edits));
}

/**
 * Serialise one part of the settlement layer, when it is present.
 * @param {Object} state Live session.
 * @param {'society'|'council'|'systems'|'town'} part Which part.
 * @returns {Object|undefined} Serialised state, or undefined so JSON omits it.
 */
function layerPart(state, part) {
  const layer = state.settlement;
  const target = layer && layer[part];
  return target && typeof target.serialize === 'function' ? target.serialize() : undefined;
}

/**
 * Build the save payload: a sparse edit list plus scalars and the settlement.
 * Shared by the browser save and the always-on host, which writes it to disk.
 * @param {{ world: Object, player?: Object, inventory?: Object, lumen?: Object, sky?: Object, settlement?: Object }} state Live session; `settlement` is the society layer handle.
 * @returns {Object} The payload; throws when the world cannot be diffed.
 */
export function buildSave(state) {
  const world = state.world;
  const seed = isNum(world.seed) ? world.seed : DEFAULT_SEED;
  const edits = collectEdits(world, seed);
  mergeEditMaps(edits, stashEdits());
  mergePrunedEdits(edits, seed);
  const player = state.player || {};
  const pos = player.position || {};
  const controls = player.controls || {};
  const lumen = state.lumen || {};
  const inventory = state.inventory;
  return {
    v: SAVE_VERSION,
    seed,
    savedAt: Date.now(),
    player: { x: num(pos.x), y: num(pos.y), z: num(pos.z), yaw: num(controls.yaw), pitch: num(controls.pitch) },
    inventory: inventory && typeof inventory.serialize === 'function' ? inventory.serialize() : { counts: {} },
    lumen: { charge: num(lumen.charge), capacity: num(lumen.capacity) },
    sky: { phase: num(state.sky && state.sky.phase) },
    edits,
    // The settlement layer is optional and additive: a save without it still
    // loads, and a session without it writes the same shape as before.
    society: layerPart(state, 'society'),
    council: layerPart(state, 'council'),
    systems: layerPart(state, 'systems'),
    town: layerPart(state, 'town'),
  };
}

/**
 * Snapshot the session into `localStorage`.
 * @param {Object} state Live session, as for {@link buildSave}.
 * @returns {boolean} True when the payload was stored.
 */
export function saveGame(state) {
  if (!state || typeof state !== 'object' || !state.world) return false;
  let text;
  try {
    text = JSON.stringify(buildSave(state));
  } catch (err) {
    console.error('Lumenwild: could not build save payload', err);
    return false;
  }
  return writeStorage(text);
}

/**
 * Structurally validate a parsed payload from any source.
 * @param {*} raw Parsed JSON.
 * @returns {Object|null} The payload, or null when it is not a usable save.
 */
export function validSave(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  if (raw.v !== SAVE_VERSION || !isNum(raw.seed)) return null;
  const p = raw.player;
  if (!p || typeof p !== 'object' || !isNum(p.x) || !isNum(p.y) || !isNum(p.z)) return null;
  return raw;
}

/**
 * Read and structurally validate the stored payload.
 * @returns {Object|null} The parsed save, or null when missing or untrustworthy.
 */
export function loadGame() {
  const text = readStorage();
  if (typeof text !== 'string' || text.length === 0) return null;
  try {
    return validSave(JSON.parse(text));
  } catch (err) {
    console.warn('Lumenwild: stored save is not valid JSON, ignoring it');
    return null;
  }
}

/**
 * Remove the stored save. Never throws.
 * @returns {boolean} True when the slot is now empty.
 */
export function clearSave() {
  try {
    if (typeof localStorage === 'undefined') return false;
    localStorage.removeItem(SAVE_KEY);
    return true;
  } catch (err) {
    return false;
  }
}

/**
 * Rebuild the live session: reseed and clear the world, restore the player, then
 * regenerate and replay the edited chunks.
 * @param {Object} raw Payload from {@link loadGame}.
 * @param {Object} state Live session `{ world, player, inventory, lumen, sky }`.
 * @returns {boolean} True when the save was applied.
 */
export function applySave(raw, state) {
  if (!raw || typeof raw !== 'object' || !state || !state.world) return false;
  if (raw.v !== SAVE_VERSION || !isNum(raw.seed)) return false;
  const saved = raw.player;
  if (!saved || !isNum(saved.x) || !isNum(saved.y) || !isNum(saved.z)) return false;
  const world = state.world;
  try {
    if (world.chunks && typeof world.chunks.forEach === 'function') {
      world.chunks.forEach((chunk) => {
        if (chunk && typeof chunk.dispose === 'function') chunk.dispose();
      });
      world.chunks.clear();
    }
    world.seed = raw.seed;
    clearStash();

    const player = state.player;
    if (player) {
      const pos = player.position;
      const vel = player.velocity;
      if (pos && typeof pos.set === 'function') pos.set(saved.x, saved.y, saved.z);
      if (vel && typeof vel.set === 'function') vel.set(0, 0, 0);
      player.onGround = false;
      player.inLiquid = false;
      if (player.controls) {
        if (isNum(saved.yaw)) player.controls.yaw = saved.yaw;
        if (isNum(saved.pitch)) player.controls.pitch = saved.pitch;
      }
    }
    if (typeof world.ensureAround === 'function') {
      world.ensureAround(saved.x, saved.z, VIEW_RADIUS);
    }

    const edits = sanitizeEdits(raw.edits);
    primeStash(edits);
    for (const key of Object.keys(edits)) {
      const comma = key.indexOf(',');
      const cx = Number.parseInt(key.slice(0, comma), 10);
      const cz = Number.parseInt(key.slice(comma + 1), 10);
      const chunk = typeof world.getChunk === 'function' ? world.getChunk(cx, cz, true) : null;
      if (!chunk || !chunk.cells) continue;
      if (!chunk.generated) generateChunk(chunk, raw.seed);
      const list = edits[key];
      for (let n = 0; n < list.length; n += 1) chunk.cells[list[n].i] = list[n].id;
      chunk.dirty = true;
    }

    restoreSystems(raw, state);
    return true;
  } catch (err) {
    console.error('Lumenwild: could not apply save', err);
    return false;
  }
}

/**
 * Restore inventory, lumen and sky phase in place, keeping object identities so
 * existing references stay valid.
 * @param {Object} raw Validated payload. @param {Object} state Live session.
 * @returns {void}
 */
function restoreSystems(raw, state) {
  const inventory = state.inventory;
  if (inventory && inventory.counts && typeof inventory.add === 'function') {
    for (const key of Object.keys(inventory.counts)) delete inventory.counts[key];
    const source = raw.inventory && raw.inventory.counts;
    if (source && typeof source === 'object') {
      for (const key of Object.keys(source)) inventory.add(key, source[key]);
    }
  }
  const lumen = state.lumen;
  if (lumen && raw.lumen && isNum(raw.lumen.charge)) {
    const cap = isNum(lumen.capacity) ? lumen.capacity : raw.lumen.charge;
    lumen.charge = Math.max(0, Math.min(cap, raw.lumen.charge));
  }
  const sky = state.sky;
  if (sky && typeof sky.setTime === 'function' && raw.sky && isNum(raw.sky.phase)) {
    sky.setTime(raw.sky.phase - Math.floor(raw.sky.phase));
  }
  // Inhabitants, stock, chronicle and council standing resume where they were.
  const layer = state.settlement;
  if (layer && layer.society && typeof layer.society.restore === 'function' && raw.society) layer.society.restore(raw.society);
  if (layer && layer.council && typeof layer.council.restore === 'function' && raw.council) layer.council.restore(raw.council);
  if (layer && layer.systems && typeof layer.systems.restore === 'function' && raw.systems) layer.systems.restore(raw.systems);
  if (layer && layer.town && typeof layer.town.restore === 'function' && raw.town) layer.town.restore(raw.town);
}
