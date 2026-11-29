/**
 * @file The need model every inhabitant runs on.
 *
 * Needs are 0..1 where 1 is fully satisfied. They decay continuously; the decay
 * rate is shaped by personality, so a lazy inhabitant tires of work quickly while
 * a diligent one loses `purpose` fast when idle. Behaviour selection reads these
 * values directly, which is what makes the settlement's daily rhythm emerge
 * rather than being scripted.
 *
 * @module agents/needs
 */

/** Need keys, in display order. @type {ReadonlyArray<string>} */
export const NEEDS = Object.freeze(['energy', 'nourishment', 'hydration', 'warmth', 'safety', 'belonging', 'purpose']);

/** Base decay per in-game second, before trait modulation. @type {Object<string, number>} */
const BASE_DECAY = Object.freeze({
  // Energy is a day-scale need: a waking day of work drains it; a night in bed restores it (see rest.js).
  energy: 1 / 1500,
  nourishment: 1 / 520,
  hydration: 1 / 820,
  warmth: 1 / 700,
  safety: 1 / 900,
  belonging: 1 / 640,
  purpose: 1 / 560,
});

/** Below this a need is urgent enough to interrupt whatever is happening. @type {number} */
export const URGENT = 0.28;

/** Below this an inhabitant is in real trouble and others will notice. @type {number} */
export const CRITICAL = 0.12;

/**
 * Build a fresh need set, slightly varied per persona so nobody starts in lockstep.
 * @param {Object} traits Persona traits.
 * @returns {Object<string, number>} Needs, each 0..1.
 */
export function makeNeeds(traits) {
  return {
    energy: 0.78 + traits.diligence * 0.14,
    nourishment: 0.72 + traits.warmth * 0.12,
    hydration: 0.78,
    warmth: 0.80,
    safety: 0.62 + traits.grit * 0.24,
    belonging: 0.55 + traits.warmth * 0.30,
    purpose: 0.50 + traits.diligence * 0.35,
  };
}

/**
 * Per-trait decay multipliers. A value above 1 means that need drains faster.
 * @param {Object} traits Persona traits.
 * @returns {Object<string, number>} Multipliers keyed by need.
 */
export function decayProfile(traits) {
  return {
    // The lazy tire fast; the diligent barely notice effort.
    energy: 1.35 - traits.diligence * 0.55,
    nourishment: 0.85 + traits.grit * 0.30,
    hydration: 0.9 + traits.diligence * 0.25,
    warmth: 1.2 - traits.grit * 0.35,
    // The timid lose their sense of safety much faster after dark.
    safety: 1.5 - traits.grit * 0.85,
    belonging: 0.55 + traits.warmth * 0.85,
    // The industrious rot when there is nothing to build.
    purpose: 0.45 + traits.diligence * 0.95,
  };
}

/**
 * Advance a need set.
 * @param {Object<string, number>} needs Need set, mutated in place.
 * @param {Object<string, number>} profile Decay multipliers from {@link decayProfile}.
 * @param {number} dt Elapsed in-game seconds.
 * @param {Object} ctx Context: { night: boolean, sheltered: boolean, nearOthers: number, working: boolean }.
 * @returns {void}
 */
export function decayNeeds(needs, profile, dt, ctx) {
  for (const key of NEEDS) {
    let rate = BASE_DECAY[key] * (profile[key] || 1);
    if (key === 'warmth' && ctx.night) rate *= ctx.sheltered ? 0.7 : 2.4;
    if (key === 'safety' && ctx.night) rate *= ctx.sheltered ? 0.5 : 2.8;
    if (key === 'energy' && ctx.working) rate *= 1.4;
    if (key === 'energy' && ctx.resting) rate = 0;
    if (key === 'hydration' && ctx.working) rate *= 1.5;
    if (key === 'belonging' && ctx.nearOthers > 0) rate = -rate * 1.8;
    if (key === 'purpose' && ctx.working) rate = -rate * 2.2;
    needs[key] = Math.max(0, Math.min(1, needs[key] - rate * dt));
  }
}

/**
 * The need most in want of attention, weighted so low values dominate sharply.
 * @param {Object<string, number>} needs Need set.
 * @returns {{key: string, value: number, urgency: number}} The dominant need.
 */
export function dominantNeed(needs) {
  let key = NEEDS[0];
  let worst = Infinity;
  for (const k of NEEDS) {
    if (needs[k] < worst) {
      worst = needs[k];
      key = k;
    }
  }
  // Squared shortfall: 0.5 is mild, 0.1 is an emergency.
  const shortfall = 1 - worst;
  return { key, value: worst, urgency: shortfall * shortfall };
}

/**
 * A short human read of how someone is doing, used in the roster and in dialogue.
 * @param {Object<string, number>} needs Need set.
 * @returns {string} One or two words.
 */
export function moodLabel(needs) {
  const { key, value } = dominantNeed(needs);
  if (value > 0.62) return 'content';
  if (value > URGENT) {
    return { energy: 'tired', nourishment: 'peckish', hydration: 'thirsty', warmth: 'chilly', safety: 'uneasy', belonging: 'lonely', purpose: 'restless' }[key];
  }
  if (value > CRITICAL) {
    return { energy: 'exhausted', nourishment: 'hungry', hydration: 'parched', warmth: 'cold', safety: 'afraid', belonging: 'isolated', purpose: 'adrift' }[key];
  }
  return { energy: 'collapsing', nourishment: 'starving', hydration: 'dehydrated', warmth: 'freezing', safety: 'panicking', belonging: 'despairing', purpose: 'hollow' }[key];
}

/**
 * Map needs onto the axes a council proposal pushes on, so voting can read a
 * member's personal stake in an option.
 * @param {Object<string, number>} needs Need set.
 * @returns {Object<string, number>} Axis values, each 0..1.
 */
export function needsAsAxes(needs) {
  return {
    food: (needs.nourishment + needs.hydration) / 2,
    safety: (needs.safety + needs.warmth) / 2,
    shelter: needs.warmth,
    knowledge: needs.purpose,
    cohesion: needs.belonging,
    freedom: (needs.purpose + needs.energy) / 2,
  };
}
