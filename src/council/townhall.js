/**
 * @file The town hall: everyone summoned to the council hall, and asked.
 *
 * `summon()` posts a summons on the society — a spot and a deadline — that the
 * `assemble` action in the scorer reads, so every body walks to the hall on its
 * own. `ask()` puts one question to the whole population through `/api/hall`
 * and records each answer in the chronicle; anyone the server leaves silent
 * answers from their own quips, so eighteen lines come back with the server off.
 *
 * @module council/townhall
 */

import { post } from '../systems/mind.js';
import { pickQuip } from '../systems/talk.js';
import { spark } from '../agents/affect.js';

/** In-game seconds a summons stands. @type {number} */
export const SUMMONS_LENGTH = 90;
/** Where the hall stands relative to the hearth (matches the `hall` blueprint). @type {{x:number,y:number,z:number}} */
export const HALL_OFFSET = Object.freeze({ x: 0, y: 0, z: -8 });
/** Most speakers `/api/hall` accepts in one call. @type {number} */
export const HALL_SPEAKERS = 24;
/** Longest line kept from the server. @type {number} */
const LINE_LIMIT = 240;

export class TownHall {
  /**
   * @param {import('../agents/society.js').Society} society The population.
   * @param {Object} [hooks] { onSummon(spot), onLines(lines, question), onDismiss() }.
   */
  constructor(society, hooks = {}) {
    this.society = society;
    this.hooks = hooks;
    this.inFlight = false;
    /** The last question asked and its answers, for the panel. */
    this.lastQuestion = '';
    /** @type {Object<string, string>} */
    this.lastLines = {};
  }

  /** @returns {boolean} Whether a summons currently stands. */
  get active() {
    const s = this.society.summons;
    return Boolean(s && this.society.elapsed < s.until);
  }

  /**
   * The council hall's floor, where everyone is asked to stand.
   * @returns {{x:number,y:number,z:number}} World cell.
   */
  hallSpot() {
    const h = this.society.settlement.hearth;
    return { x: h.x + HALL_OFFSET.x, y: h.y + HALL_OFFSET.y, z: h.z + HALL_OFFSET.z };
  }

  /**
   * How many have reached the hall.
   * @param {number} [radius] Cells from the spot that count as present.
   * @returns {number} Count.
   */
  present(radius = 5) {
    const spot = this.hallSpot();
    let n = 0;
    for (const a of this.society.agents) {
      const dx = a.position.x - (spot.x + 0.5);
      const dz = a.position.z - (spot.z + 0.5);
      if (dx * dx + dz * dz <= radius * radius) n += 1;
    }
    return n;
  }

  /**
   * Call everyone to the hall. Renews the deadline if already standing.
   * @returns {{until:number, spot:{x:number,y:number,z:number}}} The summons.
   */
  summon() {
    const society = this.society;
    const renewing = this.active;
    society.summons = { until: society.elapsed + SUMMONS_LENGTH, spot: this.hallSpot() };
    if (!renewing) society.log.record('council', null, 'The Leader calls a meeting. Everyone is summoned to the council hall.', { phase: 'hall', speaker: 'leader' });
    if (this.hooks.onSummon) this.hooks.onSummon(society.summons.spot);
    return society.summons;
  }

  /**
   * The speaker block for one inhabitant, in the council payload's shape.
   * @param {import('../agents/agent.js').Agent} a The inhabitant.
   * @returns {Object} Speaker.
   */
  static speaker(a) {
    return { id: a.id, name: a.name, epithet: a.persona.epithet, role: a.role, mood: a.mood, traits: a.traits, choice: null };
  }

  /**
   * Put a question to everyone and record every answer.
   * @param {string} question The Leader's question.
   * @param {string} [speaker] A visitor's name when it is not the Leader asking.
   * @returns {Promise<Object<string, string>|null>} Speaker id to line, or null for an empty question.
   */
  async ask(question, speaker = '') {
    const text = typeof question === 'string' ? question.trim().slice(0, 220) : '';
    if (!text) return null;
    const society = this.society;
    const log = society.log;
    const agents = society.agents.slice(0, HALL_SPEAKERS);
    const who = typeof speaker === 'string' && speaker.trim() ? speaker.trim().slice(0, 24) : 'The Leader';
    this.inFlight = true;
    this.lastQuestion = text;
    log.record('council', null, `${who}, to the town hall: ${text}`, { phase: 'hall', speaker: who === 'The Leader' ? 'leader' : 'visitor' });

    let served = null;
    try {
      served = await post('/api/hall', { title: 'Town hall', question: text, options: [], speakers: agents.map(TownHall.speaker) });
    } catch {
      served = null;
    }
    const lines = {};
    const fromServer = served && served.lines && typeof served.lines === 'object' ? served.lines : {};
    for (const a of agents) {
      const raw = typeof fromServer[a.id] === 'string' ? fromServer[a.id].trim().slice(0, LINE_LIMIT) : '';
      const local = raw.length === 0;
      const line = local ? pickQuip(a, text) : raw;
      lines[a.id] = line;
      log.record('social', a.id, `${a.name}, at the town hall: ${line}`, { phase: 'hall', speaker: 'them', local });
      try {
        a.lastLeaderContact = society.elapsed;
        a.remember(`At the town hall ${who === 'The Leader' ? 'the Leader' : who} asked: “${text.length > 50 ? `${text.slice(0, 48)}…` : text}”`);
        spark(a, 0.05);
      } catch {
        // A stub speaker without memory hooks still answers.
      }
    }
    this.lastLines = lines;
    this.inFlight = false;
    if (this.hooks.onLines) this.hooks.onLines(lines, text);
    return lines;
  }

  /**
   * Let everyone go.
   * @returns {void}
   */
  dismiss() {
    const society = this.society;
    if (!society.summons) return;
    society.summons = null;
    society.log.record('council', null, 'The meeting breaks up.', { phase: 'hall' });
    if (this.hooks.onDismiss) this.hooks.onDismiss();
  }

  /**
   * Expire a summons that has run its course.
   * @returns {void}
   */
  update() {
    const s = this.society.summons;
    if (s && this.society.elapsed >= s.until) this.dismiss();
  }
}
