/**
 * @file The law's share of the action set: serving a sentence, keeping to exile,
 * running to a fire with water, and a warden bringing the accused in.
 *
 * Merged into `ACTIONS` by `actions.js`. Every action here tolerates the fire
 * and law systems being absent (`ctx.society.fire`, `ctx.society.law`), so the
 * catalogue works before they are wired and in any headless check.
 *
 * @module agents/actionsLaw
 */

import { MAT } from '../core/constants.js';

/** Cells within which anyone will run to douse a fire. @type {number} */
export const DOUSE_RADIUS = 25;
/** Score of serving a sentence: above every need. @type {number} */
const IMPRISON_SCORE = 9;
/** Score of keeping to exile: above every need but a sentence. @type {number} */
const EXILE_SCORE = 8;
/** Score of running to a fire. @type {number} */
const DOUSE_SCORE = 3;
/** Score of a warden making an arrest. @type {number} */
const ARREST_SCORE = 6;

const clamp = (n) => Math.max(0, Math.min(1, n));

/** @type {ReadonlyArray<Object>} */
export const LAW_ACTIONS = Object.freeze([
  {
    id: 'imprison',
    verb: 'in the jail',
    score: (a, ctx) => (a.jailed && ctx.society.elapsed < a.jailed.until ? IMPRISON_SCORE : 0),
    begin: (a) => ({
      action: 'imprison', verb: 'serving a sentence in the jail',
      destination: a.jailed.spot, dwell: 60, working: false,
      complete: (agent) => {
        agent.needs.belonging = clamp(agent.needs.belonging - 0.04);
        agent.needs.purpose = clamp(agent.needs.purpose - 0.03);
      },
    }),
  },
  {
    id: 'exile',
    verb: 'in exile',
    score: (a) => (a.exiled ? EXILE_SCORE : 0),
    begin: (a) => ({
      action: 'exile', verb: 'keeping to exile beyond the ridge',
      destination: a.exiled.spot, dwell: 40, working: false,
      complete: (agent) => {
        agent.needs.belonging = clamp(agent.needs.belonging - 0.03);
        // The exile fends for themselves out there; not well, but they live.
        agent.needs.nourishment = clamp(agent.needs.nourishment + 0.1);
        agent.needs.hydration = clamp((agent.needs.hydration ?? 1) + 0.1);
      },
    }),
  },
  {
    id: 'douse',
    verb: 'dousing a fire',
    score: (a, ctx) => {
      const fire = ctx.society.fire;
      if (!fire || !fire.active || a.jailed || a.exiled) return 0;
      return fire.nearest(a.position, DOUSE_RADIUS) ? DOUSE_SCORE + a.traits.grit * 0.5 : 0;
    },
    begin: (a, ctx) => {
      const fire = ctx.society.fire;
      const cell = fire ? fire.nearest(a.position, DOUSE_RADIUS) : null;
      return {
        action: 'douse', verb: 'running water to the fire',
        destination: cell ? ctx.settlement.standNear(cell) : ctx.settlement.hearth,
        cell: cell || null, cellMaterial: MAT.TIDEWATER, dwell: 5, working: true,
        complete: (agent, c) => {
          if (!cell || !c.society.fire) return;
          const out = c.society.fire.douse(cell.x, cell.y, cell.z);
          if (!out) return;
          agent.needs.safety = clamp(agent.needs.safety + 0.1);
          agent.needs.purpose = clamp(agent.needs.purpose + 0.15);
          agent.remember('I carried water to the fire.');
          c.society.log.record('event', agent.id, `${agent.name} doused the fire at ${cell.x}, ${cell.y}, ${cell.z}.`, { kind: 'fire', event: 'douse', x: cell.x, y: cell.y, z: cell.z, out });
        },
      };
    },
  },
  {
    id: 'watch-arrest',
    verb: 'making an arrest',
    score: (a, ctx) => {
      const law = ctx.society.law;
      if (a.role !== 'warden' || !law || a.jailed || a.exiled) return 0;
      const accusation = law.arrestFor(a);
      return accusation && ctx.society.byId(accusation.accused) ? ARREST_SCORE : 0;
    },
    begin: (a, ctx) => {
      const law = ctx.society.law;
      const accusation = law ? law.arrestFor(a) : null;
      const accused = accusation ? ctx.society.byId(accusation.accused) : null;
      const p = accused ? accused.position : ctx.settlement.hearth;
      return {
        action: 'watch-arrest', verb: accused ? `bringing ${accused.name} in` : 'making an arrest',
        destination: { x: Math.floor(p.x), y: Math.round(p.y), z: Math.floor(p.z) }, dwell: 4, working: true,
        complete: (agent, c) => {
          if (!accusation || !accused || !c.society.law) return;
          c.society.law.arrest(accusation, agent);
        },
      };
    },
  },
]);
