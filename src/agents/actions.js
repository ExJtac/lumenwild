/**
 * @file The action catalogue inhabitants choose from.
 *
 * This is a utility system, not a behaviour tree: every action scores itself
 * against the actor's current needs and personality, and the highest score wins.
 * Emergent daily rhythm comes out of the scoring, not a schedule — the diligent
 * drift to `build`, the lazy to `loaf`, the curious to `explore`, and everyone
 * converges on the hearth when the sun goes down and `warmth` starts falling.
 *
 * Each action exposes `score` and `begin`. `begin` returns a plan the agent's
 * runner executes: a destination to walk to, a dwell time, and a completion hook.
 *
 * @module agents/actions
 */

import { MAT } from '../core/constants.js';
import { URGENT } from './needs.js';
import { want } from './score.js';
import { SOCIAL_ACTIONS } from './actionsSocial.js';
import { CRAFT_ACTIONS } from './actionsCraft.js';
import { FARM_ACTIONS, foodStock, takeFood } from './actionsFarm.js';
import { RELATE_ACTIONS } from './actionsRelate.js';
import { LAW_ACTIONS } from './actionsLaw.js';
import { SEEK_ACTIONS } from './actionsSeek.js';
import { RAVE_ACTIONS } from './actionsRave.js';
import { EVENING_ACTIONS } from './actionsEvening.js';
import { WORK_ACTIONS, workScale } from './health.js';
import { harvest, storeSpot, unload } from './work.js';
import { bedFor, sleepLength } from './rest.js';

/**
 * @typedef {Object} Plan
 * @property {string} action Action id.
 * @property {string} verb Present-tense label for the UI.
 * @property {{x:number,y:number,z:number}|null} destination Where to stand.
 * @property {number} dwell Seconds spent once arrived.
 * @property {boolean} working Whether this counts as labour for need decay.
 * @property {Function} [complete] Applied to (agent, ctx) on finish.
 */

/** @type {ReadonlyArray<Object>} */
export const ACTIONS = Object.freeze([
  {
    id: 'rest',
    verb: 'resting',
    // After dusk a bed is the obvious choice for anyone not on watch; by day only the exhausted nap.
    score: (a, ctx) => want(a.needs.energy) * 1.5 + (ctx.night ? 1.1 : -0.3) - (a.traits.diligence - 0.5) * 0.25,
    begin: (a, ctx) => ({
      action: 'rest', verb: ctx.night ? 'sleeping' : 'napping', sleep: ctx.night,
      // Sleep runs until dawn; a nap is an hour. Recovery is continuous (rest.js), so a broken night still counts.
      destination: ctx.night ? bedFor(a, ctx.settlement, ctx.society.agents.indexOf(a)) : ctx.settlement.restSpot(a),
      dwell: ctx.night ? sleepLength(ctx.society.phase) : 60, working: false,
      complete: (agent) => { agent.needs.safety = Math.min(1, agent.needs.safety + 0.1); },
    }),
  },
  {
    id: 'relax',
    verb: 'sitting by the fire',
    // Weariness of the spirit, not just the body: an hour by the hearth, by day, with whoever is there.
    score: (a, ctx) => (ctx.night ? 0 : a.affect.weariness * 1.1 + (1 - a.affect.contentment) * 0.4 - (a.traits.diligence - 0.5) * 0.35),
    begin: (a, ctx) => ({
      action: 'relax', verb: 'sitting by the fire', destination: ctx.settlement.standNear(ctx.settlement.hearth), dwell: 45, working: false,
      complete: (agent) => { agent.needs.belonging = Math.min(1, agent.needs.belonging + 0.08); },
    }),
  },
  {
    id: 'eat',
    verb: 'eating',
    score: (a, ctx) => want(a.needs.nourishment) * 1.8 * (foodStock(ctx.settlement.stock) > 0 ? 1 : 0.15),
    begin: (a, ctx) => ({
      action: 'eat', verb: 'eating at the hearth',
      destination: ctx.settlement.hearth, dwell: 7, working: false,
      complete: (agent, c) => {
        // Forage first, then grain, meat, fish, eggs — whichever the larder holds.
        const ate = takeFood(c.settlement);
        agent.needs.nourishment = Math.min(1, agent.needs.nourishment + (ate ? 0.55 : 0.08));
        agent.needs.belonging = Math.min(1, agent.needs.belonging + 0.12);
      },
    }),
  },
  {
    id: 'drink',
    verb: 'drinking',
    score: (a, ctx) => (ctx.settlement.waterSpot(a) ? want(a.needs.hydration) * 1.9 : 0),
    begin: (a, ctx) => ({
      action: 'drink', verb: 'drinking at the water',
      destination: ctx.settlement.waterSpot(a), dwell: 5, working: false,
      complete: (agent) => { agent.needs.hydration = Math.min(1, agent.needs.hydration + 0.7); },
    }),
  },
  {
    id: 'warm',
    verb: 'warming up',
    score: (a, ctx) => want(a.needs.warmth) * 1.4 + (ctx.night ? 0.2 : -0.2),
    begin: (a, ctx) => ({
      action: 'warm', verb: 'warming by the hearth',
      destination: ctx.settlement.hearth, dwell: 10, working: false,
      complete: (agent) => {
        agent.needs.warmth = Math.min(1, agent.needs.warmth + 0.6);
        agent.needs.safety = Math.min(1, agent.needs.safety + 0.2);
      },
    }),
  },
  {
    id: 'forage',
    verb: 'foraging',
    score: (a, ctx) => {
      const scarcity = want(Math.min(1, ctx.settlement.stock.forage / 12));
      const role = a.role === 'forager' || a.role === 'cook' ? 0.4 : 0;
      return (scarcity * 1.2 + want(a.needs.nourishment) * 0.6 + role) * (0.35 + a.traits.diligence * 0.9);
    },
    begin: (a, ctx) => {
      const spot = ctx.settlement.resourceSpot(a, MAT.MOSS);
      return {
      action: 'forage', verb: 'foraging the mosslands',
      destination: spot, cell: spot.cell || null, cellMaterial: MAT.MOSS, dwell: 9, working: true,
      complete: (agent, c, plan) => { harvest(agent, c, plan); },
      };
    },
  },
  {
    id: 'timber',
    verb: 'cutting emberwood',
    score: (a, ctx) => {
      const need = want(Math.min(1, ctx.settlement.stock.timber / 16));
      const role = a.role === 'mason' || a.role === 'digger' ? 0.3 : 0;
      return (need * 1.1 + role) * (0.3 + a.traits.diligence * 0.95) * (ctx.settlement.stock.timber > 40 ? 0.2 : 1);
    },
    begin: (a, ctx) => {
      const spot = ctx.settlement.resourceSpot(a, MAT.EMBERWOOD);
      return {
      action: 'timber', verb: 'cutting emberwood',
      destination: spot, cell: spot.cell || null, cellMaterial: MAT.EMBERWOOD, dwell: 11, working: true,
      complete: (agent, c, plan) => { harvest(agent, c, plan); },
      };
    },
  },
  {
    id: 'quarry',
    verb: 'quarrying',
    score: (a, ctx) => {
      const need = want(Math.min(1, ctx.settlement.stock.stone / 20));
      const role = a.role === 'mason' || a.role === 'digger' ? 0.45 : 0;
      return ((need * 1.05 + role) * (0.25 + a.traits.diligence * 1.0) + a.traits.grit * 0.1) * (ctx.settlement.stock.stone > 60 ? 0.2 : 1);
    },
    begin: (a, ctx) => {
      const spot = ctx.settlement.resourceSpot(a, MAT.CHALKRIB);
      return {
      action: 'quarry', verb: 'quarrying chalkrib',
      destination: spot, cell: spot.cell || null, cellMaterial: MAT.CHALKRIB, dwell: 12, working: true,
      complete: (agent, c, plan) => { harvest(agent, c, plan); },
      };
    },
  },
  {
    id: 'delve',
    verb: 'delving for lumen',
    score: (a, ctx) => {
      const appetite = ctx.settlement.stock.lumen < 6 ? 0.7 : 0.2;
      const role = a.role === 'tinker' || a.role === 'digger' ? 0.5 : 0;
      return (appetite + role) * (0.2 + a.traits.curiosity * 0.9) * (0.3 + a.traits.grit * 0.8) * (ctx.settlement.stock.lumen > 20 ? 0.2 : 1);
    },
    begin: (a, ctx) => {
      const spot = ctx.settlement.resourceSpot(a, MAT.LUMEN);
      return {
      action: 'delve', verb: 'delving for lumen',
      destination: spot, cell: spot.cell || null, cellMaterial: MAT.LUMEN, dwell: 16, working: true,
      complete: (agent, c, plan) => { harvest(agent, c, plan); },
      };
    },
  },
  {
    id: 'haul',
    verb: 'hauling',
    // A loaded gatherer walks it home before anything else short of collapse.
    score: (a) => (a.carrying ? 3.5 : 0),
    begin: (a, ctx) => ({
      action: 'haul', verb: `carrying ${a.carrying ? a.carrying.key : 'a load'} to the store`,
      destination: storeSpot(ctx.settlement), dwell: 2, working: true,
      complete: (agent, c) => { unload(agent, c); },
    }),
  },
  {
    id: 'build',
    verb: 'building',
    score: (a, ctx) => {
      if (!ctx.settlement.hasWork()) return 0;
      const role = a.role === 'mason' ? 0.6 : a.role === 'apprentice' ? 0.3 : 0;
      const next = ctx.settlement.queue.find((c) => !ctx.settlement.claimed.has(`${c.x},${c.y},${c.z}`));
      const repair = next && next.repair ? 0.4 : 0;
      return (0.5 + role + want(a.needs.purpose) * 0.9) * (0.2 + a.traits.diligence * 1.1) + repair;
    },
    begin: (a, ctx) => {
      const site = ctx.settlement.claimWork(a);
      return {
        action: 'build', verb: site ? (site.repair ? site.label : 'raising the ' + site.label) : 'building',
        destination: site ? site.stand : ctx.settlement.hearth, dwell: 8, working: true,
        complete: (agent, c) => {
          if (site) c.settlement.completeWork(site, agent);
          agent.needs.purpose = Math.min(1, agent.needs.purpose + 0.3);
        },
      };
    },
  },
  ...SOCIAL_ACTIONS,
  ...CRAFT_ACTIONS,
  ...FARM_ACTIONS,
  ...RELATE_ACTIONS,
  ...LAW_ACTIONS,
  ...SEEK_ACTIONS,
  ...RAVE_ACTIONS,
  ...EVENING_ACTIONS,
]);

/** Which action answers which need. @type {Object<string, string>} */
export const FIXES = Object.freeze({ energy: 'rest', nourishment: 'eat', hydration: 'drink', warmth: 'warm', belonging: 'socialise', safety: 'patrol', purpose: 'build' });

/**
 * Pick the best action for an agent right now.
 * @param {Object} agent The agent choosing.
 * @param {Object} ctx Sim context: { night, settlement, society }.
 * @returns {{action: Object, score: number, ranked: Array}} The winner and the field.
 */
export function chooseAction(agent, ctx) {
  const ranked = [];
  const pressing = agent.pressing;
  const fix = pressing.value < URGENT ? FIXES[pressing.key] : null;
  for (const action of ACTIONS) {
    let score = 0;
    try {
      score = action.score(agent, ctx) || 0;
    } catch {
      score = 0;
    }
    // The hurt still work, at half the pull.
    if (WORK_ACTIONS.has(action.id)) score *= workScale(agent);
    // Mild hysteresis: repeating the last action is slightly cheaper than
    // switching, which stops agents oscillating between two close options.
    if (agent.lastAction === action.id) score += 0.08;
    // An urgent need's remedy is not one option among many; it is the point.
    if (fix && action.id === fix) score += 1.4 * (1 - pressing.value / URGENT);
    // What their mind decided it wanted, while that still holds.
    if (agent.intent && agent.intent.action === action.id && ctx.society.elapsed < agent.intent.until) score += 0.7;
    // An objective in force is an idea, not an order: a lean the size of a role affinity.
    if (ctx.society.envelope) score += ctx.society.envelope.objectiveBias(action.id);
    ranked.push({ id: action.id, score, action });
  }
  ranked.sort((a, b) => b.score - a.score);
  return { action: ranked[0].action, score: ranked[0].score, ranked };
}

/**
 * Find an action definition by id.
 * @param {string} id Action id.
 * @returns {Object|undefined} The action.
 */
export const actionById = (id) => ACTIONS.find((a) => a.id === id);
