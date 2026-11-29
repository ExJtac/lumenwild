/**
 * @file Serialising and restoring one inhabitant.
 *
 * Split out of `agent.js` so the agent stays under its line budget as its state
 * grows. Restoring keeps object identities — needs, affect and opinions are
 * assigned into, never replaced — so anything holding a reference stays valid.
 *
 * @module agents/agentState
 */

import { serializeGear, restoreGear } from './gear.js';

/** Journal entries kept per agent. @type {number} */
export const MEMORY_LIMIT = 12;

/**
 * Snapshot an agent.
 * @param {import('./agent.js').Agent} a The agent.
 * @returns {Object} Serialisable state.
 */
export function serializeAgent(a) {
  return {
    id: a.id,
    needs: { ...a.needs },
    position: [a.position.x, a.position.y, a.position.z],
    opinions: { ...a.opinions },
    opinionOfLeader: a.opinionOfLeader,
    contribution: { ...a.contribution },
    journal: [...a.journal],
    lastAction: a.lastAction,
    affect: { ...a.affect },
    carrying: a.carrying,
    gear: serializeGear(a.gear),
    health: typeof a.health === 'number' ? a.health : 1,
    intent: a.intent,
    notes: a.notes.slice(-24),
    leaderSaid: a.leaderSaid,
    lastLeaderContact: a.lastLeaderContact,
    talkHistory: Array.isArray(a.talkHistory) ? a.talkHistory.slice(-6) : [],
  };
}

/**
 * Restore a snapshot onto an agent.
 * @param {import('./agent.js').Agent} a The agent.
 * @param {Object} raw Previously serialised state.
 * @returns {void}
 */
export function restoreAgent(a, raw) {
  if (!raw || typeof raw !== 'object') return;
  if (raw.needs) Object.assign(a.needs, raw.needs);
  if (Array.isArray(raw.position) && raw.position.length === 3) a.position.fromArray(raw.position);
  if (raw.opinions) a.opinions = { ...raw.opinions };
  if (typeof raw.opinionOfLeader === 'number') a.opinionOfLeader = raw.opinionOfLeader;
  if (raw.contribution) a.contribution = { ...raw.contribution };
  if (Array.isArray(raw.journal)) a.journal = raw.journal.slice(-MEMORY_LIMIT);
  if (typeof raw.lastAction === 'string') a.lastAction = raw.lastAction;
  if (raw.affect) Object.assign(a.affect, raw.affect);
  a.carrying = raw.carrying && typeof raw.carrying === 'object' ? raw.carrying : null;
  a.gear = restoreGear(raw.gear);
  if (typeof raw.health === 'number') a.health = Math.max(0.05, Math.min(1, raw.health));
  a.intent = raw.intent && typeof raw.intent === 'object' ? raw.intent : null;
  if (Array.isArray(raw.notes)) a.notes = raw.notes.filter((n) => n && typeof n.text === 'string').slice(-24);
  if (typeof raw.leaderSaid === 'string') a.leaderSaid = raw.leaderSaid;
  if (typeof raw.lastLeaderContact === 'number') a.lastLeaderContact = raw.lastLeaderContact;
  if (Array.isArray(raw.talkHistory)) a.talkHistory = raw.talkHistory.filter((h) => h && typeof h.text === 'string').slice(-6);
  a.plan = null;
  a.state = 'deciding';
}
