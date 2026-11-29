/**
 * @file Read-only questions about relationships: who someone most wants to
 * see, who they are at odds with, what the settlement thinks of them, and
 * whether a note about someone should warm or cool the writer's opinion.
 *
 * Split from `relations.js` so the pair-state machine stays under its line
 * budget. Everything here takes the `Relations` instance and mutates nothing.
 *
 * @module agents/relationsQuery
 */

/** Opinion above which someone counts as a friend worth visiting. @type {number} */
const FRIEND = 0.25;

/** Words in notes that warm or cool an opinion. */
const NEGATIVE_CUES = ['never', 'lazy', 'skirting', 'idle', 'coward', 'liar'];
const POSITIVE_CUES = ['carries', 'honest', 'works hard', 'kind', 'brave'];

/**
 * How a note about someone should move the writer's opinion of them.
 * @param {string} text The note.
 * @returns {number} -0.04, +0.04 or 0.
 */
export function noteCue(text) {
  const s = String(text || '').toLowerCase();
  if (NEGATIVE_CUES.some((c) => s.includes(c))) return -0.04;
  if (POSITIVE_CUES.some((c) => s.includes(c))) return 0.04;
  return 0;
}

/**
 * Whether an inhabitant may court. Everyone is grown unless their persona says otherwise.
 * @param {Object} agent The inhabitant.
 * @returns {boolean} True for adults.
 */
export const isAdult = (agent) => {
  const p = agent.persona || {};
  return p.adult !== false && !(typeof p.age === 'number' && p.age < 18);
};

/**
 * The person they most want to see: partner first, else the warmest friend.
 * @param {import('./relations.js').Relations} rel The relationships.
 * @param {Object} agent Who.
 * @returns {Object|null} A friend, or null.
 */
export function bestFriend(rel, agent) {
  const partner = rel.partnerOf(agent);
  if (partner) return partner;
  let best = null; let bestV = FRIEND;
  for (const [id, v] of Object.entries(agent.opinions)) {
    if (v > bestV) { const o = rel.society.byId(id); if (o && o !== agent) { best = o; bestV = v; } }
  }
  return best;
}

/**
 * Everyone this person has a standing rivalry with.
 * @param {import('./relations.js').Relations} rel The relationships.
 * @param {Object} agent Who.
 * @returns {Object[]} Rivals.
 */
export function rivalsOf(rel, agent) {
  const out = [];
  for (const key of Object.keys(rel.rivalries)) {
    const [x, y] = key.split(':');
    if (x !== agent.id && y !== agent.id) continue;
    const o = rel.society.byId(x === agent.id ? y : x);
    if (o) out.push(o);
  }
  return out;
}

/**
 * Some pair of rivals, neither of whom is the mediator.
 * @param {import('./relations.js').Relations} rel The relationships.
 * @param {Object} mediator Who is looking.
 * @returns {[Object, Object]|null} The pair, or null.
 */
export function anyRivalPair(rel, mediator) {
  for (const key of Object.keys(rel.rivalries)) {
    const [x, y] = key.split(':');
    if (x === mediator.id || y === mediator.id) continue;
    const a = rel.society.byId(x); const b = rel.society.byId(y);
    if (a && b) return [a, b];
  }
  return null;
}

/**
 * What the settlement thinks of someone: the mean opinion others hold.
 * @param {import('./society.js').Society} society The population.
 * @param {Object} agent Who.
 * @returns {number} -1..1.
 */
export function reputation(society, agent) {
  let sum = 0; let n = 0;
  for (const o of society.agents) { if (o === agent) continue; sum += o.opinions[agent.id] || 0; n += 1; }
  return n ? sum / n : 0;
}
