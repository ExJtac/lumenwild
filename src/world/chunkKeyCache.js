/**
 * @file Memoised chunk-key strings for {@link module:world/world}. The mesher
 * routes thousands of neighbour probes per chunk through `World#getBlock`, so
 * the `"cx,cz"` key is built once per coordinate pair and reused forever after
 * rather than concatenated afresh inside the render loop.
 * @module world/chunkKeyCache
 */

/**
 * How many key strings to hold before dropping the cache whole, so a long walk
 * cannot grow it without bound.
 * @type {number}
 */
const KEY_CACHE_LIMIT = 8192;

/**
 * A two-level `cx -> cz -> "cx,cz"` memo. Both levels are keyed by plain
 * integers, so a lookup allocates nothing at all once the pair is known.
 */
export class ChunkKeyCache {
  /** @type {Map<number, Map<number, string>>} Memoised strings, by cx then cz. */
  #rows = new Map();

  /** @type {number} Strings currently held across every row. */
  #count = 0;

  /**
   * Returns the memoised key for a chunk coordinate, building it on first ask.
   * @param {number} cx Chunk X.
   * @param {number} cz Chunk Z.
   * @returns {string} Key of the form `"cx,cz"`.
   */
  key(cx, cz) {
    let row = this.#rows.get(cx);
    if (row === undefined) {
      row = new Map();
      this.#rows.set(cx, row);
    }
    let key = row.get(cz);
    if (key === undefined) {
      if (this.#count >= KEY_CACHE_LIMIT) {
        this.#rows.clear();
        this.#count = 0;
        row = new Map();
        this.#rows.set(cx, row);
      }
      key = cx + ',' + cz;
      row.set(cz, key);
      this.#count++;
    }
    return key;
  }
}
