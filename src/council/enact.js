/**
 * @file What a council decision does to the settlement once it is made.
 *
 * Pure with respect to the session machine: `council.js` decides, this turns
 * the decision into consequences the inhabitants actually feel. Split out so
 * the list of consequences can grow with every new system — rationing, roads,
 * curfews, pardons — without the session machine growing too.
 *
 * @module council/enact
 */

/**
 * Clamp to the 0..1 range needs live in.
 * @param {number} n Value.
 * @returns {number} Clamped value.
 */
const clamp = (n) => Math.max(0, Math.min(1, n));

/**
 * Turn a decision into consequences the settlement actually feels.
 * @param {import('../agents/society.js').Society} society The population.
 * @param {Object} proposal The proposal decided.
 * @param {Object} option The option enacted.
 * @returns {void}
 */
export function enactOption(society, proposal, option) {
  const settlement = society.settlement;
  const effects = option.effects || {};

  settlement.reassure(((effects.safety || 0) + (effects.cohesion || 0)) * 0.08);
  settlement.policy = { proposal: proposal.id, option: option.id, effects, since: society.elapsed };

  // Immediate, visible nudges so a decision registers rather than being a label.
  for (const agent of society.agents) {
    agent.needs.belonging = clamp(agent.needs.belonging + (effects.cohesion || 0) * 0.12);
    agent.needs.safety = clamp(agent.needs.safety + (effects.safety || 0) * 0.12);
    agent.needs.warmth = clamp(agent.needs.warmth + (effects.shelter || 0) * 0.08);
    agent.needs.purpose = clamp(agent.needs.purpose + (effects.knowledge || 0) * 0.10 + (effects.freedom || 0) * 0.06);
    // Losing autonomy grates most on the defiant.
    const chafe = (effects.freedom || 0) < 0 ? (1 - agent.traits.deference) * Math.abs(effects.freedom) * 0.09 : 0;
    agent.regardLeader(-chafe);
    agent.remember(`We decided: ${option.label}.`);
  }

  if ((effects.food || 0) > 0.5) settlement.deposit('forage', 6);
  if (option.id === 'ration') settlement.deposit('forage', 4);
  if (option.id === 'light' || option.id === 'lumen-ring') settlement.take('lumen', Math.min(4, settlement.stock.lumen));
}
