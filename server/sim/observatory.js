/**
 * @file The observatory: the audit log, the report store and the daily
 * clock, stood up beside the host and ticked by it. One installer so the
 * host stays small and `createSim` has one handle to hold.
 * @module server/sim/observatory
 */

import { Audit } from './audit.js';
import { Journal } from './journal.js';
import { ReportStore } from './reportStore.js';
import { Daily } from './daily.js';

/**
 * Stand the observatory up.
 * @param {import('./host.js').Host} host The world.
 * @param {Object} config Server config (`dataDir`, `auditDays`, `reportHour`, `resendKey`, `reportTo`, `reportFrom`).
 * @param {function(string): void} log Operator line sink.
 * @returns {{audit: Audit, store: ReportStore, daily: Daily, tick: Function, stop: Function, status: Function}} Handle.
 */
export function installObservatory(host, config, log) {
  const audit = new Audit({ dataDir: config.dataDir, keepDays: config.auditDays });
  const journal = new Journal({ dataDir: config.dataDir, keepDays: Math.max(config.auditDays, 90) });
  host.logListeners.push((e) => journal.append(e));
  const store = new ReportStore(config.dataDir);
  const daily = new Daily(host, { config, store, audit, journal, log });
  audit.record('host', { event: host.restored ? 'restored' : 'founded', seed: host.world.seed, day: host.day, elapsed: host.society.elapsed });
  journal.sweep();
  const handle = {
    audit,
    journal,
    store,
    daily,
    /** @param {number} dt Real seconds. @returns {void} */
    tick(dt) {
      audit.tick(dt);
      journal.tick(dt);
      daily.tick(dt);
      if (host.errors !== handle.lastErrors) { audit.record('host', { event: 'errors', count: host.errors }); handle.lastErrors = host.errors; }
      if (host.store.failures !== handle.lastSaveFailures) { audit.record('host', { event: 'saveFailure', count: host.store.failures }); handle.lastSaveFailures = host.store.failures; }
    },
    /** Flush and close. @returns {void} */
    stop() { audit.record('host', { event: 'stop', elapsed: host.society.elapsed }); audit.stop(); journal.stop(); },
    /** @returns {Object} The daily clock's status for `/api/world`. */
    status: () => daily.status(),
    lastErrors: host.errors,
    lastSaveFailures: host.store.failures,
  };
  host.extras.push(handle);
  host.observatory = handle;
  log(`Observatory: audit under ${audit.dir}, reports under ${store.dir}, mail ${daily.status().configured ? `to ${config.reportTo} at ${config.reportHour}:00 UTC` : 'not configured (set RESEND_API_KEY, REPORT_TO, REPORT_FROM)'}.`);
  return handle;
}
