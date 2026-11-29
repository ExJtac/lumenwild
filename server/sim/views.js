/**
 * @file Plain views of the host: what goes down the stream and what
 * `/api/world` reports. Kept apart from `host.js` so the host stays within
 * its line budget and the wire shapes are in one readable place.
 * @module server/sim/views
 */

import { tickRow, vitalsRow } from './stream.js';
import { emotionStats } from './emotion.js';

/**
 * A plain copy of a council member for the wire.
 * @param {Object} m The agent.
 * @returns {Object} { id, name, role, epithet, mood, traits }.
 */
export const memberView = (m) => ({ id: m.id, name: m.name, role: m.role, epithet: m.persona ? m.persona.epithet : '', mood: m.mood, traits: m.traits });

/**
 * The open sitting as plain data, members included by name.
 * @param {import('../../src/council/council.js').Council} council The council.
 * @returns {Object|null} The view, or null with nothing on the floor.
 */
export function sessionView(council) {
  const s = council.session;
  if (!s) return null;
  const { members, voters, ...rest } = s;
  return { ...rest, members: members.map(memberView) };
}

/**
 * The half-second row set.
 * @param {import('./host.js').Host} host The world.
 * @returns {Object} Tick payload.
 */
export function tickView(host) {
  const s = host.society;
  const view = { t: s.elapsed, phase: host.phase, night: s.night, a: s.agents.map(tickRow), stock: { ...s.settlement.stock }, summons: s.summons || null, viewers: host.hub.size, ticker: host.ticker || '' };
  const guests = host.town && host.town.guests;
  if (guests && guests.present) view.g = guests.rows();
  return view;
}

/**
 * The slower rows: verbs, thoughts, needs, feelings, health.
 * @param {import('./host.js').Host} host The world.
 * @returns {Object} Vitals payload.
 */
export function vitalsView(host) {
  return { a: host.society.agents.map(vitalsRow) };
}

/**
 * The minute's full layer state.
 * @param {import('./host.js').Host} host The world.
 * @returns {Object} State payload.
 */
export function stateView(host) {
  host.version += 1;
  return {
    version: host.version, society: host.society.serialize(), council: host.council.serialize(), systems: host.systems.serialize(),
    town: host.town.serialize(), session: sessionView(host.council), standing: host.council.standing,
    guests: host.town && host.town.guests ? { list: host.town.guests.list(), rows: host.town.guests.rows() } : null,
  };
}

/**
 * The `hello` payload for a new stream.
 * @param {import('./host.js').Host} host The world.
 * @returns {Object} Hello payload.
 */
export function hello(host) {
  return { seed: host.world.seed, elapsed: host.society.elapsed, phase: host.phase, version: host.version, session: sessionView(host.council), standing: host.council.standing };
}

/**
 * Public facts for `/api/world`, including whether the world is actually
 * landing on disk and what the minds are costing.
 * @param {import('./host.js').Host} host The world.
 * @returns {Object} Facts.
 */
export function info(host) {
  const s = host.society;
  return {
    seed: host.world.seed, elapsed: s.elapsed, day: host.day, population: s.agents.length, phase: host.phase,
    viewers: host.hub.size, upSince: host.startedAt, minds: host.minds.turns, mindBudget: host.minds.status(), restored: host.restored,
    saved: host.store.lastSavedAt, saves: host.store.saves, saveFailures: host.store.failures, errors: host.errors,
    memory: host.memory.status(), emotions: emotionStats(), decisions: host.ledger.recent().length,
    report: host.observatory ? host.observatory.status() : null,
  };
}
