/**
 * @file One day in the valley as a record: the numbers, every person, the
 * notable events, the decisions and what they led to, and what the key was
 * spent on. The narrator fills in the prose later; this is the data.
 * @module server/sim/dossier
 */

import { measureDay } from './metrics.js';
import { peopleDay } from './people.js';
import { USAGE } from '../model.js';
import { longDate } from '../../src/systems/calendar.js';
import { TIME_SCALE, DAY_SECONDS } from '../../src/core/constants.js';

/** Notable lines kept. @type {number} */
const NOTABLE = 40;
/** Kinds that count as notable, in order of interest. @type {ReadonlyArray<string>} */
const NOTABLE_KINDS = Object.freeze(['council', 'build', 'event', 'need', 'social']);

/**
 * The entries of a span, oldest first.
 * @param {import('../../src/systems/log.js').EventLog} log The log.
 * @param {number} since Exclusive lower bound on in-game time.
 * @param {number} until Inclusive upper bound.
 * @returns {Object[]} Entries.
 */
export function entriesBetween(log, since, until) {
  return log.entries.filter((e) => e.t > since && e.t <= until);
}

/**
 * The lines a reader would want to see, newest last.
 * @param {Object[]} entries The day's entries.
 * @returns {Object[]} `{ t, kind, who, text }` rows.
 */
export function notableEvents(entries) {
  const rank = (e) => NOTABLE_KINDS.indexOf(e.kind);
  const picked = entries.filter((e) => e.kind !== 'thought' && rank(e) >= 0);
  const kept = picked.length > NOTABLE
    ? picked.map((e, i) => ({ e, i })).sort((a, b) => rank(a.e) - rank(b.e) || b.i - a.i).slice(0, NOTABLE).sort((a, b) => a.i - b.i).map((x) => x.e)
    : picked;
  return kept.map((e) => ({ t: e.t, kind: e.kind, who: e.who, text: e.text }));
}

/**
 * Build the day's dossier.
 * @param {import('./host.js').Host} host The world.
 * @param {Object} options { date, sinceElapsed, audit?, entries? } — `entries` from the journal covers the whole day; without it the log's ring is used.
 * @returns {Object} The dossier; `elapsedEnd` is the cursor for tomorrow.
 */
export function buildDossier(host, { date, sinceElapsed = -1, audit = null, entries: given = null } = {}) {
  const society = host.society;
  const elapsedEnd = society.elapsed;
  const entries = Array.isArray(given) && given.length ? given.filter((e) => e.t > sinceElapsed && e.t <= elapsedEnd) : entriesBetween(society.log, sinceElapsed, elapsedEnd);
  const day = measureDay(host, entries);
  const byKind = {};
  for (const e of entries) byKind[e.kind] = (byKind[e.kind] || 0) + 1;
  const decisions = host.ledger.recent(60).map((r) => ({ ...r, deltas: host.ledger.deltas(r) }));
  const hours = Math.round((DAY_SECONDS / TIME_SCALE / 3600) * 100) / 100;
  return {
    version: 1,
    date: date || new Date().toISOString().slice(0, 10),
    generatedAt: Date.now(),
    day: host.day,
    calendar: longDate(elapsedEnd, DAY_SECONDS),
    pace: { timeScale: TIME_SCALE, realHoursPerDay: hours, daysPerRealDay: Math.round(24 / hours * 100) / 100 },
    elapsedStart: sinceElapsed,
    elapsedEnd,
    inGameHoursCovered: Math.round(Math.max(0, elapsedEnd - Math.max(0, sinceElapsed)) / 60 * 10) / 10,
    source: Array.isArray(given) && given.length ? 'journal' : 'log',
    upSince: host.startedAt,
    restored: host.restored,
    errors: host.errors,
    saves: host.store.saves,
    ...day,
    people: peopleDay(host, entries),
    events: { byKind, notable: notableEvents(entries) },
    decisions,
    usage: { ...USAGE, byModel: { ...USAGE.byModel }, minds: host.minds.status() },
    audit: audit && typeof audit.summary === 'function' ? audit.summary(date) : null,
    narrative: '',
    hypotheses: [],
    thread: [],
  };
}
