/**
 * @file Player inventory for Lumenwild. Tracks how many of each material yield
 * the player is carrying, clamped at zero, with a lossless serialize round-trip.
 * @module systems/inventory
 */

import { MATERIALS } from '../core/constants.js';

/**
 * Every legal inventory key, taken from `MATERIALS[].yield`.
 * Materials with a `null` yield (Void, Tidewater) contribute nothing.
 * @type {ReadonlySet<string>}
 */
const YIELD_KEYS = Object.freeze(
  new Set(MATERIALS.map((m) => m.yield).filter((y) => typeof y === 'string' && y.length > 0)),
);

/**
 * Coerce a stack size into a finite, non-negative integer.
 * Anything unusable (NaN, Infinity, null, strings, negatives) becomes 0, which
 * makes every public method a total function.
 * @param {*} n Candidate amount.
 * @returns {number} A safe amount, 0 or greater.
 */
function sanitizeAmount(n) {
  const value = typeof n === 'number' ? n : Number(n);
  if (!Number.isFinite(value) || value <= 0) return 0;
  return Math.floor(value);
}

/**
 * True when `key` names a real material yield.
 * Guards against prototype keys such as `__proto__` sneaking in from a save.
 * @param {*} key Candidate inventory key.
 * @returns {boolean} Whether the key is a known yield.
 */
function isValidKey(key) {
  return typeof key === 'string' && YIELD_KEYS.has(key);
}

/**
 * Read a stored count without inheriting anything from `Object.prototype`.
 * @param {Object<string, number>} counts Backing count map.
 * @param {string} key Inventory key.
 * @returns {number} The stored count, or 0 when absent.
 */
function readCount(counts, key) {
  if (!Object.prototype.hasOwnProperty.call(counts, key)) return 0;
  return sanitizeAmount(counts[key]);
}

/**
 * A flat count of collected material yields.
 *
 * Keys are the `yield` strings from `MATERIALS`; unknown keys are ignored
 * rather than thrown on, so a corrupted save can never break a session. Counts
 * never fall below zero, and an entry that reaches zero is dropped so the map
 * stays small for the HUD to render.
 */
export class Inventory {
  /**
   * @param {Object<string, number>} [initial] Starting counts, keyed by material yield.
   */
  constructor(initial = {}) {
    /**
     * Live counts, keyed by `MATERIALS[].yield`. Treat as read-only from outside;
     * mutate through {@link Inventory#add} and {@link Inventory#take}.
     * @type {Object<string, number>}
     */
    this.counts = {};
    if (initial && typeof initial === 'object') {
      for (const key of Object.keys(initial)) {
        this.add(key, initial[key]);
      }
    }
  }

  /**
   * Add `n` of a material yield. Unknown keys and non-positive amounts are no-ops.
   * @param {string} key Material yield key, e.g. `'loam'`.
   * @param {number} [n] How many to add.
   * @returns {number} The resulting count for `key`, 0 when the key is unknown.
   */
  add(key, n = 1) {
    if (!isValidKey(key)) return 0;
    const amount = sanitizeAmount(n);
    const next = readCount(this.counts, key) + amount;
    if (next <= 0) {
      delete this.counts[key];
      return 0;
    }
    this.counts[key] = next;
    return next;
  }

  /**
   * Remove `n` of a material yield, all or nothing. Nothing is consumed unless
   * the full amount is available.
   * @param {string} key Material yield key.
   * @param {number} [n] How many to remove.
   * @returns {boolean} True when the stack was consumed.
   */
  take(key, n = 1) {
    if (!this.has(key, n)) return false;
    const amount = sanitizeAmount(n);
    if (amount <= 0) return true;
    const next = readCount(this.counts, key) - amount;
    if (next <= 0) delete this.counts[key];
    else this.counts[key] = next;
    return true;
  }

  /**
   * Test whether at least `n` of a material yield is held.
   * @param {string} key Material yield key.
   * @param {number} [n] Required amount.
   * @returns {boolean} True when the requirement is met.
   */
  has(key, n = 1) {
    if (!isValidKey(key)) return false;
    const amount = sanitizeAmount(n);
    if (amount <= 0) return true;
    return readCount(this.counts, key) >= amount;
  }

  /**
   * Snapshot for persistence. The returned object shares no structure with this
   * inventory, so the caller may stringify or stash it freely.
   * @returns {{ counts: Object<string, number> }} Plain, JSON-safe save payload.
   */
  serialize() {
    /** @type {Object<string, number>} */
    const counts = {};
    for (const key of Object.keys(this.counts)) {
      const value = readCount(this.counts, key);
      if (value > 0) counts[key] = value;
    }
    return { counts };
  }

  /**
   * Rebuild an inventory from {@link Inventory#serialize} output. Also accepts a
   * bare count map, and returns an empty inventory for anything unusable.
   * @param {*} obj Saved payload.
   * @returns {Inventory} A fresh inventory.
   */
  static deserialize(obj) {
    if (!obj || typeof obj !== 'object') return new Inventory();
    const source = obj.counts && typeof obj.counts === 'object' ? obj.counts : obj;
    return new Inventory(source);
  }
}
