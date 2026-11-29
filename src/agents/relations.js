/**
 * @file Who is what to whom: friendship, courtship, partnership, breakup,
 * rivalry, truce.
 *
 * Pair state is mostly derived from the opinions the two hold of each other,
 * plus a small map of what those opinions cannot carry: partnerships,
 * courtship counts, standing rivalries, truces, drift clocks and time spent
 * together. `update` walks the pairs round-robin, at most forty a call, so the
 * cost is flat whatever the population. Arguments and fights live in
 * `quarrel.js`; read-only questions in `relationsQuery.js`.
 *
 * @module agents/relations
 */

import { grudge } from './affect.js';
import { argue, hashUnit } from './quarrel.js';
import { isAdult, bestFriend, rivalsOf, anyRivalPair, reputation } from './relationsQuery.js';

export { noteCue, isAdult } from './relationsQuery.js';

/** Mutual opinion above which each tier begins. */
const TIERS = Object.freeze({ acquaintance: 0.08, friend: 0.25, close: 0.45, rival: -0.3, enemy: -0.6 });
/** Pair checks per update call. @type {number} */
export const CHECKS_PER_UPDATE = 40;
/** Courtships before two people become partners. @type {number} */
export const COURTSHIPS_TO_PARTNER = 3;
/** In-game seconds between courtships of one pair. @type {number} */
const COURT_GAP = 120;
/** In-game seconds between arguments of one pair. @type {number} */
const ARGUE_GAP = 60;
/** Cells: within this counts as together; rivals argue closer than this. */
const NEAR = 4;
const ARGUE_RANGE = 3;
/** Seconds together that make strangers acquaintances. @type {number} */
const FAMILIAR_AFTER = 60;
/** Fallback day length when the log has none. @type {number} */
const DAY_FALLBACK = 1440;

export class Relations {
  /**
   * @param {import('./society.js').Society} society The population.
   */
  constructor(society) {
    this.society = society;
    /** id -> partner id. @type {Object<string, string>} */
    this.partners = {};
    /** pair key -> courtships so far. @type {Object<string, number>} */
    this.courtships = {};
    /** pair key -> { since, arguments }. @type {Object<string, {since: number, arguments: number}>} */
    this.rivalries = {};
    /** pair key -> clock when peace was made; holds a day. @type {Object<string, number>} */
    this.truces = {};
    /** pair key -> seconds a partnership has been cold. @type {Object<string, number>} */
    this.drift = {};
    /** pair key -> seconds spent within NEAR cells. @type {Map<string, number>} */
    this.together = new Map();
    this.lastVisit = new Map();
    this.lastCourt = new Map();
    this.lastArgued = new Map();
    this.clock = 0;
    this.cursor = 0;
    this.pairs = [];
    this.pairCount = 0;
    /** Pair checks made by the last update, for the audit. @type {number} */
    this.checked = 0;
  }

  /**
   * Stable key for an unordered pair.
   * @param {Object} a One inhabitant. @param {Object} b The other.
   * @returns {string} Key.
   */
  static key(a, b) { return a.id < b.id ? `${a.id}:${b.id}` : `${b.id}:${a.id}`; }

  /** @returns {number} In-game seconds in a day. */
  get day() { return this.society.log && this.society.log.daySeconds ? this.society.log.daySeconds : DAY_FALLBACK; }

  /**
   * The lower of the two opinions, which is what a relationship rests on.
   * @param {Object} a One inhabitant. @param {Object} b The other.
   * @returns {number} Mutual opinion, -1..1.
   */
  mutual(a, b) { return Math.min(a.opinions[b.id] || 0, b.opinions[a.id] || 0); }

  /**
   * Whether a recent peace still holds between two people.
   * @param {string} key Pair key.
   * @returns {boolean} True inside a day of making peace.
   */
  inTruce(key) { return typeof this.truces[key] === 'number' && this.clock - this.truces[key] < this.day; }

  /**
   * What these two are to each other.
   * @param {Object} a One inhabitant. @param {Object} b The other.
   * @returns {string} 'stranger'|'acquaintance'|'friend'|'close'|'partner'|'rival'|'enemy'.
   */
  tier(a, b) {
    if (!a || !b || a === b) return 'stranger';
    if (this.partners[a.id] === b.id) return 'partner';
    const key = Relations.key(a, b);
    const m = this.mutual(a, b);
    if (m <= TIERS.enemy) return 'enemy';
    if (this.rivalries[key] || (m <= TIERS.rival && !this.inTruce(key))) return 'rival';
    if (m > TIERS.close) return 'close';
    if (m > TIERS.friend) return 'friend';
    if (m > TIERS.acquaintance || (this.together.get(key) || 0) >= FAMILIAR_AFTER) return 'acquaintance';
    return 'stranger';
  }

  /**
   * How drawn two people are to each other, fixed per pair and warmed by temperament.
   * @param {Object} a One inhabitant. @param {Object} b The other.
   * @returns {number} 0..1.
   */
  attraction(a, b) {
    const warm = (a.traits.warmth + b.traits.warmth) / 2;
    return hashUnit(`love:${Relations.key(a, b)}`) * (0.5 + warm * 0.5);
  }

  /** @param {Object} agent Who. @returns {Object|null} Their partner. */
  partnerOf(agent) { return this.partners[agent.id] ? this.society.byId(this.partners[agent.id]) || null : null; }

  /** @param {Object} agent Who. @returns {Object|null} Partner, else warmest friend. */
  bestFriend(agent) { return bestFriend(this, agent); }

  /** @param {Object} agent Who. @returns {Object[]} Everyone they have a standing rivalry with. */
  rivalsOf(agent) { return rivalsOf(this, agent); }

  /** @param {Object} mediator Who is looking. @returns {[Object, Object]|null} Some rival pair not including them. */
  anyRivalPair(mediator) { return anyRivalPair(this, mediator); }

  /** @param {Object} agent Who. @returns {number} Mean opinion others hold of them, -1..1. */
  reputation(agent) { return reputation(this.society, agent); }

  /**
   * One courtship. The third makes partners.
   * @param {Object} a One. @param {Object} b The other.
   * @returns {boolean} True when they became partners.
   */
  court(a, b) {
    const key = Relations.key(a, b);
    const n = (this.courtships[key] || 0) + 1;
    this.courtships[key] = n;
    this.lastCourt.set(key, this.clock);
    this.society.log.record('social', a.id, `${a.name} lingers with ${b.name}.`, { phase: 'court', about: b.id, count: n });
    a.remember(`I lingered with ${b.name}.`);
    b.remember(`${a.name} lingered with me.`);
    a.bond(b, 0.04); b.bond(a, 0.04);
    if (n < COURTSHIPS_TO_PARTNER) return false;
    this.partners[a.id] = b.id; this.partners[b.id] = a.id;
    this.drift[key] = 0;
    this.society.log.record('social', a.id, `${a.name} and ${b.name} are partners now.`, { phase: 'partner', about: b.id });
    a.remember(`${b.name} and I are partners.`);
    b.remember(`${a.name} and I are partners.`);
    return true;
  }

  /**
   * A partnership ends.
   * @param {Object} a One. @param {Object} b The other.
   * @returns {void}
   */
  breakUp(a, b) {
    delete this.partners[a.id]; delete this.partners[b.id];
    const key = Relations.key(a, b);
    delete this.drift[key]; delete this.courtships[key];
    this.society.log.record('social', a.id, `${a.name} and ${b.name} have parted.`, { phase: 'breakup', about: b.id });
    a.remember(`${b.name} and I are done.`); b.remember(`${a.name} and I are done.`);
    grudge(a, 0.3); grudge(b, 0.3);
    a.bond(b, -0.1); b.bond(a, -0.1);
  }

  /**
   * Two people have words, and maybe blows. Marks them rivals and ends any truce.
   * @param {Object} a One. @param {Object} b The other.
   * @returns {{fought: boolean}} What happened.
   */
  argue(a, b) {
    const key = Relations.key(a, b);
    delete this.truces[key];
    const r = this.rivalries[key] || (this.rivalries[key] = { since: this.clock, arguments: 0 });
    r.arguments += 1;
    this.lastArgued.set(key, this.clock);
    return argue(a, b, this.society, r.arguments);
  }

  /**
   * A rivalry is set aside. The truce holds a day even if opinions stay cool.
   * @param {Object} a One. @param {Object} b The other.
   * @param {Object} [mediator] Who brought them together.
   * @returns {void}
   */
  makePeace(a, b, mediator) {
    const key = Relations.key(a, b);
    delete this.rivalries[key];
    this.truces[key] = this.clock;
    a.bond(b, 0.15); b.bond(a, 0.15);
    if (mediator) { a.bond(mediator, 0.05); b.bond(mediator, 0.05); }
    const by = mediator ? `, with ${mediator.name} between them` : '';
    this.society.log.record('social', a.id, `${a.name} and ${b.name} make peace${by}.`, { phase: 'peace', about: b.id, mediator: mediator ? mediator.id : null });
    a.remember(`${b.name} and I made peace.`); b.remember(`${a.name} and I made peace.`);
  }

  /**
   * Walk the next forty pairs.
   * @param {number} scaledDt Elapsed in-game seconds.
   * @returns {void}
   */
  update(scaledDt) {
    const agents = this.society.agents;
    this.clock += scaledDt;
    if (agents.length !== this.pairCount) this.rebuildPairs(agents);
    const n = Math.min(CHECKS_PER_UPDATE, this.pairs.length);
    this.checked = n;
    for (let k = 0; k < n; k += 1) {
      const p = this.pairs[this.cursor];
      this.cursor = (this.cursor + 1) % this.pairs.length;
      this.checkPair(agents[p.i], agents[p.j], p.key);
    }
  }

  /**
   * Rebuild the pair list when the population changes.
   * @param {Object[]} agents The population.
   * @returns {void}
   */
  rebuildPairs(agents) {
    this.pairs = [];
    for (let i = 0; i < agents.length; i += 1) for (let j = i + 1; j < agents.length; j += 1) this.pairs.push({ i, j, key: Relations.key(agents[i], agents[j]) });
    this.pairCount = agents.length;
    this.cursor = 0;
  }

  /**
   * Everything that can happen between two people who are or are not near.
   * @param {Object} a One. @param {Object} b The other. @param {string} key Pair key.
   * @returns {void}
   */
  checkPair(a, b, key) {
    const last = this.lastVisit.has(key) ? this.lastVisit.get(key) : this.clock;
    const dt = this.clock - last;
    this.lastVisit.set(key, this.clock);
    const d2 = a.position.distanceToSquared(b.position);
    const near = d2 < NEAR * NEAR;
    if (near) this.together.set(key, (this.together.get(key) || 0) + dt);
    const m = this.mutual(a, b);

    if (this.partners[a.id] === b.id) {
      if (near) { a.needs.belonging = Math.min(1, a.needs.belonging + dt / 1280); b.needs.belonging = Math.min(1, b.needs.belonging + dt / 1280); }
      if (m < 0.1) { this.drift[key] = (this.drift[key] || 0) + dt; if (this.drift[key] >= this.day) this.breakUp(a, b); } else this.drift[key] = 0;
      return;
    }
    if (m > TIERS.close && near && !this.partners[a.id] && !this.partners[b.id] && isAdult(a) && isAdult(b)
      && this.attraction(a, b) > 0.5 && this.clock - (this.lastCourt.get(key) ?? -1e9) >= COURT_GAP) { this.court(a, b); return; }

    if (m <= TIERS.rival && !this.inTruce(key)) {
      if (!this.rivalries[key]) { this.rivalries[key] = { since: this.clock, arguments: 0 }; this.society.log.record('social', a.id, `${a.name} and ${b.name} have become rivals.`, { phase: 'rivalry', about: b.id }); }
      if (d2 < ARGUE_RANGE * ARGUE_RANGE && this.clock - (this.lastArgued.get(key) ?? -1e9) >= ARGUE_GAP) {
        const heat = (a.traits.volatility + b.traits.volatility) / 2;
        if (hashUnit(`${key}:${Math.floor(this.clock)}`) < 0.25 + heat * 0.7) this.argue(a, b);
      }
    } else if (this.rivalries[key] && m > TIERS.rival + 0.2) delete this.rivalries[key];
  }

  /** @returns {Object} Serialisable state. */
  serialize() {
    return { partners: { ...this.partners }, courtships: { ...this.courtships }, rivalries: { ...this.rivalries }, truces: { ...this.truces }, drift: { ...this.drift }, clock: this.clock };
  }

  /**
   * Restore saved state.
   * @param {Object} raw Previously serialised state.
   * @returns {void}
   */
  restore(raw) {
    if (!raw || typeof raw !== 'object') return;
    const obj = (v) => (v && typeof v === 'object' ? { ...v } : null);
    if (obj(raw.partners)) this.partners = obj(raw.partners);
    if (obj(raw.courtships)) this.courtships = obj(raw.courtships);
    if (obj(raw.rivalries)) this.rivalries = obj(raw.rivalries);
    if (obj(raw.truces)) this.truces = obj(raw.truces);
    if (obj(raw.drift)) this.drift = obj(raw.drift);
    if (typeof raw.clock === 'number') this.clock = raw.clock;
    this.lastVisit.clear();
  }
}
