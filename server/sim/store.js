/**
 * @file Where the world sleeps: `DATA_DIR/world.json`, the same payload the
 * browser keeps in `localStorage`, written atomically. Autosaves on a clock
 * and on shutdown so a redeploy never costs more than a minute of their lives.
 * @module server/sim/store
 */

import { readFileSync, writeFileSync, renameSync, mkdirSync, existsSync } from 'node:fs';
import { join } from 'node:path';

/** Real seconds between autosaves. @type {number} */
export const AUTOSAVE_SECONDS = 60;

export class Store {
  /**
   * @param {string} dataDir Directory that holds `world.json`.
   */
  constructor(dataDir) {
    mkdirSync(dataDir, { recursive: true });
    this.path = join(dataDir, 'world.json');
    this.lastSavedAt = 0;
    this.saves = 0;
    this.failures = 0;
  }

  /** @returns {boolean} Whether a world has been saved here before. */
  exists() { return existsSync(this.path); }

  /**
   * Read the saved world.
   * @returns {Object|null} Parsed payload, or null when missing or unreadable.
   */
  load() {
    try {
      const raw = JSON.parse(readFileSync(this.path, 'utf8'));
      return raw && typeof raw === 'object' ? raw : null;
    } catch {
      return null;
    }
  }

  /**
   * Write the world. A temp file is renamed into place so a crash mid-write
   * leaves the previous save intact.
   * @param {Object} payload Save payload from `buildSave`.
   * @returns {boolean} Whether it was written.
   */
  save(payload) {
    try {
      const tmp = `${this.path}.tmp`;
      writeFileSync(tmp, JSON.stringify(payload));
      renameSync(tmp, this.path);
      this.lastSavedAt = Date.now();
      this.saves += 1;
      return true;
    } catch {
      this.failures += 1;
      return false;
    }
  }
}
