/**
 * @file Injury and healing.
 *
 * Every inhabitant carries `health`, 0..1. A fight, a fall or a wolf takes
 * some of it; time gives it back slowly, and a healer nearby gives it back
 * three times as fast. Nobody dies: the floor is 0.05 and the chronicle says
 * they are barely standing. Below 0.3 they still work, at half the pull.
 *
 * @module agents/health
 */

/** Health below which nobody goes. @type {number} */
export const HEALTH_FLOOR = 0.05;

/** Below this, work scores are halved. @type {number} */
export const LIMPING = 0.3;

/** Passive recovery per in-game second (+0.02 per 100 s). @type {number} */
const PASSIVE_RATE = 0.02 / 100;

/** A healer within this many cells triples recovery. @type {number} */
const HEALER_REACH = 6;

/** Actions that count as labour and slow down when hurt. @type {ReadonlySet<string>} */
export const WORK_ACTIONS = Object.freeze(new Set(['forage', 'timber', 'quarry', 'delve', 'haul', 'build', 'patrol', 'explore']));

const clamp = (n) => Math.max(HEALTH_FLOOR, Math.min(1, n));

/**
 * Current health, defaulting to whole for agents built before the field existed.
 * @param {Object} agent The inhabitant.
 * @returns {number} Health 0.05..1.
 */
export const healthOf = (agent) => (typeof agent.health === 'number' ? agent.health : 1);

/**
 * Whether this inhabitant can tend the wounded.
 * @param {Object} agent The inhabitant.
 * @returns {boolean} True for the healer role.
 */
export const isHealer = (agent) => agent.role === 'healer';

/**
 * Hurt an inhabitant. Never fatal.
 * @param {Object} agent The inhabitant.
 * @param {number} amount Health lost, 0..1.
 * @param {string} cause A short phrase: 'a fight with Grit'.
 * @param {import('./society.js').Society} society For the log.
 * @returns {number} Health after the injury.
 */
export function injure(agent, amount, cause, society) {
  const before = healthOf(agent);
  agent.health = clamp(before - Math.max(0, amount));
  agent.needs.energy = Math.max(0, agent.needs.energy - amount * 0.5);
  const log = society && society.log;
  if (log) {
    log.record('event', agent.id, `${agent.name} is hurt in ${cause}.`, { phase: 'injury', amount, health: agent.health });
    if (agent.health <= HEALTH_FLOOR + 1e-9 && before > HEALTH_FLOOR + 1e-9) log.record('event', agent.id, `${agent.name} is barely standing.`, { phase: 'injury', health: agent.health });
  }
  if (typeof agent.remember === 'function') agent.remember(`I was hurt in ${cause}.`);
  return agent.health;
}

/**
 * Whether a healer stands within reach of an inhabitant.
 * @param {Object} agent The inhabitant.
 * @param {import('./society.js').Society} society The population.
 * @returns {boolean} True when a healer is near.
 */
export function healerNear(agent, society) {
  if (!society || !Array.isArray(society.agents)) return false;
  const r2 = HEALER_REACH * HEALER_REACH;
  for (const other of society.agents) {
    if (other === agent || !isHealer(other)) continue;
    if (other.position.distanceToSquared(agent.position) < r2) return true;
  }
  return false;
}

/**
 * Passive recovery, tripled beside a healer.
 * @param {Object} agent The inhabitant.
 * @param {number} dt Elapsed in-game seconds.
 * @param {import('./society.js').Society} society The population.
 * @returns {number} Health after healing.
 */
export function heal(agent, dt, society) {
  const before = healthOf(agent);
  if (before >= 1) { agent.health = 1; return 1; }
  const rate = PASSIVE_RATE * (healerNear(agent, society) ? 3 : 1);
  agent.health = clamp(before + rate * dt);
  if (before < 1 && agent.health >= 1 && society && society.log) society.log.record('event', agent.id, `${agent.name} is whole again.`, { phase: 'healed' });
  return agent.health;
}

/**
 * Direct care from a healer.
 * @param {Object} healer Who tends.
 * @param {Object} patient Who is tended.
 * @param {number} amount Health restored.
 * @param {import('./society.js').Society} society For the log.
 * @returns {number} Patient health afterwards.
 */
export function tend(healer, patient, amount, society) {
  patient.health = clamp(healthOf(patient) + amount);
  if (society && society.log) society.log.record('event', healer.id, `${healer.name} tends ${patient.name}'s wounds.`, { phase: 'tend', about: patient.id, health: patient.health });
  if (typeof patient.bond === 'function') patient.bond(healer, 0.06);
  if (typeof patient.remember === 'function') patient.remember(`${healer.name} tended my wounds.`);
  return patient.health;
}

/**
 * How much work an inhabitant can put in right now.
 * @param {Object} agent The inhabitant.
 * @returns {number} 0.5 when limping, else 1.
 */
export const workScale = (agent) => (healthOf(agent) < LIMPING ? 0.5 : 1);

/**
 * A word for the roster.
 * @param {Object} agent The inhabitant.
 * @returns {string} '' when whole.
 */
export function healthWord(agent) {
  const h = healthOf(agent);
  if (h >= 0.95) return '';
  if (h <= HEALTH_FLOOR + 1e-9) return 'barely standing';
  return h < LIMPING ? 'badly hurt' : h < 0.6 ? 'hurt' : 'bruised';
}
