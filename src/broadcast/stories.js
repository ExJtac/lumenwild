/**
 * @file The narrator: ongoing arcs in the valley, written as updates.
 *
 * Watches the state the viewer already holds and keeps arcs with their
 * start times — someone away from the hearth, someone hurt, a need gone
 * critical, the store's take, a building going up, who is in the jail, what
 * the council has on the floor, the pens. When an arc opens, changes or
 * closes it emits `{ text, who, kind, at, priority }`; the strip reads them
 * and the chair moves in on `who`. Everything is measured in the valley's
 * own seconds so "three hours" means their hours. Pure, no DOM.
 *
 * @module broadcast/stories
 */

import { NEEDS, CRITICAL, URGENT } from '../agents/needs.js';
import { moraleWord } from '../council/assembly.js';
import { ravePlanned, raveLive, isRaving, VERBS, festivalState } from '../agents/rave.js';

/** Cells from the hearth past which someone is "out". @type {number} */
export const AWAY_RADIUS = 30;
/** Their seconds out before it is worth saying, and between repeats. */
export const AWAY_AFTER = 120, AWAY_REPEAT = 60;
/** Their seconds between store and build reports (one of their hours). @type {number} */
const HOURLY = 60;
/** Health below which someone reads as hurt, and the step that earns an update. */
const HURT = 0.6, HURT_STEP = 0.15;
/** Real seconds between scans. @type {number} */
export const SCAN_EVERY = 4;

/** What a critical need is called. */
const NEED_WORDS = Object.freeze({ energy: 'is dead on their feet', nourishment: 'is starving', hydration: 'is parched', warmth: 'is freezing', safety: 'is afraid', belonging: 'feels alone', purpose: 'has nothing to live for today' });

/**
 * Their hours, worded.
 * @param {number} seconds In-game seconds.
 * @returns {string} "an hour", "3 hours".
 */
export function hoursWord(seconds) {
  const h = Math.floor(seconds / 60);
  return h <= 1 ? 'an hour' : `${h} hours`;
}

/**
 * The named place nearest a point.
 * @param {Array<Object>} places Named places `{ name, x, z }`.
 * @param {{x: number, z: number}} p A point.
 * @returns {string} "past the North Grove" or "out in the wild".
 */
export function nearPlace(places, p) {
  let best = null, bestD = 22 * 22;
  for (const pl of places) {
    const d = (pl.x - p.x) ** 2 + (pl.z - p.z) ** 2;
    if (d < bestD) { bestD = d; best = pl; }
  }
  return best ? `near ${best.name}` : 'out in the wild';
}

export class Stories {
  /**
   * @param {import('../agents/society.js').Society} society The people.
   * @param {Object} [deps] { places(), relations(), council, fauna() }.
   */
  constructor(society, deps = {}) {
    this.society = society;
    this.deps = deps;
    /** Per-person arcs. @type {Map<string, Object>} */
    this.arcs = new Map();
    this.lastScan = -Infinity;
    this.lastHourly = society.elapsed;
    this.stock = { ...society.settlement.stock };
    this.builtCount = society.settlement.built.size;
    this.pens = '';
    this.floor = '';
    /** Updates not yet taken. @type {Array<Object>} */
    this.out = [];
  }

  /**
   * Emit one update.
   * @param {string} text The line.
   * @param {string|null} who Who it is about.
   * @param {string} kind A short tag.
   * @param {number} [priority] Higher shows first.
   * @returns {void}
   */
  say(text, who, kind, priority = 1) {
    this.out.push({ text, who, kind, at: this.society.elapsed, priority });
  }

  /**
   * Scan if due and hand back what is new.
   * @param {number} now Real seconds.
   * @returns {Array<Object>} Updates since the last call.
   */
  update(now) {
    if (now - this.lastScan >= SCAN_EVERY) {
      this.lastScan = now;
      try { this.scan(); } catch { /* a half-applied snapshot must never stop the stream */ }
    }
    const taken = this.out;
    this.out = [];
    return taken;
  }

  /** @param {string} id Agent id. @returns {Object} That person's arc record. */
  arc(id) {
    let a = this.arcs.get(id);
    if (!a) { a = { awaySince: -1, saidAway: -1, hurtAt: -1, critical: null, jailed: false, exiled: false }; this.arcs.set(id, a); }
    return a;
  }

  /** Walk every arc once. @returns {void} */
  scan() {
    const s = this.society, t = s.elapsed, hearth = s.settlement.hearth;
    const places = this.deps.places ? this.deps.places() : [];
    for (const p of s.agents) {
      const a = this.arc(p.id);
      const asleep = Boolean(p.plan && p.plan.sleep);
      const away = !asleep && !p.jailed && !p.exiled && Math.hypot(p.position.x - hearth.x, p.position.z - hearth.z) > AWAY_RADIUS;
      if (away) {
        if (a.awaySince < 0) a.awaySince = t;
        const gone = t - a.awaySince;
        if (gone >= AWAY_AFTER && t - a.saidAway >= AWAY_REPEAT) {
          a.saidAway = t;
          const rel = this.deps.relations ? this.deps.relations() : null;
          const partner = rel && rel.partnerOf ? rel.partnerOf(p) : null;
          const tail = partner ? ` ${partner.name.split(' ')[0]} is at the hearth without them.` : '';
          this.say(`${p.name} has been ${nearPlace(places, p.position)} for ${hoursWord(gone)}.${tail}`, p.id, 'away', 3);
        }
      } else if (a.awaySince >= 0) {
        if (t - a.awaySince >= AWAY_AFTER) this.say(`${p.name} is back within sight of the hearth after ${hoursWord(t - a.awaySince)}.`, p.id, 'away', 2);
        a.awaySince = -1; a.saidAway = -1;
      }

      const h = typeof p.health === 'number' ? p.health : 1;
      if (h < HURT && (a.hurtAt < 0 || a.hurtAt - h >= HURT_STEP)) {
        a.hurtAt = h;
        this.say(`${p.name} is hurt, at ${Math.round(h * 100)}% and ${p.verb || 'resting'}.`, p.id, 'hurt', 3);
      } else if (h >= 1 && a.hurtAt >= 0) { a.hurtAt = -1; this.say(`${p.name} is whole again.`, p.id, 'hurt', 1); }

      const worst = NEEDS.reduce((w, k) => ((p.needs[k] ?? 1) < (p.needs[w] ?? 1) ? k : w), NEEDS[0]);
      const value = p.needs[worst] ?? 1;
      if (value < CRITICAL && a.critical !== worst) { a.critical = worst; this.say(`${p.name} ${NEED_WORDS[worst]}.`, p.id, 'need', 3); }
      else if (a.critical && (p.needs[a.critical] ?? 1) > URGENT) a.critical = null;

      const jailed = Boolean(p.jailed), exiled = Boolean(p.exiled);
      if (jailed && !a.jailed) this.say(`${p.name} is in the jail.`, p.id, 'law', 3);
      if (exiled && !a.exiled) this.say(`${p.name} has been sent out of the settlement.`, p.id, 'law', 3);
      if (!jailed && a.jailed) this.say(`${p.name} is out of the jail.`, p.id, 'law', 2);
      if (!exiled && a.exiled) this.say(`${p.name} is home from exile.`, p.id, 'law', 2);
      a.jailed = jailed; a.exiled = exiled;
    }

    this.buildings();
    if (t - this.lastHourly >= HOURLY) { const since = this.lastHourly; this.lastHourly = t; this.hourly(since); }
    this.pensAndFloor();
  }

  /** A building finished since the last look. @returns {void} */
  buildings() {
    const st = this.society.settlement;
    if (st.built.size > this.builtCount) {
      this.builtCount = st.built.size;
      const last = [...st.built].pop();
      this.say(`The ${last} is finished. ${st.built.size} structures stand.`, this.busiestBuilder(), 'build', 3);
    }
  }

  /** @returns {string|null} Who is working a build site right now. */
  busiestBuilder() {
    const w = this.society.agents.find((p) => p.plan && p.plan.working && /build|rais|lay|haul|wall|roof/i.test(p.verb || ''));
    return w ? w.id : null;
  }

  /**
   * The store's take and the build in hand, once an hour of theirs.
   * @param {number} since Their seconds when the last hour was reported.
   * @returns {void}
   */
  hourly(since) {
    const st = this.society.settlement;
    const gains = [];
    for (const key of Object.keys(st.stock)) {
      const d = (st.stock[key] || 0) - (this.stock[key] || 0);
      if (d > 0) gains.push({ key, d });
    }
    this.stock = { ...st.stock };
    if (gains.length) {
      gains.sort((p, q) => q.d - p.d);
      const carriers = new Map();
      for (const e of this.society.log.recent({ kind: 'work', limit: 60 })) {
        if (e.data && typeof e.data.amount === 'number' && e.who && e.t >= since) carriers.set(e.who, (carriers.get(e.who) || 0) + e.data.amount);
      }
      const top = [...carriers.entries()].sort((p, q) => q[1] - p[1])[0];
      const who = top ? this.society.byId(top[0]) : null;
      this.say(`The store took in ${gains.slice(0, 3).map((g) => `${g.d} ${g.key}`).join(', ')} this hour${who ? `; ${who.name} brought the most` : ''}.`, who ? who.id : null, 'store', 2);
    }
    const bp = st.currentBlueprint;
    if (bp) {
      const left = st.queue.length;
      const hands = this.society.agents.filter((p) => p.plan && p.plan.working && p.carrying).slice(0, 2).map((p) => p.name.split(' ')[0]);
      this.say(`The ${bp.label} is going up: ${left} cells to lay${hands.length ? `; ${hands.join(' and ')} carrying` : ''}.`, this.busiestBuilder(), 'build', 2);
    }
    if (raveLive(this.society, this.society.phase)) {
      const floor = this.society.agents.filter((p) => isRaving(p.verb));
      const dj = floor.find((p) => p.verb === VERBS.DJ), fire = floor.filter((p) => p.verb === VERBS.FIRE);
      const fest = festivalState(this.society, this.society.phase);
      const head = ravePlanned(this.society, this.society.phase)
        ? (fest.night ? `Night ${fest.night} of ${fest.of} at ${fest.name}` : 'The rave')
        : 'The afterparty, still going';
      if (floor.length) this.say(`${head}: ${floor.length} on the floor${dj ? `, ${dj.name.split(' ')[0]} on the decks` : ''}${fire.length ? `, ${fire.map((p) => p.name.split(' ')[0]).join(' and ')} spinning fire` : ''}.`, dj ? dj.id : floor[0].id, 'rave', 3);
    }
    this.say(`Morale in the valley is ${moraleWord(st.morale)}; ${this.society.agents.filter((p) => p.plan && p.plan.sleep).length} asleep, ${this.society.agents.filter((p) => p.plan && p.plan.working).length} at work.`, null, 'valley', 1);
  }

  /** The pens and the council floor, when they change. @returns {void} */
  pensAndFloor() {
    const pens = this.deps.fauna ? String(this.deps.fauna() || '') : '';
    if (pens && pens !== this.pens) { if (this.pens) this.say(`The pens now hold ${pens}.`, null, 'pens', 1); this.pens = pens; }
    const c = this.deps.council;
    const session = c && c.session && c.session.phase !== 'resolved' ? c.session : null;
    const floor = session && session.proposal ? `${session.proposal.title}|${session.phase}` : '';
    if (floor !== this.floor) {
      if (session) this.say(`On the council floor: ${session.proposal.title} (${session.phase}).`, session.members && session.members[0] ? session.members[0].id : null, 'council', 3);
      this.floor = floor;
    }
  }
}
