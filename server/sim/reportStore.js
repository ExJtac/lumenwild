/**
 * @file Where the daily dossiers live: `DATA_DIR/reports/<date>.json|.md|.csv`
 * plus `last.json`, the cursor the daily clock reads to know what it has
 * already sent. Atomic writes; dates are validated so a path can never be a
 * date.
 * @module server/sim/reportStore
 */

import { mkdirSync, readdirSync, readFileSync, writeFileSync, renameSync, statSync } from 'node:fs';
import { join } from 'node:path';

/** The only shape a date takes here. @type {RegExp} */
export const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
/** Extensions served. @type {ReadonlySet<string>} */
export const EXTS = new Set(['json', 'md', 'csv']);

export class ReportStore {
  /** @param {string} dataDir The data directory. */
  constructor(dataDir) {
    this.dir = join(dataDir, 'reports');
    mkdirSync(this.dir, { recursive: true });
  }

  /**
   * Write one text atomically.
   * @param {string} name File name. @param {string} text Content.
   * @returns {void}
   */
  write(name, text) {
    const path = join(this.dir, name);
    writeFileSync(`${path}.tmp`, text);
    renameSync(`${path}.tmp`, path);
  }

  /**
   * Save a day.
   * @param {string} date `YYYY-MM-DD`. @param {{json: string, md: string, csv: string}} texts The three files.
   * @returns {boolean} Whether the date was valid and the files landed.
   */
  save(date, texts) {
    if (!DATE_RE.test(date)) return false;
    try {
      this.write(`${date}.json`, texts.json);
      this.write(`${date}.md`, texts.md);
      this.write(`${date}.csv`, texts.csv);
      return true;
    } catch { return false; }
  }

  /**
   * Read one file.
   * @param {string} date `YYYY-MM-DD`. @param {string} ext json | md | csv.
   * @returns {string|null} Text, or null.
   */
  read(date, ext) {
    if (!DATE_RE.test(date) || !EXTS.has(ext)) return null;
    try { return readFileSync(join(this.dir, `${date}.${ext}`), 'utf8'); } catch { return null; }
  }

  /** @returns {Array<{date: string, bytes: number}>} Every saved day, newest first. */
  list() {
    let names = [];
    try { names = readdirSync(this.dir); } catch { names = []; }
    return names.filter((n) => /^\d{4}-\d{2}-\d{2}\.md$/.test(n)).map((n) => {
      const date = n.slice(0, 10);
      let bytes = 0;
      try { bytes = statSync(join(this.dir, n)).size; } catch { bytes = 0; }
      return { date, bytes };
    }).sort((a, b) => (a.date < b.date ? 1 : -1));
  }

  /** @returns {string|null} The newest saved date. */
  latest() { const l = this.list(); return l.length ? l[0].date : null; }

  /** @returns {Object} The cursor `{ date, elapsedEnd, ok, at }` or an empty one. */
  last() {
    try { return JSON.parse(readFileSync(join(this.dir, 'last.json'), 'utf8')) || {}; } catch { return {}; }
  }

  /**
   * Remember the cursor.
   * @param {Object} cursor `{ date, elapsedEnd, ok, at }`.
   * @returns {void}
   */
  setLast(cursor) { try { this.write('last.json', JSON.stringify(cursor)); } catch { /* the next run will redo the day */ } }
}
