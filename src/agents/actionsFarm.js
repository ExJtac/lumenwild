/**
 * @file The farming half of the action set: shearing, milking, sowing,
 * tending, reaping, butchering, hunting and fishing. Merged into `ACTIONS`
 * by `actions.js`. Every action reads `ctx.society.farm` and
 * `ctx.society.fauna` and scores zero when either is missing, so the
 * settlement runs unchanged before they are wired in.
 *
 * Yields ride home in the gatherer's pack: `haul` takes over from there.
 *
 * @module agents/actionsFarm
 */

import { want } from './score.js';
import { grudge } from './affect.js';
import { STATE } from '../fauna/steer.js';

/** Stock keys that feed people, in the order the hearth draws them down. */
export const FOOD_ORDER = Object.freeze(['forage', 'grain', 'meat', 'fish', 'eggs']);
/** In-game seconds between shearings of one sheep. @type {number} */
export const WOOL_EVERY = 600;
/** In-game seconds between milkings of one cow. @type {number} */
export const MILK_EVERY = 300;
/** Food below which the settlement will butcher. @type {number} */
const BUTCHER_BELOW = 6;
/** A herd smaller than this is not slaughtered. @type {number} */
const BUTCHER_HERD_MIN = 3;
/** Cells within which a hunter notices deer. @type {number} */
const HUNT_RANGE = 40;
/** Cells within which an animal must still be at the end of a dwell. @type {number} */
const REACH = 5;

/**
 * Food on hand across every edible stock.
 * @param {Object<string, number>} stock The settlement's stores.
 * @returns {number} Portions.
 */
export const foodStock = (stock) => FOOD_ORDER.reduce((n, k) => n + (stock[k] || 0), 0);

/**
 * Take one portion from the stores, forage first, then grain, meat, fish, eggs.
 * @param {import('./settlement.js').Settlement} settlement The settlement.
 * @returns {string|null} The key eaten, or null when the larder is bare.
 */
export function takeFood(settlement) {
  for (const key of FOOD_ORDER) if (settlement.take(key, 1)) return key;
  return null;
}

const foodWant = (ctx) => want(Math.min(1, foodStock(ctx.settlement.stock) / 12));
const farmOf = (ctx) => (ctx.society && ctx.society.farm) || null;
const herdOf = (ctx, id) => { const f = ctx.society && ctx.society.fauna; return f && f.herds ? f.herds.get(id) || null : null; };
const effort = (a) => 0.3 + a.traits.diligence * 0.9;
const now = (ctx) => (ctx.society && ctx.society.elapsed) || 0;
const standBy = (ctx, herd, i) => ctx.settlement.standNear({ x: Math.floor(herd.x[i]), y: Math.round(herd.y[i]), z: Math.floor(herd.z[i]) });
const load = (agent, key, amount, from) => { agent.carrying = { key, amount, from }; agent.credit(key, amount); };
const say = (ctx, agent, text, data) => { if (ctx.society && ctx.society.log) ctx.society.log.record('work', agent.id, text, data); };

/**
 * Nearest animal of a herd to an agent whose yield clock has run down.
 * @param {import('../fauna/herd.js').Herd|null} herd The herd.
 * @param {Object} agent Who is looking.
 * @param {number} t In-game seconds now.
 * @param {number} every Seconds between yields.
 * @param {number} radius Cells.
 * @returns {number} Animal index, or -1.
 */
function readyAnimal(herd, agent, t, every, radius) {
  if (!herd) return -1;
  let best = -1;
  let bestD = radius * radius;
  for (let i = 0; i < herd.count; i += 1) {
    if (t - herd.yieldClock[i] < every && herd.yieldClock[i] !== 0) continue;
    const d = (herd.x[i] - agent.position.x) ** 2 + (herd.z[i] - agent.position.z) ** 2;
    if (d < bestD) { bestD = d; best = i; }
  }
  return best;
}

/**
 * Build a collect-from-animal action: walk to a ready animal, dwell, take its yield.
 * @param {Object} spec { id, verb, species, key, amount, every, dwell, roles, line }.
 * @returns {Object} An action.
 */
function yieldAction(spec) {
  return {
    id: spec.id,
    verb: spec.verb,
    score: (a, ctx) => {
      if (readyAnimal(herdOf(ctx, spec.species), a, now(ctx), spec.every, 60) < 0) return 0;
      const role = spec.roles.includes(a.role) ? 0.6 : 0.05;
      return (role + want(Math.min(1, (ctx.settlement.stock[spec.key] || 0) / 8)) * 0.4) * effort(a);
    },
    begin: (a, ctx) => {
      const herd = herdOf(ctx, spec.species);
      const i = readyAnimal(herd, a, now(ctx), spec.every, 60);
      return {
        action: spec.id, verb: spec.verb, destination: i >= 0 ? standBy(ctx, herd, i) : ctx.settlement.hearth, dwell: spec.dwell, working: true,
        complete: (agent, c) => {
          const h = herdOf(c, spec.species);
          const j = readyAnimal(h, agent, now(c), spec.every, REACH);
          if (j < 0) { say(c, agent, `${agent.name} found no ${spec.species} ready.`, { action: spec.id }); return; }
          h.yieldClock[j] = Math.max(1, now(c));
          load(agent, spec.key, spec.amount, spec.verb);
          say(c, agent, `${agent.name} ${spec.line} ${spec.amount} ${spec.key}.`, { action: spec.id, key: spec.key, amount: spec.amount });
        },
      };
    },
  };
}

/** Plots by what they need next. */
const plotNeeding = (farm, test) => (farm ? farm.plots.find(test) || null : null);
const canSow = (farm, ctx) => farm && (farm.freeSeeds > 0 || (ctx.settlement.stock.grain || 0) >= 1);

/**
 * Witnesses with a soft heart resent a slaughter.
 * @param {Object} agent The butcher.
 * @param {Object} ctx Sim context.
 * @returns {number} How many took it badly.
 */
function upsetWitnesses(agent, ctx) {
  let n = 0;
  for (const other of ctx.society.agents) {
    if (other === agent || other.traits.warmth < 0.65 || other.position.distanceTo(agent.position) > 8) continue;
    grudge(other, 0.15);
    if (typeof other.remember === 'function') other.remember(`I watched ${agent.name} do the killing. I did not like it.`);
    n += 1;
  }
  return n;
}

/** @type {ReadonlyArray<Object>} */
export const FARM_ACTIONS = Object.freeze([
  yieldAction({ id: 'shear', verb: 'shearing a sheep', species: 'sheep', key: 'wool', amount: 2, every: WOOL_EVERY, dwell: 8, roles: ['herder'], line: 'sheared' }),
  yieldAction({ id: 'milk', verb: 'milking a cow', species: 'cow', key: 'milk', amount: 1, every: MILK_EVERY, dwell: 8, roles: ['herder'], line: 'milked, and carries' }),
  {
    id: 'plant',
    verb: 'sowing',
    score: (a, ctx) => {
      const farm = farmOf(ctx);
      if (!canSow(farm, ctx) || !plotNeeding(farm, (p) => farm.emptyCells(p).length > 0)) return 0;
      const role = a.role === 'forager' ? 0.5 : a.role === 'herder' ? 0.3 : 0.05;
      return (role + foodWant(ctx) * 0.8) * effort(a);
    },
    begin: (a, ctx) => {
      const farm = farmOf(ctx);
      const plot = plotNeeding(farm, (p) => farm.emptyCells(p).length > 0);
      const index = plot ? farm.emptyCells(plot)[0] : -1;
      return {
        action: 'plant', verb: 'sowing the plot', destination: plot ? farm.standAt(plot, index) : ctx.settlement.hearth, dwell: 6, working: true,
        complete: (agent, c) => {
          const f = farmOf(c);
          if (!f || !plot || !f.plots.includes(plot) || !f.emptyCells(plot).length) return;
          if (f.freeSeeds > 0) f.freeSeeds -= 1;
          else if (!c.settlement.take('grain', 1)) return;
          const cell = f.emptyCells(plot)[0];
          f.plant(plot, cell);
          agent.credit('sown', 1);
          agent.needs.purpose = Math.min(1, agent.needs.purpose + 0.1);
          say(c, agent, `${agent.name} sowed a row at the plot.`, { action: 'plant', x: plot.x, z: plot.z });
        },
      };
    },
  },
  {
    id: 'tend',
    verb: 'tending the crops',
    score: (a, ctx) => {
      const farm = farmOf(ctx);
      if (!plotNeeding(farm, (p) => farm.growingCount(p) > 0 && !farm.isTended(p))) return 0;
      const role = a.role === 'herder' ? 0.5 : a.role === 'forager' ? 0.25 : 0.05;
      return (role + foodWant(ctx) * 0.5) * effort(a);
    },
    begin: (a, ctx) => {
      const farm = farmOf(ctx);
      const plot = plotNeeding(farm, (p) => farm.growingCount(p) > 0 && !farm.isTended(p));
      return {
        action: 'tend', verb: 'tending the crops', destination: plot ? farm.standAt(plot) : ctx.settlement.hearth, dwell: 10, working: true,
        complete: (agent, c) => {
          const f = farmOf(c);
          if (!f || !plot || !f.plots.includes(plot)) return;
          f.tend(plot);
          agent.needs.purpose = Math.min(1, agent.needs.purpose + 0.12);
          say(c, agent, `${agent.name} weeded and watered the plot.`, { action: 'tend', x: plot.x, z: plot.z });
        },
      };
    },
  },
  {
    id: 'reap',
    verb: 'reaping',
    score: (a, ctx) => {
      const farm = farmOf(ctx);
      if (!plotNeeding(farm, (p) => farm.ripeCount(p) > 0)) return 0;
      const role = a.role === 'cook' || a.role === 'forager' ? 0.6 : 0.15;
      return (role + foodWant(ctx) * 1.2 + 0.2) * effort(a);
    },
    begin: (a, ctx) => {
      const farm = farmOf(ctx);
      const plot = plotNeeding(farm, (p) => farm.ripeCount(p) > 0);
      return {
        action: 'reap', verb: 'reaping the grain', destination: plot ? farm.standAt(plot) : ctx.settlement.hearth, dwell: 9, working: true,
        complete: (agent, c) => {
          const f = farmOf(c);
          if (!f || !plot || !f.plots.includes(plot)) return;
          const grain = f.harvestPlot(plot);
          if (!grain) { say(c, agent, `${agent.name} found the plot already reaped.`, { action: 'reap' }); return; }
          load(agent, 'grain', grain, 'reaping');
          say(c, agent, `${agent.name} reaped ${grain} grain.`, { action: 'reap', amount: grain, x: plot.x, z: plot.z });
        },
      };
    },
  },
  {
    id: 'butcher',
    verb: 'butchering',
    score: (a, ctx) => {
      const stock = ctx.settlement.stock;
      if ((stock.forage || 0) + (stock.grain || 0) >= BUTCHER_BELOW) return 0;
      const herd = ['pig', 'sheep'].map((id) => herdOf(ctx, id)).find((h) => h && h.count > BUTCHER_HERD_MIN);
      if (!herd) return 0;
      const role = a.role === 'cook' ? 0.5 : a.role === 'herder' ? 0.2 : 0;
      return (role + foodWant(ctx) * 1.2) * effort(a) * (0.6 + (1 - a.traits.warmth) * 0.6);
    },
    begin: (a, ctx) => {
      const herd = ['pig', 'sheep'].map((id) => herdOf(ctx, id)).find((h) => h && h.count > BUTCHER_HERD_MIN);
      const i = herd ? herd.nearest(a.position.x, a.position.z, 60) : -1;
      return {
        action: 'butcher', verb: herd ? `butchering a ${herd.species.label.toLowerCase()}` : 'butchering', destination: i >= 0 ? standBy(ctx, herd, i) : ctx.settlement.hearth, dwell: 10, working: true,
        complete: (agent, c) => {
          if (!herd || herd.count <= BUTCHER_HERD_MIN) return;
          const j = herd.nearest(agent.position.x, agent.position.z, REACH);
          if (j < 0) { say(c, agent, `${agent.name} let the ${herd.species.label.toLowerCase()} run.`, { action: 'butcher' }); return; }
          const kind = herd.species.label.toLowerCase();
          herd.remove(j);
          load(agent, 'meat', 5, 'butchering');
          const upset = upsetWitnesses(agent, c);
          say(c, agent, `${agent.name} slaughtered a ${kind} for the pot. ${herd.count} ${kind === 'sheep' ? 'sheep' : `${kind}s`} left.`, { action: 'butcher', species: herd.species.id, left: herd.count, upset });
        },
      };
    },
  },
  {
    id: 'hunt',
    verb: 'hunting',
    score: (a, ctx) => {
      if (ctx.night || (a.role !== 'scout' && a.role !== 'warden')) return 0;
      const deer = herdOf(ctx, 'deer');
      if (!deer || deer.nearest(a.position.x, a.position.z, HUNT_RANGE) < 0) return 0;
      return (0.45 + foodWant(ctx) * 1.0) * (0.3 + a.traits.grit * 0.9);
    },
    begin: (a, ctx) => {
      const deer = herdOf(ctx, 'deer');
      const i = deer ? deer.nearest(a.position.x, a.position.z, HUNT_RANGE) : -1;
      return {
        action: 'hunt', verb: 'stalking a deer', destination: i >= 0 ? standBy(ctx, deer, i) : ctx.settlement.frontierSpot(a), dwell: 6, working: true,
        complete: (agent, c) => {
          const h = herdOf(c, 'deer');
          const j = h ? h.nearest(agent.position.x, agent.position.z, REACH + 3) : -1;
          if (j < 0) { say(c, agent, `${agent.name} lost the deer's trail.`, { action: 'hunt', hit: false }); return; }
          if (Math.random() < 0.5) {
            h.remove(j);
            load(agent, 'meat', 4, 'the hunt');
            c.settlement.deposit('hide', 1);
            agent.credit('hide', 1);
            say(c, agent, `${agent.name} brought down a deer: 4 meat and a hide.`, { action: 'hunt', hit: true, left: h.count });
          } else {
            h.heading[j] = Math.atan2(h.x[j] - agent.position.x, h.z[j] - agent.position.z);
            h.state[j] = STATE.FLEE;
            h.speed[j] = h.species.speed * 1.6;
            say(c, agent, `${agent.name} loosed at a deer and missed; it bolted.`, { action: 'hunt', hit: false });
          }
        },
      };
    },
  },
  {
    id: 'fish',
    verb: 'fishing',
    score: (a, ctx) => {
      if (!ctx.settlement.waterSpot(a)) return 0;
      const role = a.role === 'cook' ? 0.5 : a.role === 'forager' ? 0.2 : 0.05;
      return (role + foodWant(ctx) * 0.8) * (0.4 + a.traits.diligence * 0.5 + (1 - a.traits.volatility) * 0.2);
    },
    begin: (a, ctx) => ({
      action: 'fish', verb: 'fishing', destination: ctx.settlement.waterSpot(a) || ctx.settlement.hearth, dwell: 14, working: true,
      complete: (agent, c) => {
        if (Math.random() < 0.4) {
          load(agent, 'fish', 2, 'fishing');
          say(c, agent, `${agent.name} landed 2 fish.`, { action: 'fish', amount: 2 });
        } else say(c, agent, `${agent.name} fished and caught nothing.`, { action: 'fish', amount: 0 });
      },
    }),
  },
]);
