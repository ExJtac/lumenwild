/**
 * @file The settlement's structured record of everything that happens.
 *
 * Every event is `{ t, who, kind, text, data }`: when, by whom, what sort, the
 * line itself, and anything structured worth keeping. A ring buffer holds the
 * recent past for the viewer; a per-person index makes one inhabitant's life
 * readable on its own. The chronicle feed is a view over this, not a second
 * store. Exportable as JSON so a session can be kept or studied.
 *
 * @module systems/log
 */

/** Event kinds, in filter order. @type {ReadonlyArray<string>} */
export const KINDS = Object.freeze(['thought', 'work', 'need', 'social', 'council', 'build', 'event']);

/** Entries kept overall. @type {number} */
const CAPACITY = 800;
/** Entries kept per inhabitant. @type {number} */
const PER_PERSON = 160;

export class EventLog {
  /**
   * @param {() => number} clock Returns the current in-game seconds.
   * @param {number} daySeconds In-game seconds per day, for timestamps.
   */
  constructor(clock, daySeconds) {
    this.clock = clock;
    this.daySeconds = daySeconds;
    /** @type {Array<Object>} */
    this.entries = [];
    /** @type {Map<string, Array<Object>>} */
    this.byPerson = new Map();
    this.seq = 0;
  }

  /**
   * Record one event.
   * @param {string} kind One of {@link KINDS}.
   * @param {string|null} who Inhabitant id, or null for the settlement.
   * @param {string} text The line.
   * @param {Object} [data] Structured detail.
   * @returns {Object} The entry.
   */
  record(kind, who, text, data) {
    const entry = { id: this.seq += 1, t: this.clock(), who, kind, text, data: data || null };
    this.entries.push(entry);
    if (this.entries.length > CAPACITY) this.entries.shift();
    if (who) {
      let list = this.byPerson.get(who);
      if (!list) { list = []; this.byPerson.set(who, list); }
      list.push(entry);
      if (list.length > PER_PERSON) list.shift();
    }
    return entry;
  }

  /**
   * Keep an entry made elsewhere — the host's — with its own id and time.
   * Anything at or before the last id seen is already here and is skipped.
   * @param {Object} entry `{ id, t, who, kind, text, data }`.
   * @returns {Object|null} The entry, or null when it was not kept.
   */
  append(entry) {
    if (!entry || typeof entry.text !== 'string' || typeof entry.id !== 'number') return null;
    if (entry.id <= this.seq) return null;
    this.seq = entry.id;
    this.entries.push(entry);
    if (this.entries.length > CAPACITY) this.entries.shift();
    if (entry.who) {
      let list = this.byPerson.get(entry.who);
      if (!list) { list = []; this.byPerson.set(entry.who, list); }
      list.push(entry);
      if (list.length > PER_PERSON) list.shift();
    }
    return entry;
  }

  /**
   * Record a thought.
   * @param {import('../agents/agent.js').Agent} agent The thinker.
   * @param {string} text The thought.
   * @param {string} phase 'decide' | 'during' | 'after' | 'muse' | 'note'.
   * @returns {Object|null} The entry, or null for an empty thought.
   */
  thought(agent, text, phase) {
    if (!text) return null;
    return this.record('thought', agent.id, text, { phase, feeling: agent.feeling, verb: agent.verb });
  }

  /**
   * Recent entries, newest first, optionally filtered.
   * @param {Object} [filter] { kind?: string, who?: string, limit?: number }.
   * @returns {Array<Object>} Entries.
   */
  recent(filter = {}) {
    const source = filter.who ? (this.byPerson.get(filter.who) || []) : this.entries;
    const limit = filter.limit || 40;
    const out = [];
    for (let i = source.length - 1; i >= 0 && out.length < limit; i -= 1) {
      const e = source[i];
      if (filter.kind && e.kind !== filter.kind) continue;
      out.push(e);
    }
    return out;
  }

  /**
   * A readable timestamp for an entry.
   * @param {number} t In-game seconds.
   * @returns {string} "Day 2 · 14:05".
   */
  stamp(t) {
    const day = Math.floor(t / this.daySeconds) + 1;
    const frac = (t % this.daySeconds) / this.daySeconds;
    const minutes = Math.floor(frac * 24 * 60);
    const hh = String(Math.floor(minutes / 60)).padStart(2, '0');
    const mm = String(minutes % 60).padStart(2, '0');
    return `Day ${day} · ${hh}:${mm}`;
  }

  /**
   * The whole buffer as JSON text.
   * @returns {string} JSON.
   */
  exportJson() {
    return JSON.stringify({ exportedAt: Date.now(), daySeconds: this.daySeconds, entries: this.entries }, null, 1);
  }

  /** @returns {Object} Serialisable tail of the log. */
  serialize() {
    return { seq: this.seq, entries: this.entries.slice(-300) };
  }

  /**
   * Restore a saved tail.
   * @param {Object} raw Previously serialised state.
   * @returns {void}
   */
  restore(raw) {
    if (!raw || !Array.isArray(raw.entries)) return;
    this.entries = [];
    this.byPerson.clear();
    for (const e of raw.entries) {
      if (!e || typeof e.text !== 'string') continue;
      this.entries.push(e);
      if (e.who) {
        let list = this.byPerson.get(e.who);
        if (!list) { list = []; this.byPerson.set(e.who, list); }
        list.push(e);
      }
    }
    if (typeof raw.seq === 'number') this.seq = raw.seq;
  }
}
