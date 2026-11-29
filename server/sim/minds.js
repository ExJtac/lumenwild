/**
 * @file The minds, on the host: the same round-robin as the browser's
 * `MindLoop`, but the model route runs in-process rather than over HTTP.
 * One inhabitant thinks every `MIND_INTERVAL` real seconds, up to
 * `MIND_DAILY_CAP` turns a UTC day; past the cap the local thoughts carry on
 * and the bill stops. With no key configured nothing here runs.
 * @module server/sim/minds
 */

import { buildMindPayload, applyMind } from '../../src/systems/mind.js';
import { runModelRoute } from '../routes/model.js';
import { modelConfigured, CONFIG } from '../model.js';

/** Milliseconds in a day, for the cap's calendar. @type {number} */
const DAY_MS = 86_400_000;

export class HostMinds {
  /**
   * @param {import('../../src/agents/society.js').Society} society The population.
   * @param {Object} hooks { context(agent): {matter, objectives, recall}, onProposal(agent, proposal), onThought(agent, reply) }.
   */
  constructor(society, hooks = {}) {
    this.society = society;
    this.hooks = hooks;
    this.interval = CONFIG.mindInterval;
    this.cap = CONFIG.mindDailyCap;
    this.timer = 8;
    this.index = 0;
    this.inFlight = false;
    this.turns = 0;
    this.failures = 0;
    /** Turns taken in the current UTC day. */
    this.day = { key: 0, turns: 0 };
  }

  /**
   * Whether the day's ceiling has been reached.
   * @param {number} [now] Epoch ms.
   * @returns {boolean} True when no more turns should be taken today.
   */
  capped(now = Date.now()) {
    const key = Math.floor(now / DAY_MS);
    if (key !== this.day.key) this.day = { key, turns: 0 };
    return this.day.turns >= this.cap;
  }

  /**
   * Give the next inhabitant a turn when the interval is up.
   * @param {number} dt Real seconds.
   * @returns {void}
   */
  update(dt) {
    if (!modelConfigured() || this.inFlight) return;
    this.timer -= dt;
    if (this.timer > 0) return;
    this.timer = this.interval;
    if (this.capped()) return;
    const agents = this.society.agents;
    if (!agents.length) return;
    const agent = agents[this.index % agents.length];
    this.index = (this.index + 1) % agents.length;
    this.inFlight = true;
    this.day.turns += 1;
    this.think(agent).finally(() => { this.inFlight = false; });
  }

  /**
   * One turn for one inhabitant.
   * @param {Object} agent The thinker.
   * @returns {Promise<void>} Resolves when applied or skipped.
   */
  async think(agent) {
    try {
      // Context may recall memories through an async embedder; wait for it.
      const extra = this.hooks.context ? await this.hooks.context(agent) : {};
      const out = await runModelRoute('/api/mind', buildMindPayload(agent, this.society, extra));
      if (out.status !== 200 || !out.body || !out.body.thought) { this.failures += 1; return; }
      this.turns += 1;
      applyMind(agent, out.body, this.society, this.hooks);
      if (this.hooks.onThought) this.hooks.onThought(agent, out.body);
    } catch {
      this.failures += 1;
    }
  }

  /** @returns {{turns: number, today: number, cap: number, interval: number, failures: number}} Counters for `/api/world`. */
  status() {
    this.capped();
    return { turns: this.turns, today: this.day.turns, cap: this.cap, interval: this.interval, failures: this.failures };
  }
}
