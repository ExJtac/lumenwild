/**
 * @file Saving and restoring the law, and where the jail stands.
 *
 * Split out of `law.js` so the dissent machine stays under its line budget.
 * Sentences live on the agents (`jailed`, `exiled`) but are saved here, with
 * the law, so `agentState.js` need not know a jail exists.
 *
 * @module council/lawState
 */

import { jailCell, jailDoorstep } from '../agents/blueprintsLaw.js';
import { floorAt } from '../agents/pathfind.js';

/** Accusations kept. @type {number} */
export const ACCUSATIONS_KEPT = 20;

/**
 * Ground a planned cell on the walkable floor near the hearth height.
 * @param {import('./law.js').Law} law The law, for the world.
 * @param {{x:number,y:number,z:number}} spot Planned cell.
 * @returns {{x:number,y:number,z:number}} The standable cell.
 */
function grounded(law, spot) {
  const y = floorAt(law.society.world, spot.x, spot.z, spot.y);
  return y >= 0 ? { x: spot.x, y, z: spot.z } : spot;
}

/**
 * Where a prisoner stands.
 * @param {import('./law.js').Law} law The law.
 * @returns {{x:number,y:number,z:number}} The jail's interior cell.
 */
export function jailSpotFor(law) {
  return grounded(law, jailCell(law.society.settlement.hearth));
}

/**
 * Where a released prisoner is let out.
 * @param {import('./law.js').Law} law The law.
 * @returns {{x:number,y:number,z:number}} The cell outside the jail's south wall.
 */
export function doorstepFor(law) {
  return grounded(law, jailDoorstep(law.society.settlement.hearth));
}

/**
 * Snapshot the law: dissent, sentences, accusations, cooling.
 * @param {import('./law.js').Law} law The law.
 * @returns {Object} Serialisable state.
 */
export function serializeLaw(law) {
  const jailed = [];
  const exiled = [];
  for (const a of law.society.agents) {
    if (a.jailed) jailed.push([a.id, a.jailed]);
    if (a.exiled) exiled.push([a.id, a.exiled]);
  }
  return { dissent: [...law.dissent], jailed, exiled, accusations: law.accusations.slice(-ACCUSATIONS_KEPT), cooling: law.cooling, trial: law.trial, seq: law.seq };
}

/**
 * Restore a snapshot, putting sentences back on the people serving them.
 * @param {import('./law.js').Law} law The law.
 * @param {Object} raw Previously serialised state.
 * @returns {void}
 */
export function restoreLaw(law, raw) {
  if (!raw || typeof raw !== 'object') return;
  if (Array.isArray(raw.dissent)) law.dissent = new Map(raw.dissent.filter((e) => Array.isArray(e) && typeof e[1] === 'number'));
  for (const a of law.society.agents) { a.jailed = null; a.exiled = null; }
  const put = (list, key) => {
    if (!Array.isArray(list)) return;
    for (const [id, value] of list) { const agent = law.society.byId(id); if (agent && value && value.spot) agent[key] = value; }
  };
  put(raw.jailed, 'jailed');
  put(raw.exiled, 'exiled');
  if (Array.isArray(raw.accusations)) law.accusations = raw.accusations.filter((a) => a && typeof a.accused === 'string' && Array.isArray(a.witnesses));
  if (typeof raw.cooling === 'number') law.cooling = raw.cooling;
  if (typeof raw.seq === 'number') law.seq = raw.seq;
  // A session never survives a save; the trial reopens from its accusation.
  law.trial = null;
}
