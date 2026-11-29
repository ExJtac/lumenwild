/**
 * @file How an inhabitant feels, as distinct from what they need.
 *
 * Needs are the body; affect is the weather over it. Six feelings, each 0..1,
 * are pulled toward targets computed from needs and circumstance every tick,
 * and knocked by events: a wall going up sparks excitement, an overrule sours
 * into resentment. Volatility widens every swing. The result is a word the UI
 * can show and a colour the thought engine can write in.
 *
 * @module agents/affect
 */

/** Feelings, in display order. @type {ReadonlyArray<string>} */
export const FEELINGS = Object.freeze(['anxiety', 'excitement', 'contentment', 'weariness', 'resentment', 'hope']);

/** Per-second approach rate toward the target, per feeling. Slow ones linger. */
const RATE = Object.freeze({ anxiety: 1 / 45, excitement: 1 / 30, contentment: 1 / 90, weariness: 1 / 60, resentment: 1 / 700, hope: 1 / 120 });

const clamp = (n) => Math.max(0, Math.min(1, n));

/**
 * A fresh, unremarkable emotional state.
 * @returns {Object<string, number>} Feelings.
 */
export function makeAffect() {
  return { anxiety: 0.12, excitement: 0.2, contentment: 0.5, weariness: 0.2, resentment: 0.05, hope: 0.45 };
}

/**
 * Advance an inhabitant's feelings.
 * @param {import('./agent.js').Agent} agent The inhabitant.
 * @param {number} dt Elapsed in-game seconds.
 * @param {Object} ctx Sim context: { night, settlement, society }.
 * @returns {void}
 */
export function updateAffect(agent, dt, ctx) {
  const n = agent.needs;
  const t = agent.traits;
  const a = agent.affect;
  const swing = 0.8 + t.volatility * 0.6;
  const working = Boolean(agent.plan && agent.plan.working && agent.state === 'acting');
  const stock = ctx.settlement.stock;
  const supplied = clamp(((stock.forage + (stock.grain || 0) + (stock.meat || 0) + (stock.fish || 0)) / 14 + stock.timber / 16 + stock.stone / 20) / 3);

  const target = {
    anxiety: clamp(((1 - n.safety) * 0.7 + (1 - n.warmth) * (ctx.night ? 0.35 : 0.12) + (1 - n.nourishment) * 0.25 + (1 - (n.hydration ?? 1)) * 0.2) * swing * (1.2 - t.grit * 0.5)),
    weariness: clamp((1 - n.energy) * 0.9 + (working ? 0.12 : 0)),
    contentment: clamp((n.energy + n.nourishment + n.warmth + n.belonging) / 4 * 0.85 - a.anxiety * 0.3 + (1 - t.volatility) * 0.1),
    hope: clamp(supplied * 0.45 + ctx.settlement.morale * 0.35 + (ctx.settlement.hasWork() ? 0.12 : 0) + t.curiosity * 0.08 - a.resentment * 0.3),
    excitement: 0,
    resentment: 0,
  };

  for (const key of FEELINGS) {
    // Excitement and resentment only decay here; events raise them.
    const goal = key === 'excitement' || key === 'resentment' ? target[key] : target[key];
    const k = Math.min(1, dt * RATE[key] * (key === 'excitement' ? 1 : swing));
    a[key] += (goal - a[key]) * k;
  }
}

/**
 * Something good happened to them.
 * @param {import('./agent.js').Agent} agent The inhabitant.
 * @param {number} amount How much, 0..1.
 * @returns {void}
 */
export function spark(agent, amount) {
  const swing = 0.7 + agent.traits.volatility * 0.8;
  agent.affect.excitement = clamp(agent.affect.excitement + amount * swing);
  agent.affect.hope = clamp(agent.affect.hope + amount * 0.3);
  agent.affect.anxiety = clamp(agent.affect.anxiety - amount * 0.2);
}

/**
 * Something was done to them.
 * @param {import('./agent.js').Agent} agent The inhabitant.
 * @param {number} amount How much, 0..1.
 * @returns {void}
 */
export function grudge(agent, amount) {
  const hold = (1 - agent.traits.deference) * 0.9 + agent.traits.conviction * 0.4;
  agent.affect.resentment = clamp(agent.affect.resentment + amount * hold);
  agent.affect.contentment = clamp(agent.affect.contentment - amount * 0.3);
}

/**
 * The feeling that colours them most right now, as a word.
 * @param {import('./agent.js').Agent} agent The inhabitant.
 * @returns {string} One word.
 */
export function feeling(agent) {
  const a = agent.affect;
  let key = 'contentment';
  let best = -1;
  for (const k of FEELINGS) {
    // Contentment is the resting state; it only wins when nothing else is loud.
    const weight = k === 'contentment' ? a[k] * 0.55 : a[k];
    if (weight > best) { best = weight; key = k; }
  }
  const v = a[key];
  const tier = v > 0.7 ? 2 : v > 0.4 ? 1 : 0;
  return {
    anxiety: ['uneasy', 'anxious', 'frightened'],
    excitement: ['stirred', 'excited', 'elated'],
    contentment: ['settled', 'content', 'at peace'],
    weariness: ['tired', 'weary', 'spent'],
    resentment: ['sore', 'resentful', 'bitter'],
    hope: ['hopeful', 'hopeful', 'certain of better'],
  }[key][tier];
}
