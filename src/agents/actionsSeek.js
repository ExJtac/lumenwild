/**
 * @file Going to look for someone who has been away too long.
 *
 * `trackAway` runs once per society update: anyone farther than
 * `AWAY_RADIUS` from the hearth, awake and free, for longer than `AWAY_TIME`
 * is *missing*, and the chronicle says so once. Their partner, or failing
 * that whoever thinks best of them, gets the `seek` action: walk to where
 * they are, and on finding them both are glad of it and both head home. A
 * missing person who wanders home unaided is noted as back. One seeker per
 * missing person; nothing here allocates per tick beyond a few numbers.
 *
 * @module agents/actionsSeek
 */

import { DAY_SECONDS } from '../core/constants.js';
import { asleep } from './rest.js';
import { spark } from './affect.js';
import { findPath } from './pathfind.js';

/** Cells from the hearth past which someone counts as away. @type {number} */
export const AWAY_RADIUS = 30;
/** In-game seconds away before they are missed: a third of a day. @type {number} */
export const AWAY_TIME = DAY_SECONDS / 3;
/** Cells within which a seeker has found them. @type {number} */
export const FOUND_RANGE = 5;
/** Walks to the last known spot before a seeker gives up for a while. @type {number} */
const MAX_TRIES = 4;
/** In-game seconds before another seeker sets out after a failed search. @type {number} */
const COOLDOWN = DAY_SECONDS / 8;
/** How long the pull home lasts once found, in in-game seconds. @type {number} */
const HOME_HOLD = 600;
/** Compass words by octant, clockwise from north (-z). @type {ReadonlyArray<string>} */
const COMPASS = Object.freeze(['north', 'northeast', 'east', 'southeast', 'south', 'southwest', 'west', 'northwest']);

/**
 * Whether someone can be counted away, or can go looking for another.
 * @param {Object} a An inhabitant.
 * @returns {boolean} Awake and free.
 */
const free = (a) => !asleep(a) && !a.jailed && !a.exiled && !a.possessed;

/**
 * Squared distance from the hearth.
 * @param {Object} a An inhabitant.
 * @param {{x:number,z:number}} hearth The hearth.
 * @returns {number} Cells squared.
 */
const far2 = (a, hearth) => (a.position.x - hearth.x) ** 2 + (a.position.z - hearth.z) ** 2;

/**
 * A word for the time of day at an in-game second.
 * @param {number} t In-game seconds.
 * @returns {string} morning, midday, afternoon, evening or night.
 */
export function timeWord(t) {
  const p = ((t % DAY_SECONDS) + DAY_SECONDS) % DAY_SECONDS / DAY_SECONDS;
  if (p < 0.22 || p >= 0.82) return 'night';
  if (p < 0.4) return 'morning';
  if (p < 0.58) return 'midday';
  if (p < 0.72) return 'afternoon';
  return 'evening';
}

/**
 * Where someone is, relative to the hearth.
 * @param {Object} a An inhabitant.
 * @param {{x:number,z:number}} hearth The hearth.
 * @returns {string} "out to the northeast".
 */
export function placeWord(a, hearth) {
  const dx = a.position.x - hearth.x, dz = a.position.z - hearth.z;
  const octant = ((Math.round(Math.atan2(dx, -dz) / (Math.PI / 4)) % 8) + 8) % 8;
  return `out to the ${COMPASS[octant]}`;
}

/**
 * Keep the away timers and the missing flags current. Call once per society update.
 * @param {import('./society.js').Society} society The people.
 * @returns {void}
 */
export function trackAway(society) {
  const hearth = society.settlement.hearth;
  const r2 = AWAY_RADIUS * AWAY_RADIUS;
  const now = society.elapsed;
  for (const a of society.agents) {
    if (a.awaySince === undefined) { a.awaySince = -1; a.missing = false; a.seekerId = null; a.seekTries = 0; a.seekAgainAt = 0; }
    const away = free(a) && far2(a, hearth) > r2;
    if (away) {
      if (a.awaySince < 0) a.awaySince = now;
      else if (!a.missing && now - a.awaySince > AWAY_TIME) {
        a.missing = true; a.seekerId = null; a.seekTries = 0;
        society.log.record('event', a.id, `${a.name} has been gone since ${timeWord(a.awaySince)}.`, { phase: 'missing', since: a.awaySince, x: Math.round(a.position.x), z: Math.round(a.position.z) });
      }
    } else {
      if (a.missing) {
        a.missing = false; a.seekerId = null;
        society.log.record('event', a.id, `${a.name} is back.`, { phase: 'returned' });
      }
      a.awaySince = -1;
    }
  }
}

/**
 * Who should go after a missing person: their partner, else whoever thinks best of them.
 * @param {Object} y The missing person.
 * @param {Object} ctx Sim context.
 * @returns {Object|null} The seeker, or null when nobody is fit to go.
 */
export function seekerFor(y, ctx) {
  const society = ctx.society;
  const hearth = society.settlement.hearth;
  const r2 = AWAY_RADIUS * AWAY_RADIUS;
  const fit = (o) => o !== y && free(o) && far2(o, hearth) <= r2;
  const rel = society.relations;
  const partner = rel && typeof rel.partnerOf === 'function' ? rel.partnerOf(y) : null;
  if (partner && fit(partner)) return partner;
  let best = null, bestV = -Infinity;
  for (const o of society.agents) {
    if (!fit(o)) continue;
    const v = o.opinions[y.id] === undefined ? 0 : o.opinions[y.id];
    if (v > bestV) { bestV = v; best = o; }
  }
  return best;
}

/**
 * The missing person this seeker is the one to go after, if any.
 * @param {Object} a A would-be seeker.
 * @param {Object} ctx Sim context.
 * @returns {Object|null} The missing person, or null.
 */
function questFor(a, ctx) {
  const now = ctx.society.elapsed;
  for (const y of ctx.society.agents) {
    if (!y.missing || y === a || now < (y.seekAgainAt || 0)) continue;
    if (y.seekerId && y.seekerId !== a.id) continue;
    if (y.seekerId === a.id || seekerFor(y, ctx) === a) return y;
  }
  return null;
}

/**
 * Walk someone straight home: a plan to the hearth with a fresh path.
 * @param {Object} a The inhabitant.
 * @param {Object} ctx Sim context.
 * @returns {void}
 */
export function sendHome(a, ctx) {
  const hearth = ctx.settlement.hearth;
  a.intent = { action: 'warm', until: ctx.society.elapsed + HOME_HOLD };
  a.plan = { action: 'warm', verb: 'heading home', destination: { ...hearth }, dwell: 6, working: false, complete: (agent) => { agent.needs.warmth = Math.min(1, agent.needs.warmth + 0.3); } };
  a.lastAction = 'warm';
  a.verb = a.plan.verb;
  a.midThought = false;
  a.decidedAt = ctx.society.elapsed;
  const cell = { x: Math.floor(a.position.x), y: Math.round(a.position.y), z: Math.floor(a.position.z) };
  a.path = findPath(a.world, cell, hearth, { maxNodes: 900, tolerance: 1 });
  a.state = a.path.length ? 'travelling' : 'acting';
  if (a.state === 'acting') a.dwellLeft = a.plan.dwell;
}

/** @type {ReadonlyArray<Object>} */
export const SEEK_ACTIONS = Object.freeze([
  {
    id: 'seek',
    verb: 'searching',
    // Above routine work, below a load to carry home or an urgent need's remedy.
    score: (a, ctx) => {
      const y = questFor(a, ctx);
      if (!y) return 0;
      const rel = ctx.society.relations;
      const partner = rel && typeof rel.partnerOf === 'function' && rel.partnerOf(a) === y;
      return partner ? 3.2 : 2.9;
    },
    begin: (a, ctx) => {
      const y = questFor(a, ctx);
      if (!y) return { action: 'seek', verb: 'looking about', destination: null, dwell: 2, working: false };
      if (y.seekerId !== a.id) {
        y.seekerId = a.id; y.seekTries = 0;
        ctx.society.log.record('social', a.id, `${a.name} goes looking for ${y.name}.`, { phase: 'seek', about: y.id });
      }
      y.seekTries += 1;
      const first = y.name.split(' ')[0];
      return {
        action: 'seek', verb: `looking for ${first}`,
        destination: { x: Math.floor(y.position.x), y: Math.round(y.position.y), z: Math.floor(y.position.z) },
        dwell: 3, working: false,
        complete: (agent, c) => {
          if (!y.missing || y.seekerId !== agent.id) return;
          const d = agent.position.distanceTo(y.position);
          if (d > FOUND_RANGE) {
            // Not here: try again from where they are now, or give it a rest.
            if (y.seekTries >= MAX_TRIES) { y.seekerId = null; y.seekAgainAt = c.society.elapsed + COOLDOWN; }
            return;
          }
          c.society.log.record('social', agent.id, `${agent.name} found ${y.name} ${placeWord(y, c.settlement.hearth)}.`, { phase: 'found', about: y.id });
          spark(agent, 0.15); spark(y, 0.15);
          agent.bond(y, 0.1); y.bond(agent, 0.1);
          y.missing = false; y.awaySince = -1; y.seekerId = null;
          sendHome(y, c);
          sendHome(agent, c);
        },
      };
    },
  },
]);
