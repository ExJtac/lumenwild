/**
 * @file The daily clock: once a real day, after `REPORT_HOUR` UTC, build the
 * dossier, let the narrator write, save the three files, and mail the report
 * with the world snapshot attached as the off-box backup. Remembers the last
 * day it sent in `reports/last.json`, so a restart never sends twice or skips
 * a day. A failing report never touches the tick.
 * @module server/sim/daily
 */

import { buildDossier } from './dossier.js';
import { toMarkdown, toCsv, toWorldCsv } from './dossierText.js';
import { narrate } from './narrate.js';
import { sendReport } from './mailer.js';
import { dayKey } from './audit.js';

/** Real seconds between clock checks. @type {number} */
const CHECK_EVERY = 60;

export class Daily {
  /**
   * @param {import('./host.js').Host} host The world.
   * @param {Object} deps { config, store, audit, log, now?, build?, narrator?, mail? } — the last three are test seams.
   */
  constructor(host, { config, store, audit = null, journal = null, log = () => {}, now = () => Date.now(), build = buildDossier, narrator = narrate, mail = sendReport }) {
    this.host = host;
    this.config = config;
    this.store = store;
    this.audit = audit;
    this.journal = journal;
    this.say = log;
    this.now = now;
    this.build = build;
    this.narrator = narrator;
    this.mail = mail;
    this.timer = CHECK_EVERY;
    this.running = false;
    this.last = store.last();
  }

  /**
   * Advance the clock; fire once per UTC day after the report hour.
   * @param {number} dt Real seconds.
   * @returns {void}
   */
  tick(dt) {
    this.timer -= dt;
    if (this.timer > 0 || this.running) return;
    this.timer = CHECK_EVERY;
    const ms = this.now();
    const today = dayKey(ms);
    if (new Date(ms).getUTCHours() < this.config.reportHour) return;
    if (this.last.date === today) return;
    this.run(today).catch(() => {});
  }

  /**
   * Build, narrate, save and mail one day's report.
   * @param {string} [date] The UTC date to label it with; defaults to today.
   * @returns {Promise<{ok: boolean, date: string, mailed: boolean, error?: string}>} Outcome.
   */
  async run(date = dayKey(this.now())) {
    if (this.running) return { ok: false, date, mailed: false, error: 'already running' };
    this.running = true;
    try {
      const since = typeof this.last.elapsedEnd === 'number' ? this.last.elapsedEnd : -1;
      // The journal holds the whole day; the log's ring is the fallback.
      const entries = this.journal ? this.journal.since(this.now() - 86_400_000, this.now()) : null;
      const dossier = this.build(this.host, { date, sinceElapsed: since, audit: this.audit, entries });
      const prose = await this.narrator(dossier);
      dossier.narrative = prose.narrative; dossier.hypotheses = prose.hypotheses; dossier.thread = prose.thread;
      let previous = null;
      try { previous = this.last.date ? JSON.parse(this.store.read(this.last.date, 'json') || 'null') : null; } catch { previous = null; }
      const md = toMarkdown(dossier, previous);
      const csv = toCsv(dossier);
      const saved = this.store.save(date, { json: JSON.stringify(dossier), md, csv });
      const c = this.config;
      const sent = await this.mail({
        key: c.resendKey, to: c.reportTo, from: c.reportFrom,
        subject: `Lumenwild — day ${dossier.day} (${date})`, markdown: md,
        attachments: [
          { filename: `lumenwild-${date}.json`, content: JSON.stringify(dossier) },
          { filename: `lumenwild-${date}-people.csv`, content: csv },
          { filename: `lumenwild-${date}-world.csv`, content: toWorldCsv(dossier) },
          { filename: `world-${date}.json`, content: this.host.snapshotText() },
        ],
      });
      this.last = { date, elapsedEnd: dossier.elapsedEnd, ok: saved, mailed: sent.ok, at: this.now() };
      this.store.setLast(this.last);
      if (this.audit) this.audit.record('host', { event: 'report', date, saved, mailed: sent.ok, mailStatus: sent.status, error: sent.error || undefined });
      this.say(`Dossier for ${date}: day ${dossier.day}, ${saved ? 'saved' : 'NOT saved'}, ${sent.ok ? `mailed to ${c.reportTo}` : `not mailed (${sent.error || sent.status})`}.`);
      return { ok: saved, date, mailed: sent.ok, error: sent.ok ? undefined : sent.error };
    } catch (err) {
      this.say(`Dossier for ${date} failed: ${err && err.message ? err.message : err}`);
      return { ok: false, date, mailed: false, error: 'failed' };
    } finally {
      this.running = false;
    }
  }

  /** Force a report now, labelled with today's date. @returns {Promise<Object>} Outcome. */
  runNow() { return this.run(dayKey(this.now())); }

  /** @returns {Object} `{ lastDate, lastOk, mailed, nextHour, running }` for `/api/world`. */
  status() {
    return { lastDate: this.last.date || null, lastOk: Boolean(this.last.ok), mailed: Boolean(this.last.mailed), nextHour: this.config.reportHour, running: this.running, configured: Boolean(this.config.resendKey && this.config.reportTo && this.config.reportFrom) };
  }
}
