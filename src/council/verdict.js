/**
 * @file What a trial is, and what its verdict does to the accused.
 *
 * The trial template is a council proposal like any other, so the six members
 * vote it on their own read and the Leader's directive moves them the usual
 * way. The verdicts are the consequences: a day in the jail, a life beyond
 * the ridge, or a pardon that halves a grievance. Split from `law.js` so the
 * dissent machine and the sentences can each grow.
 *
 * @module council/verdict
 */

import { floorAt } from '../agents/pathfind.js';

/** Proposal ids of trials start with this. @type {string} */
export const TRIAL_PREFIX = 'trial-';
/** In-game seconds of a jail sentence: one day. @type {number} */
export const JAIL_SECONDS = 1440;
/** Cells from the hearth an exile is sent. @type {number} */
export const EXILE_DISTANCE = 80;

const clamp = (n) => Math.max(0, Math.min(1, n));

/**
 * The council proposal that tries someone.
 * @param {import('../agents/agent.js').Agent} accused Who stands trial.
 * @param {string} crime What they are accused of.
 * @returns {Object} A proposal template for `council.open`.
 */
export function trialTemplate(accused, crime) {
  return {
    id: `${TRIAL_PREFIX}${accused.id}`,
    title: `Trial of ${accused.name}`,
    question: `${accused.name} stands accused of ${crime}. What is to be done?`,
    options: [
      { id: 'jail', label: 'Jail them for a day', detail: `Lock ${accused.name} in the jail until this time tomorrow.`, effects: { safety: 0.4, cohesion: 0.2, freedom: -0.6 }, risk: 0.2, effort: 0.3, novelty: 0.2, communal: 0.5 },
      { id: 'exile', label: 'Exile them', detail: `Send ${accused.name} beyond the ridge, for good.`, effects: { safety: 0.6, cohesion: -0.4, freedom: -0.9 }, risk: 0.5, effort: 0.2, novelty: 0.4, communal: 0.2 },
      { id: 'pardon', label: 'Pardon them', detail: `Let ${accused.name} go, and ask what drove them to it.`, effects: { cohesion: 0.5, freedom: 0.7, safety: -0.3 }, risk: 0.6, effort: 0.1, novelty: 0.3, communal: 0.8 },
    ],
  };
}

/**
 * A standable cell 80 cells out from the hearth on a bearing fixed per person.
 * @param {import('./law.js').Law} law The law, for the world and settlement.
 * @param {import('../agents/agent.js').Agent} agent The exile.
 * @returns {{x:number,y:number,z:number}} Where they are sent.
 */
export function exileSpot(law, agent) {
  let h = 0;
  for (let i = 0; i < agent.id.length; i += 1) h = (h * 31 + agent.id.charCodeAt(i)) % 360;
  const angle = (h / 360) * Math.PI * 2;
  const hearth = law.society.settlement.hearth;
  const x = Math.round(hearth.x + Math.cos(angle) * EXILE_DISTANCE);
  const z = Math.round(hearth.z + Math.sin(angle) * EXILE_DISTANCE);
  law.society.world.ensureAround(x, z, 0);
  const y = floorAt(law.society.world, x, z, hearth.y);
  return { x, y: y >= 0 ? y : hearth.y, z };
}

/**
 * Walk someone to a spot and drop whatever they were doing. The wardens escort;
 * the surface pathfinder is capped well short of the exile road.
 * @param {import('../agents/agent.js').Agent} agent The inhabitant.
 * @param {{x:number,y:number,z:number}} spot Where they end up.
 * @returns {void}
 */
function escort(agent, spot) {
  agent.position.set(spot.x + 0.5, spot.y, spot.z + 0.5);
  agent.path = [];
  agent.plan = null;
  agent.state = 'deciding';
}

/**
 * Apply a verdict to the accused.
 * @param {import('./law.js').Law} law The law.
 * @param {import('../agents/agent.js').Agent} agent The accused.
 * @param {'jail'|'exile'|'pardon'} verdict What the council decided.
 * @returns {void}
 */
export function applyVerdict(law, agent, verdict) {
  const society = law.society;
  const log = (text, data) => society.log.record('event', agent.id, text, { phase: 'verdict', verdict, ...data });
  if (verdict === 'jail') {
    const spot = law.jailSpot();
    agent.jailed = { until: law.now + JAIL_SECONDS, spot };
    agent.exiled = null;
    escort(agent, spot);
    agent.remember('They put me in the jail for a day.');
    agent.affect.resentment = clamp(agent.affect.resentment + 0.1);
    log(`${agent.name} was walked to the jail to serve a day.`, { until: agent.jailed.until });
    return;
  }
  if (verdict === 'exile') {
    const spot = exileSpot(law, agent);
    agent.exiled = { spot, since: law.now };
    agent.jailed = null;
    escort(agent, spot);
    agent.remember('They sent me beyond the ridge. I will not forget who voted for it.');
    for (const other of society.agents) if (other !== agent) other.bond(agent, -0.2);
    log(`${agent.name} was sent into exile beyond the ridge.`, { spot });
    return;
  }
  // Pardon: the grievance halves, the Leader rises in their eyes, and dissent eases.
  agent.affect.resentment *= 0.5;
  agent.regardLeader(0.2);
  law.dissent.set(agent.id, law.dissentOf(agent) * 0.5);
  agent.remember('I was pardoned. I did not expect that.');
  log(`${agent.name} was pardoned.`, {});
}

/**
 * Let someone out of the jail or back from exile.
 * @param {import('./law.js').Law} law The law.
 * @param {import('../agents/agent.js').Agent} agent The inhabitant.
 * @param {string} why Past-tense reason for the chronicle line.
 * @returns {void}
 */
export function releaseFrom(law, agent, why) {
  const wasJailed = Boolean(agent.jailed);
  const wasExiled = Boolean(agent.exiled);
  if (!wasJailed && !wasExiled) return;
  agent.jailed = null;
  agent.exiled = null;
  escort(agent, wasJailed ? law.doorstep() : law.society.settlement.hearth);
  agent.remember(wasJailed ? 'They let me out.' : 'They let me come home.');
  law.society.log.record('event', agent.id, `${agent.name} ${why} and ${wasJailed ? 'walked out of the jail' : 'came home from exile'}.`, { phase: 'release', jailed: wasJailed, exiled: wasExiled });
}
