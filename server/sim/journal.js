/**
 * @file The journal: every chronicle entry, appended as it happens to a file
 * per UTC day under `DATA_DIR/journal`, with the wall-clock time beside the
 * valley's own. The in-memory log is a ring; the journal is the whole day,
 * which is what the dossier and anyone studying the valley need.
 * @module server/sim/journal
 */

import { appendFileSync, mkdirSync, readdirSync, readFileSync, unlinkSync } from 'node:fs';
import { join } from 'node:path';
import { dayKey } from './audit.js';

/** Milliseconds in a day. @type {number} */
const DAY_MS = 86_400_000;

export class Journal {
  /**
   * @param {Object} options { dataDir, keepDays, now? }.
   */
  constructor({ dataDir, keepDays = 90, now = () => Date.now() }) {
    this.dir = join(dataDir, 'journal');
    mkdirSync(this.dir, { recursive: true });
    this.keepDays = keepDays;
    this.now = now;
    /** Lines waiting for the next flush, by day file. @type {Map<string, string[]>} */
    this.pending = new Map();
    this.flushClock = 2;
    this.written = 0;
  }

  /**
   * Keep one entry.
   * @param {Object} entry An EventLog entry `{ id, t, who, kind, text, data }`.
   * @returns {void}
   */
  append(entry) {
    if (!entry || typeof entry.text !== 'string') return;
    const at = this.now();
    const key = dayKey(at);
    let list = this.pending.get(key);
    if (!list) { list = []; this.pending.set(key, list); }
    list.push(JSON.stringify({ at, ...entry }));
  }

  /** Write pending lines. @returns {number} Lines written. */
  flush() {
    let n = 0;
    for (const [key, lines] of this.pending) {
      if (!lines.length) continue;
      try { appendFileSync(join(this.dir, `${key}.jsonl`), `${lines.join('\n')}\n`); n += lines.length; } catch { /* a full disk loses lines, not the world */ }
      lines.length = 0;
    }
    this.written += n;
    return n;
  }

  /**
   * Flush on a clock.
   * @param {number} dt Real seconds.
   * @returns {void}
   */
  tick(dt) {
    this.flushClock -= dt;
    if (this.flushClock <= 0) { this.flushClock = 2; this.flush(); }
  }

  /** Flush and stop. @returns {void} */
  stop() { this.flush(); }

  /**
   * One day's lines, pending ones included.
   * @param {string} key `YYYY-MM-DD`.
   * @returns {Object[]} Entries, oldest first.
   */
  read(key) {
    let text = '';
    try { text = readFileSync(join(this.dir, `${key}.jsonl`), 'utf8'); } catch { text = ''; }
    const out = [];
    for (const line of text.split('\n')) { if (!line) continue; try { out.push(JSON.parse(line)); } catch { /* a torn line */ } }
    for (const line of this.pending.get(key) || []) { try { out.push(JSON.parse(line)); } catch { /* unreachable */ } }
    return out;
  }

  /**
   * Every entry since a wall-clock time, across day files.
   * @param {number} sinceMs Epoch milliseconds, exclusive.
   * @param {number} [untilMs] Epoch milliseconds, inclusive; defaults to now.
   * @returns {Object[]} Entries, oldest first.
   */
  since(sinceMs, untilMs = this.now()) {
    const out = [];
    for (let ms = sinceMs; ms <= untilMs + DAY_MS; ms += DAY_MS) {
      for (const e of this.read(dayKey(ms))) if (e.at > sinceMs && e.at <= untilMs) out.push(e);
      if (dayKey(ms) === dayKey(untilMs)) break;
    }
    return out;
  }

  /** Delete files older than `keepDays`. @returns {number} Files removed. */
  sweep() {
    const cutoff = dayKey(this.now() - this.keepDays * DAY_MS);
    let removed = 0;
    try {
      for (const name of readdirSync(this.dir)) {
        const m = /^(\d{4}-\d{2}-\d{2})\.jsonl$/.exec(name);
        if (m && m[1] < cutoff) { try { unlinkSync(join(this.dir, name)); removed += 1; } catch { /* gone */ } }
      }
    } catch { /* no directory */ }
    return removed;
  }
}
