/**
 * @file What is worth watching right now.
 *
 * The broadcast director never simulates anything; it reads what the viewer
 * already has — the chronicle as it lands, each inhabitant's verb, feelings,
 * health and company — and turns it into two rankings: *moments* (a fight, an
 * arrest, a member's words landing, a wall going up) and *people* (who is
 * doing something worth a lens). Every score decays in real seconds, and
 * screen time counts against a person so the rotation stays fair.
 *
 * @module broadcast/interest
 */

import { isRaving, VERBS } from '../agents/rave.js';

/** Watchability of a chronicle entry by `kind:phase`, then by kind alone. */
export const WEIGHTS = Object.freeze({
  'event:fight': 10, 'event:sabotage': 10, 'event:arrest': 9, 'event:fire': 9, 'event:verdict': 8,
  'event:release': 6, 'event:injury': 6, 'event:tend': 4, 'event:healed': 3, 'event:ripe': 1.5,
  'event:missing': 6, 'social:seek': 7, 'social:found': 7, 'event:returned': 4,
  'event:rave': 8, 'event:firedance': 6, 'social:dj': 6, 'social:bar': 4, 'social:dance': 2,
  'social:beg': 6, 'social:stay': 7, 'social:leave': 5, 'social:handover': 7, 'event:crowdsurf': 9, 'event:guests': 5,
  'social:accusation': 8, 'social:argument': 7, 'social:partner': 7, 'social:breakup': 7,
  'social:talk': 6, 'social:hall': 5, 'social:peace': 5, 'social:court': 4, 'social:visit': 2.5,
  'social:note': 2, 'social:rivals': 5,
  'council:hall': 5, 'council:assembly': 6, 'council:envelope': 3,
  'thought:mind': 2.5, 'thought:muse': 1.2,
  event: 3, social: 3, council: 4, build: 5, work: 1.5, thought: 0.8, need: 1,
});

/** Real seconds for a moment to lose half its pull. @type {number} */
export const HALF_LIFE = 40;
/** Moments older than this are forgotten. @type {number} */
const FORGET_AFTER = 240;
/** A fresh moment at or above this weight interrupts the current shot. @type {number} */
export const BREAKING = 7;
/** Screen-time penalty right after a person was on, and its decay in real seconds. */
const FATIGUE = 5, FATIGUE_DECAY = 200;
/** Cells within which two people read as a scene. @type {number} */
const COMPANY = 6;

/**
 * Weight of one chronicle entry.
 * @param {Object} entry `{ kind, data }`.
 * @returns {number} Watchability, 0 for nothing.
 */
export function weightOf(entry) {
  if (!entry) return 0;
  const d = entry.data || {};
  const tag = d.phase || d.event || d.kind;
  if (tag && WEIGHTS[`${entry.kind}:${tag}`] !== undefined) return WEIGHTS[`${entry.kind}:${tag}`];
  if (entry.kind === 'social' && /rival/.test(entry.text || '')) return WEIGHTS['social:rivals'];
  return WEIGHTS[entry.kind] || 0;
}

/**
 * Everyone an entry is about.
 * @param {Object} entry Chronicle entry.
 * @returns {string[]} Agent ids, the actor first.
 */
export function participants(entry) {
  const d = entry.data || {};
  const ids = [entry.who, d.about, d.with, d.accused, d.mediator];
  if (Array.isArray(d.witnesses)) ids.push(...d.witnesses.slice(0, 2));
  return [...new Set(ids.filter((id) => typeof id === 'string' && id))];
}

/** Whether someone is asleep on the puppet or the sim. @param {Object} a Agent. @returns {boolean} Asleep. */
export const asleep = (a) => Boolean(a.plan && a.plan.sleep && a.state === 'acting');

/** Tie-breaking jitter, stable per person per minute. @returns {number} 0..1. */
function jitter(id, now) {
  let h = 2166136261;
  const s = `${id}:${Math.floor(now / 60)}`;
  for (let i = 0; i < s.length; i += 1) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  return (h >>> 0) / 4294967296;
}

export class Interest {
  /**
   * @param {import('../agents/society.js').Society} society The population, puppet or live.
   * @param {number} [now] Real seconds at construction.
   */
  constructor(society, now = 0) {
    this.society = society;
    /** Recent moments, oldest first. @type {Array<Object>} */
    this.moments = [];
    /** Last chronicle id seen. */
    this.lastSeq = society.log.seq;
    /** Real seconds each person was last on screen. @type {Map<string, number>} */
    this.lastShown = new Map();
    this.now = now;
  }

  /**
   * Pull new chronicle entries into moments and forget stale ones.
   * @param {number} now Real seconds.
   * @returns {Array<Object>} Moments added this call.
   */
  ingest(now) {
    this.now = now;
    const added = [];
    const entries = this.society.log.entries;
    for (let i = entries.length - 1; i >= 0; i -= 1) {
      const e = entries[i];
      if (e.id <= this.lastSeq) break;
      const weight = weightOf(e);
      if (weight < 1) continue;
      const ids = participants(e);
      const who = ids[0] ? this.society.byId(ids[0]) : null;
      const at = who ? { x: who.position.x, y: who.position.y, z: who.position.z }
        : e.data && typeof e.data.x === 'number' && typeof e.data.z === 'number' ? { x: e.data.x, y: e.data.y || 0, z: e.data.z } : null;
      added.unshift({ id: e.id, at: now, who: ids, weight, text: e.text, kind: e.kind, tag: e.data ? (e.data.phase || e.data.event || e.data.kind || '') : '', where: at, covered: false });
    }
    if (entries.length) this.lastSeq = Math.max(this.lastSeq, entries[entries.length - 1].id);
    this.moments.push(...added);
    while (this.moments.length && now - this.moments[0].at > FORGET_AFTER) this.moments.shift();
    return added;
  }

  /**
   * How much pull a moment has now.
   * @param {Object} m A moment.
   * @param {number} now Real seconds.
   * @returns {number} Decayed weight.
   */
  pull(m, now) {
    return m.weight * Math.pow(0.5, (now - m.at) / HALF_LIFE);
  }

  /**
   * The strongest uncovered moment, if any still pulls.
   * @param {number} now Real seconds.
   * @param {number} [floor] Least decayed weight worth a shot.
   * @returns {Object|null} The moment.
   */
  topMoment(now, floor = 3) {
    let best = null, bestPull = floor;
    for (const m of this.moments) {
      if (m.covered) continue;
      const p = this.pull(m, now);
      if (p > bestPull) { bestPull = p; best = m; }
    }
    return best;
  }

  /**
   * Everyone, ranked by how much they deserve the lens.
   * @param {number} now Real seconds.
   * @returns {Array<{id: string, score: number, why: string, agent: Object}>} Best first.
   */
  rank(now) {
    const out = [];
    for (const agent of this.society.agents) {
      let score = 0, why = '';
      let strongest = 0;
      for (const m of this.moments) {
        if (!m.who.includes(agent.id)) continue;
        const p = this.pull(m, now);
        score += p;
        if (p > strongest) { strongest = p; why = m.text; }
      }
      const a = agent.affect || {};
      score += (a.excitement || 0) * 3 + (a.anxiety || 0) * 2 + (a.resentment || 0) * 2.5;
      const working = Boolean(agent.plan && agent.plan.working);
      if (working) score += 1.5;
      if (agent.carrying) score += 1;
      if (typeof agent.health === 'number' && agent.health < 0.5) score += 2;
      // The rave: the DJ and the fire dancers are the show; the floor is the crowd.
      if (isRaving(agent.verb)) score += agent.verb === VERBS.SURF ? 5 : agent.verb === VERBS.DJ || agent.verb === VERBS.FIRE ? 4 : 2.5;
      score += this.society.countNear(agent, COMPANY) * 0.6;
      if (asleep(agent)) score -= 6;
      const shown = this.lastShown.get(agent.id);
      if (shown !== undefined) score -= FATIGUE * Math.exp(-(now - shown) / FATIGUE_DECAY);
      score += jitter(agent.id, now) * 0.8;
      if (!why) why = working ? `${agent.name} is ${agent.verb}` : agent.mindThought || agent.think || `${agent.name} is ${agent.verb}`;
      out.push({ id: agent.id, score, why, agent });
    }
    out.sort((p, q) => q.score - p.score);
    return out;
  }

  /**
   * Charge screen time to whoever was on.
   * @param {string[]} ids People shown.
   * @param {number} now Real seconds when the shot ended.
   * @returns {void}
   */
  charge(ids, now) {
    for (const id of ids) if (id) this.lastShown.set(id, now);
  }

  /**
   * Share of the population asleep, 0..1.
   * @returns {number} Fraction.
   */
  sleepingShare() {
    const n = this.society.agents.length;
    if (!n) return 0;
    let s = 0;
    for (const a of this.society.agents) if (asleep(a)) s += 1;
    return s / n;
  }
}
