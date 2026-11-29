/**
 * @file The audit log: every touch on the world, one JSON line each, in a
 * file per UTC day under `DATA_DIR/audit`. Requests, acts, sign-ins, model
 * spend and host events — so a takeover attempt or a runaway bill is visible
 * from outside without reading the chronicle. Addresses are hashed with a
 * per-boot salt; the file is never a list of who watched from where.
 * @module server/sim/audit
 */

import { appendFileSync, mkdirSync, readdirSync, readFileSync, unlinkSync } from 'node:fs';
import { join } from 'node:path';
import { createHash, randomBytes } from 'node:crypto';
import { USAGE } from '../model.js';

/** Real seconds between flushes and between model-usage snapshots. @readonly */
const EVERY = Object.freeze({ flush: 2, usage: 600 });
/** Milliseconds in a day. @type {number} */
const DAY_MS = 86_400_000;

/**
 * The UTC date of an epoch time, as `YYYY-MM-DD`.
 * @param {number} [ms] Epoch milliseconds.
 * @returns {string} Date key.
 */
export const dayKey = (ms = Date.now()) => new Date(ms).toISOString().slice(0, 10);

export class Audit {
  /**
   * @param {Object} options { dataDir, keepDays, now? }.
   */
  constructor({ dataDir, keepDays = 30, now = () => Date.now() }) {
    this.dir = join(dataDir, 'audit');
    mkdirSync(this.dir, { recursive: true });
    this.keepDays = keepDays;
    this.now = now;
    this.salt = randomBytes(8).toString('hex');
    /** Lines waiting for the next flush, by day file. @type {Map<string, string[]>} */
    this.pending = new Map();
    this.clocks = { flush: EVERY.flush, usage: EVERY.usage, sweep: 0 };
    this.written = 0;
    this.sweep();
  }

  /**
   * A short stable hash of an address for this boot.
   * @param {string} ip Remote address.
   * @returns {string} Twelve hex characters.
   */
  hashIp(ip) {
    return createHash('sha256').update(`${this.salt}:${ip || ''}`).digest('hex').slice(0, 12);
  }

  /**
   * Record one event. Never throws; never blocks.
   * @param {string} kind http | act | auth | model | host.
   * @param {Object} [fields] What happened; an `ip` field is hashed.
   * @returns {Object} The line as written.
   */
  record(kind, fields = {}) {
    const t = this.now();
    const line = { t, kind, ...fields };
    if (typeof fields.ip === 'string') line.ip = this.hashIp(fields.ip);
    const key = dayKey(t);
    let list = this.pending.get(key);
    if (!list) { list = []; this.pending.set(key, list); }
    list.push(JSON.stringify(line));
    return line;
  }

  /**
   * Write pending lines to their day files.
   * @returns {number} Lines written.
   */
  flush() {
    let n = 0;
    for (const [key, lines] of this.pending) {
      if (!lines.length) continue;
      try { appendFileSync(this.file(key), `${lines.join('\n')}\n`); n += lines.length; } catch { /* a full disk loses lines, not the world */ }
      lines.length = 0;
    }
    this.written += n;
    return n;
  }

  /**
   * Advance the clocks: flush, snapshot model usage, sweep old files.
   * @param {number} dt Real seconds.
   * @returns {void}
   */
  tick(dt) {
    this.clocks.flush -= dt; this.clocks.usage -= dt; this.clocks.sweep -= dt;
    if (this.clocks.usage <= 0) { this.clocks.usage = EVERY.usage; this.record('model', { ...USAGE, byModel: { ...USAGE.byModel } }); }
    if (this.clocks.flush <= 0) { this.clocks.flush = EVERY.flush; this.flush(); }
    if (this.clocks.sweep <= 0) { this.clocks.sweep = DAY_MS / 1000; this.sweep(); }
  }

  /** Flush and stop. @returns {void} */
  stop() { this.flush(); }

  /**
   * Path of one day's file.
   * @param {string} key `YYYY-MM-DD`.
   * @returns {string} Path.
   */
  file(key) { return join(this.dir, `${key}.jsonl`); }

  /** Delete files older than `keepDays`. @returns {number} Files removed. */
  sweep() {
    const cutoff = dayKey(this.now() - this.keepDays * DAY_MS);
    let removed = 0;
    try {
      for (const name of readdirSync(this.dir)) {
        const m = /^(\d{4}-\d{2}-\d{2})\.jsonl$/.exec(name);
        if (m && m[1] < cutoff) { try { unlinkSync(join(this.dir, name)); removed += 1; } catch { /* already gone */ } }
      }
    } catch { /* no directory yet */ }
    return removed;
  }

  /**
   * The lines of one day, pending ones included.
   * @param {string} key `YYYY-MM-DD`.
   * @returns {Object[]} Parsed lines, oldest first.
   */
  read(key) {
    let text = '';
    try { text = readFileSync(this.file(key), 'utf8'); } catch { text = ''; }
    const out = [];
    for (const line of text.split('\n')) { if (!line) continue; try { out.push(JSON.parse(line)); } catch { /* a torn line */ } }
    for (const line of this.pending.get(key) || []) { try { out.push(JSON.parse(line)); } catch { /* unreachable */ } }
    return out;
  }

  /**
   * What one day looked like from outside.
   * @param {string} key `YYYY-MM-DD`.
   * @returns {Object} Counts by kind, status class, act type; users, addresses, model calls; top addresses.
   */
  summary(key) {
    const lines = this.read(key);
    const out = { date: key, lines: lines.length, kinds: {}, statuses: { '2xx': 0, '4xx': 0, '429': 0, '5xx': 0 }, acts: {}, users: new Set(), ips: {}, model: null, auth: { register: 0, join: 0, fail: 0 } };
    for (const l of lines) {
      out.kinds[l.kind] = (out.kinds[l.kind] || 0) + 1;
      if (l.kind === 'http') {
        const s = Number(l.status) || 0;
        if (s === 429) out.statuses['429'] += 1; else if (s >= 500) out.statuses['5xx'] += 1; else if (s >= 400) out.statuses['4xx'] += 1; else out.statuses['2xx'] += 1;
        if (l.ip) out.ips[l.ip] = (out.ips[l.ip] || 0) + 1;
      }
      if (l.kind === 'act') { out.acts[l.type] = (out.acts[l.type] || 0) + 1; }
      if (l.user) out.users.add(l.user);
      if (l.kind === 'auth' && l.event) out.auth[l.event] = (out.auth[l.event] || 0) + 1;
      if (l.kind === 'model') out.model = { calls: l.calls, failures: l.failures, prompt: l.prompt, completion: l.completion, byModel: l.byModel };
    }
    const top = Object.entries(out.ips).sort((a, b) => b[1] - a[1]).slice(0, 10).map(([ip, n]) => ({ ip, requests: n }));
    return { ...out, users: [...out.users], distinctIps: Object.keys(out.ips).length, ips: undefined, topIps: top };
  }
}
