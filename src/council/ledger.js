/**
 * @file The ledger: what each decision led to.
 *
 * Every decision that changes the valley — a council sitting resolved, an
 * envelope item settled, a pardon, a standing aim — is written down with a
 * measurement of the settlement as it stood at that moment. Six hours and a
 * day later (in-game) the same measurement is taken again, so the viewer can
 * read what followed: stone up, morale from low to steady, two structures
 * built, one prisoner freed. Nothing here decides anything; it only keeps
 * the books. DOM-free and host-safe: the host keeps the ledger and a mirror
 * restores it with the minute's state. No hook here ever throws.
 *
 * Measuring and the chips live in `ledgerMeasure.js`.
 *
 * @module council/ledger
 */

import { ordinal } from './minutes.js';
import { STATUS } from './envelope.js';
import { KIND, measure, emptyMeasure, chips, chipTone } from './ledgerMeasure.js';

export { KIND, chips, chipTone };

/** Records kept. @type {number} */
export const CAPACITY = 60;

/** When the after-measurements are taken: in-game seconds after the decision, and the label. @type {ReadonlyArray<{at:number,label:string}>} */
export const HORIZONS = Object.freeze([
  Object.freeze({ at: 360, label: '6 h' }),
  Object.freeze({ at: 1440, label: '1 day' }),
]);

/** How a sitting closed, as a phrase. @type {Object<string, string>} */
const OUTCOME_PHRASE = Object.freeze({
  consensus: 'carried by consensus', narrow: 'carried narrowly', overruled: 'enacted over the council',
  deferred: 'the Leader deferred to the council', adjourned: 'carried by the council alone',
  redraft: 'sent back for redrafting', dissent: 'left in dissent',
});
/** Outcomes where the council, not the Leader, decided. @type {ReadonlySet<string>} */
const COUNCIL_DECIDED = new Set(['deferred', 'adjourned']);
/** Envelope statuses that are a decision. @type {ReadonlySet<string>} */
const SETTLED = new Set([STATUS.APPROVED, STATUS.DECLINED, STATUS.CLEARED]);

/** The Leader, as a decider. @type {{id: null, name: string}} */
const LEADER = Object.freeze({ id: null, name: 'the Leader' });
/** The council, as a decider. @type {{id: null, name: string}} */
const COUNCIL = Object.freeze({ id: null, name: 'the council' });

/** @param {*} v Anything. @returns {number} The finite number, else 0. */
const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : 0);
/** @param {*} p Anything. @returns {boolean} Whether it names a person with an id. */
const isPerson = (p) => Boolean(p && typeof p.id === 'string' && typeof p.name === 'string');

export class Ledger {
  /**
   * @param {import('../agents/society.js').Society} society The population.
   * @param {{envelope?: import('./envelope.js').Envelope|null}} [deps] The envelope, for morale and the chief's name.
   */
  constructor(society, { envelope = null } = {}) {
    this.society = society;
    this.envelope = envelope || null;
    /** Records, oldest first. @type {Array<Object>} */
    this.records = [];
    this.seq = 0;
  }

  /** @returns {number} Current in-game seconds. */
  get now() { return num(this.society && this.society.elapsed); }

  /**
   * Records newest first.
   * @param {number} [limit] At most this many.
   * @returns {Array<Object>} Records.
   */
  recent(limit = CAPACITY) {
    const out = [];
    for (let i = this.records.length - 1; i >= 0 && out.length < limit; i -= 1) out.push(this.records[i]);
    return out;
  }

  /**
   * The settlement as it stands; see `ledgerMeasure.js`.
   * @returns {{food:number,timber:number,stone:number,lumen:number,stockTotal:number,morale:number,built:number,queued:number,population:number,jailed:number,health:number,hope:number}} Measurement.
   */
  measure() { return measure(this.society, this.envelope); }

  /** A measurement that cannot fail the caller. @returns {Object} Measurement, neutral when the society is unreadable. */
  safeMeasure() {
    try { return this.measure(); } catch { return emptyMeasure(); }
  }

  /**
   * A person as a record names them.
   * @param {string} id Agent id.
   * @returns {{id: string, name: string}|null} Id and name, or null when unknown.
   */
  person(id) {
    const s = this.society;
    const agent = s && typeof s.byId === 'function' ? s.byId(id) : null;
    return agent ? { id: agent.id, name: agent.name } : null;
  }

  /**
   * Write a decision down, with the settlement measured as it stands.
   * @param {string} kind One of {@link KIND}.
   * @param {string} title What was decided.
   * @param {{id: string|null, name: string}} by Who decided; an id when it is a person.
   * @param {string} detail How, in a phrase.
   * @param {Array<{id: string, name: string}>} [who] People the decision concerned.
   * @returns {Object} The record: { id, t, kind, title, by, detail, who, before, after: [] }.
   */
  record(kind, title, by, detail, who = []) {
    const record = { id: `d${this.seq += 1}`, t: this.now, kind, title, by: { ...by }, detail, who: who.filter(isPerson), before: this.safeMeasure(), after: [] };
    this.records.push(record);
    while (this.records.length > CAPACITY) this.records.shift();
    return record;
  }

  /**
   * A council sitting resolved: what was enacted, how it carried, which sitting, who held out.
   * @param {Object} session The resolved session from `Council` (proposal, outcome, enacted, sitting, ballots, members).
   * @returns {Object|null} The record, or null for nothing resolvable.
   */
  onCouncil(session) {
    if (!session || !session.proposal || typeof session.proposal.title !== 'string') return null;
    const outcome = typeof session.outcome === 'string' ? session.outcome : 'adjourned';
    const enacted = session.enacted && typeof session.enacted === 'object' ? session.enacted : null;
    const ballots = Array.isArray(session.reconvenedBallots) ? session.reconvenedBallots : Array.isArray(session.firstBallots) ? session.firstBallots : [];
    const members = Array.isArray(session.members) ? session.members : [];
    const who = [];
    if (enacted) {
      for (const b of ballots) {
        if (!b || b.choice === enacted.id) continue;
        const m = members.find((x) => x && x.id === b.id);
        if (isPerson(m)) who.push({ id: m.id, name: m.name });
      }
    }
    const sitting = Math.max(1, Math.round(num(session.sitting)) || 1);
    const head = enacted ? `“${enacted.label}” ${OUTCOME_PHRASE[outcome] || outcome}` : `no decision, ${OUTCOME_PHRASE[outcome] || outcome}`;
    const detail = `${head} at the ${ordinal(sitting)} sitting${who.length ? `; held out: ${who.map((w) => w.name).join(', ')}` : ''}`;
    return this.record(KIND.COUNCIL, session.proposal.title, COUNCIL_DECIDED.has(outcome) ? COUNCIL : LEADER, detail, who);
  }

  /**
   * An envelope item settled: approved, declined or cleared, by the Leader or the chief of staff.
   * @param {Object} item The envelope item: { title, from, status, by, major }.
   * @returns {Object|null} The record, or null when the item was not decided (open, expired).
   */
  onEnvelope(item) {
    if (!item || typeof item.title !== 'string' || !SETTLED.has(item.status)) return null;
    const proposer = this.person(item.from);
    let by = LEADER;
    if (item.by === 'chief') {
      const chief = this.envelope && this.envelope.chief;
      by = isPerson(chief) ? { id: chief.id, name: chief.name } : { id: null, name: 'the chief of staff' };
    }
    const detail = `${item.status} ${proposer ? `${proposer.name}'s` : 'a'} ${item.major ? 'major ' : ''}proposal`;
    return this.record(KIND.ENVELOPE, item.title, by, detail, proposer ? [proposer] : []);
  }

  /**
   * A pardon. Call it before the pardon is applied, so the measurement still
   * counts the prisoner and the day after reads "1 pardoned".
   * @param {string} id Who is pardoned.
   * @param {string} [who] Who pardons: 'leader' (default) or a name.
   * @returns {Object|null} The record, or null for an unknown person.
   */
  onPardon(id, who) {
    const person = this.person(id);
    if (!person) return null;
    const by = typeof who === 'string' && who.trim() && who !== 'leader' ? { id: null, name: who.trim() } : LEADER;
    const agent = this.society.byId(id);
    const from = agent.jailed ? ' from the jail' : agent.exiled ? ' from exile' : '';
    return this.record(KIND.PARDON, `Pardon of ${person.name}`, by, `${person.name} pardoned${from}`, [person]);
  }

  /**
   * The Leader sets a standing aim.
   * @param {string} text The aim.
   * @returns {Object|null} The record, or null for empty words.
   */
  onAim(text) {
    const aim = typeof text === 'string' ? text.replace(/\s+/g, ' ').trim().slice(0, 120) : '';
    if (!aim) return null;
    return this.record(KIND.AIM, aim, LEADER, 'a standing aim, in force for a day');
  }

  /**
   * Take the after-measurements that have come due: 6 h and 1 day after each decision.
   * @param {number} scaled Elapsed in-game seconds (unused for timing; the clock is `society.elapsed`).
   * @returns {number} Measurements appended.
   */
  update(scaled) {
    if (typeof scaled === 'number' && !(scaled >= 0)) return 0;
    const now = this.now;
    let measured = null;
    let appended = 0;
    for (const r of this.records) {
      while (r.after.length < HORIZONS.length && now - r.t >= HORIZONS[r.after.length].at) {
        if (!measured) measured = this.safeMeasure();
        r.after.push({ label: HORIZONS[r.after.length].label, t: now, ...measured });
        appended += 1;
      }
    }
    return appended;
  }

  /**
   * What a decision led to, per horizon taken so far.
   * @param {Object} record A record.
   * @returns {Array<{label: string, t: number, chips: string[]}>} One entry per after-measurement; empty means too soon to tell.
   */
  deltas(record) {
    if (!record || !Array.isArray(record.after)) return [];
    return record.after.map((a) => ({ label: a.label, t: num(a.t), chips: chips(record.before, a, record.kind) }));
  }

  /** @returns {Object} Serialisable state. */
  serialize() {
    return { seq: this.seq, records: this.records.slice(-CAPACITY) };
  }

  /**
   * Restore saved records, dropping anything malformed.
   * @param {Object} raw Previously serialised state.
   * @returns {void}
   */
  restore(raw) {
    if (!raw || typeof raw !== 'object') return;
    if (typeof raw.seq === 'number') this.seq = raw.seq;
    if (!Array.isArray(raw.records)) return;
    this.records = raw.records
      .filter((r) => r && typeof r.id === 'string' && typeof r.t === 'number' && typeof r.kind === 'string' && typeof r.title === 'string' && r.before && typeof r.before === 'object')
      .map((r) => ({
        ...r,
        by: r.by && typeof r.by.name === 'string' ? { id: typeof r.by.id === 'string' ? r.by.id : null, name: r.by.name } : { ...LEADER },
        detail: typeof r.detail === 'string' ? r.detail : '',
        who: Array.isArray(r.who) ? r.who.filter(isPerson) : [],
        after: Array.isArray(r.after) ? r.after.filter((a) => a && typeof a.label === 'string') : [],
      }))
      .slice(-CAPACITY);
  }
}
