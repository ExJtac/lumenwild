/**
 * @file The self-resolution sweep: now and then the neediest inhabitant settles
 * their own pressing need out of their own character, and the chronicle says
 * so. Shared by the browser layer and the always-on host, so both run the same
 * life. Nothing here routes through the Leader.
 * @module systems/resolve
 */

import { selfResolution } from './dialogue.js';

/** In-game seconds between sweeps for someone acting on their own need. @type {number} */
const RESOLVE_INTERVAL = 38;

export class SelfResolver {
  /**
   * @param {import('../agents/society.js').Society} society The population.
   */
  constructor(society) {
    this.society = society;
    this.timer = RESOLVE_INTERVAL;
  }

  /**
   * Let an inhabitant settle their own pressing need, and record what they did.
   * Acting relieves the need and, for hunger, draws the stores down; enduring
   * leaves the need where it is and wears on their sense of belonging.
   * @param {Object} agent The inhabitant.
   * @param {Object} decision Result of `selfResolution`.
   * @returns {void}
   */
  apply(agent, decision) {
    const society = this.society;
    if (decision.acted) {
      if (decision.need === 'nourishment') society.settlement.take('forage', 1);
      agent.needs[decision.need] = Math.min(1, (agent.needs[decision.need] || 0) + decision.delta);
      agent.remember('I did not wait to be told.');
    } else {
      agent.needs.belonging = Math.max(0, agent.needs.belonging - 0.06);
      agent.remember('I bore it, and nobody noticed.');
    }
    society.record(decision.line, 'need', agent.id);
  }

  /**
   * Advance the sweep clock; one resolution per sweep, neediest first.
   * @param {number} scaled In-game seconds elapsed.
   * @returns {void}
   */
  update(scaled) {
    this.timer -= scaled;
    if (this.timer > 0) return;
    this.timer = RESOLVE_INTERVAL;
    const candidates = this.society.agents
      .map((a) => ({ agent: a, decision: selfResolution(a) }))
      .filter((c) => c.decision)
      .sort((a, b) => a.agent.pressing.value - b.agent.pressing.value);
    if (candidates.length) this.apply(candidates[0].agent, candidates[0].decision);
  }
}
