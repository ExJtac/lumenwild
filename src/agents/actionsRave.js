/**
 * @file The nightly rave, as an action.
 *
 * On a festival night (`ravePlanned`: the sky says evening and the calendar
 * says the week is on), the settlement's evening changes shape: one action,
 * `rave`, scores above routine work for anyone awake with the energy for
 * it, and what they do on it depends on the role the night gave them — a DJ
 * on each built stage, a bartender at the bar, a couple of fire dancers in
 * front of the main stage, smokers by the hearth, and everyone else on a
 * floor with or without glowsticks, slipping off to the bar now and then.
 * Roles are chosen once when the night opens, from whoever is up, and
 * forgotten when it closes.
 *
 * Nobody is forced and nobody is expected to last the week: the tired go to
 * bed, the hungry eat, whoever danced the last two nights mostly sits this
 * one out, a bare larder keeps the diligent at their work, and by day, or
 * on any night the festival is not running, the action scores nothing at
 * all — the valley has its own evenings (`actionsEvening`).
 *
 * @module agents/actionsRave
 */

import { DAY_SECONDS } from '../core/constants.js';
import { ravePlanned, VERBS, STAGES, BAR, spotAt } from './rave.js';
import { asleep } from './rest.js';
import { spark } from './affect.js';
import { CRITICAL } from './needs.js';
import { hashUnit } from './quarrel.js';
import { closeFloor, tendLate, tendSurf, surfPlan, stageFront, standAt, openGround, markDanced, partyFatigue, dutyPull, payForLastNight, BEG_DWELL } from './raveNight.js';
import { announceFestival } from './actionsEvening.js';

/** Energy below which nobody dances, and above which the pull is full. A
 * week of nights is only survivable if the bar to go out is a real one. */
export const ENERGY_FLOOR = 0.45, ENERGY_FULL = 0.65;
/** A need this low keeps someone home: at or near critical, they see to it instead. @type {number} */
export const NEED_BAR = CRITICAL + 0.08;
/** The pull of the floor: above routine work and loafing, below a load to haul or an urgent need. @type {number} */
export const RAVE_SCORE = 2.2;
/** The pull while being carried over the crowd: above everything short of a critical need. @type {number} */
const SURF_SCORE = 9;
/** Extra pull for those holding a post: the decks, the bar, the fire. @type {number} */
const POST_BONUS = 0.6;
/** Share of dancers with glowsticks, chance of a bar break per plan, most fire dancers, most smokers. */
const GLOW_SHARE = 0.6, DRINK_CHANCE = 0.2, FIRE_DANCERS = 2, SMOKERS = 3;
/** Guile above which someone would rather smoke by the fire. @type {number} */
const SMOKER_GUILE = 0.6;

/** Whether someone is up and free tonight. @param {Object} a Agent. @returns {boolean} Fit. */
const fit = (a) => !asleep(a) && !a.jailed && !a.exiled && !a.possessed;

/**
 * The night's shared state, kept on the society so a restart recomputes it.
 * @param {import('./society.js').Society} society The people.
 * @returns {Object} `{ open, day, roles, announced, dancers, plans }`.
 */
export function raveState(society) {
  if (!society.rave) {
    society.rave = { open: false, day: -1, roles: new Map(), announced: new Set(), dancers: 0, plans: 0,
      late: false, stayers: new Set(), beggars: new Set(), begged: new Set(), surf: null, surfSlot: -1, surfedAt: new Map() };
  }
  return society.rave;
}

/** Forget the night. @param {Object} s The night's state. @returns {void} */
function reset(s) {
  s.open = false; s.late = false; s.surf = null;
  s.roles.clear(); s.stayers.clear(); s.beggars.clear(); s.begged.clear();
}

/**
 * Hand out tonight's roles from whoever is up.
 * @param {Object} ctx Sim context.
 * @returns {Map<string, {role: string, stage: number}>} Role by agent id.
 */
export function assignRoles(ctx) {
  const roles = new Map();
  const built = ctx.settlement.built;
  const up = ctx.society.agents.filter(fit);
  const taken = new Set();
  const pick = (score, n = 1) => {
    const out = [];
    for (const a of up.slice().sort((p, q) => score(q) - score(p))) { if (out.length >= n) break; if (!taken.has(a.id)) { taken.add(a.id); out.push(a); } }
    return out;
  };
  STAGES.forEach((stage, i) => {
    if (i > 0 && !built.has(stage.id)) return;
    for (const dj of pick((a) => a.traits.curiosity + a.traits.volatility)) roles.set(dj.id, { role: 'dj', stage: i });
  });
  if (built.has(BAR.id)) for (const b of pick((a) => a.traits.warmth)) roles.set(b.id, { role: 'bar', stage: 0 });
  for (const f of pick((a) => a.traits.volatility + a.traits.grit, FIRE_DANCERS)) roles.set(f.id, { role: 'fire', stage: 0 });
  for (const s of up) if (!taken.has(s.id) && s.traits.guile > SMOKER_GUILE && [...roles.values()].filter((r) => r.role === 'smoke').length < SMOKERS) { taken.add(s.id); roles.set(s.id, { role: 'smoke', stage: 0 }); }
  for (const a of up) if (!taken.has(a.id)) roles.set(a.id, floorRole(a, built));
  return roles;
}

/**
 * A dancer's floor and sticks, stable per person per night.
 * @param {Object} a The dancer.
 * @param {Set<string>} built What stands.
 * @returns {{role: string, stage: number}} Role.
 */
function floorRole(a, built) {
  const second = built.has(STAGES[1].id) && hashUnit(`${a.id}:stage`) < 0.3;
  return { role: hashUnit(`${a.id}:glow`) < GLOW_SHARE ? 'glow' : 'dance', stage: second ? 1 : 0 };
}

/**
 * Open or close the night as the sky turns. Called from the scorer, so it
 * runs whenever anyone decides anything.
 * @param {Object} ctx Sim context.
 * @returns {Object} The night's state.
 */
export function tendRave(ctx) {
  const society = ctx.society;
  const s = raveState(society);
  announceFestival(ctx);
  const on = ravePlanned(society, society.phase);
  const today = Math.floor(society.elapsed / DAY_SECONDS);
  if (on && !s.open && today > s.day) {
    reset(s);
    s.open = true; s.day = today; s.announced.clear(); s.dancers = 0; s.plans = 0;
    s.roles = assignRoles(ctx);
    const djs = [...s.roles.entries()].filter(([, r]) => r.role === 'dj').sort((p, q) => p[1].stage - q[1].stage).map(([id]) => id);
    const bar = [...s.roles.entries()].find(([, r]) => r.role === 'bar');
    const dj = djs[0] ? society.byId(djs[0]) : null;
    society.log.record('event', null, dj ? `The floor opens: ${dj.name} takes the main stage.` : 'The floor opens for the night.', { phase: 'rave', event: 'open', dj: djs[0] || null, dj2: djs[1] || null, bartender: bar ? bar[0] : null });
  } else if (!on && s.open && !s.late) {
    // Closing time: an afterparty for whoever has it in them, else the floor empties.
    if (!closeFloor(s, ctx, fit, ENERGY_FLOOR)) {
      society.log.record('event', null, 'The last track fades; the floor empties.', { phase: 'rave', event: 'close', dancers: s.dancers });
      reset(s);
    }
  } else if (s.late && tendLate(s, ctx, fit, ENERGY_FLOOR)) {
    payForLastNight(s, ctx);
    reset(s);
  }
  if (s.open) tendSurf(s, ctx, fit);
  return s;
}

/**
 * Tonight's role for someone, a floor place for a latecomer.
 * @param {Object} s The night's state.
 * @param {Object} a The agent.
 * @param {Set<string>} built What stands.
 * @returns {{role: string, stage: number}} Role.
 */
export const roleOf = (s, a, built) => s.roles.get(a.id) || floorRole(a, built);

/**
 * A spot on a floor, scattered per person and per plan so they shuffle
 * about, and always on open ground: a few angles are tried, then the ring
 * just outside the floor, so nobody dances inside the stage.
 * @param {Object} ctx Sim context. @param {Object} stage A stage. @param {Object} a The dancer. @param {number} salt Varies per plan.
 * @param {number} [inner] Least radius. @param {number} [outer] Most radius.
 * @returns {{x: number, y: number, z: number}} A cell.
 */
export function floorSpot(ctx, stage, a, salt, inner = 1, outer = stage.floor.radius) {
  const hearth = ctx.settlement.hearth, world = ctx.settlement.world;
  const c = spotAt(hearth, stage.floor);
  const span = Math.max(0, outer - inner);
  let first = null;
  for (let k = 0; k < 6; k += 1) {
    const tag = k === 0 ? '' : `:${k}`;
    const angle = hashUnit(`${a.id}:${salt}:a${tag}`) * Math.PI * 2;
    const r = inner + hashUnit(`${a.id}:${salt}:r${tag}`) * span;
    const x = c.x + Math.cos(angle) * r, z = c.z + Math.sin(angle) * r;
    if (!first) first = standAt(world, { x, y: hearth.y, z }, hearth.y);
    if (openGround(world, x, z, hearth.y)) return standAt(world, { x, y: hearth.y, z }, hearth.y);
  }
  for (let k = 0; k < 8; k += 1) {
    const angle = ((k + hashUnit(`${a.id}:${salt}:o`)) / 8) * Math.PI * 2;
    const x = c.x + Math.cos(angle) * (outer + 2.5), z = c.z + Math.sin(angle) * (outer + 2.5);
    if (openGround(world, x, z, hearth.y)) return standAt(world, { x, y: hearth.y, z }, hearth.y);
  }
  return first;
}

/**
 * Where a DJ stands: the top of the stage, or its spot on the ground before it is built.
 * @param {Object} ctx Sim context. @param {Object} stage A stage.
 * @returns {{x: number, y: number, z: number}} A cell.
 */
export function stageTop(ctx, stage) {
  const hearth = ctx.settlement.hearth;
  const c = spotAt(hearth, stage);
  const raised = ctx.settlement.built.has(stage.id);
  return standAt(ctx.settlement.world, c, raised ? hearth.y + stage.height : hearth.y);
}

/**
 * Say a role line once a night.
 * @param {Object} s The night's state. @param {Object} ctx Sim context. @param {Object} a Who. @param {string} kind Chronicle kind. @param {string} text The line. @param {string} phase The phase tag.
 * @returns {void}
 */
function announce(s, ctx, a, kind, text, phase) {
  const key = `${phase}:${a.id}`;
  if (s.announced.has(key)) return;
  s.announced.add(key);
  if (phase === 'dance') s.dancers += 1;
  ctx.society.log.record(kind, a.id, text, { phase });
}

/**
 * The plan for a role tonight.
 * @param {Object} a The agent. @param {Object} ctx Sim context. @param {Object} s The night's state.
 * @returns {Object} A plan.
 */
function planFor(a, ctx, s) {
  const built = ctx.settlement.built;
  const { role, stage: si } = roleOf(s, a, built);
  const stage = STAGES[si] || STAGES[0];
  const hearth = ctx.settlement.hearth;
  s.plans += 1;
  const salt = `${s.day}:${s.plans}`;
  const dwell = 40 + Math.floor(hashUnit(`${a.id}:${salt}:d`) * 50);
  const lift = (agent, amount, spent) => { spark(agent, amount); agent.needs.belonging = Math.min(1, agent.needs.belonging + 0.04); agent.needs.energy = Math.max(0, agent.needs.energy - spent); };
  markDanced(a, s.day);
  if (s.surf && s.surf.id === a.id) return surfPlan(a, ctx, s);
  if (s.beggars.has(a.id) && !s.begged.has(a.id)) {
    s.begged.add(a.id);
    return { action: 'rave', verb: VERBS.BEG, destination: standAt(ctx.settlement.world, stageFront(hearth), hearth.y), dwell: BEG_DWELL, working: false, complete: (agent) => lift(agent, 0.05, 0.01) };
  }
  if (role === 'dj') {
    announce(s, ctx, a, 'social', `${a.name} is on the decks tonight.`, 'dj');
    return { action: 'rave', verb: VERBS.DJ, destination: stageTop(ctx, stage), dwell: 120, working: false, complete: (agent) => lift(agent, 0.1, 0.03) };
  }
  if (role === 'bar') {
    announce(s, ctx, a, 'social', `${a.name} is mixing at the bar.`, 'bar');
    const behind = standAt(ctx.settlement.world, { x: hearth.x + BAR.dx + 1, y: hearth.y, z: hearth.z + BAR.dz + 1 }, hearth.y);
    return { action: 'rave', verb: VERBS.BAR, destination: behind, dwell: 90, working: false, complete: (agent) => lift(agent, 0.06, 0.02) };
  }
  if (role === 'fire') {
    announce(s, ctx, a, 'event', `${a.name} spins fire in front of the stage.`, 'firedance');
    const front = spotAt(hearth, stage);
    const c = spotAt(hearth, stage.floor);
    const mid = { x: (front.x + c.x) / 2 + (hashUnit(`${a.id}:${salt}:f`) - 0.5) * 4, y: hearth.y, z: (front.z + c.z) / 2 };
    return { action: 'rave', verb: VERBS.FIRE, destination: standAt(ctx.settlement.world, mid, hearth.y), dwell: 50 + Math.floor(hashUnit(`${a.id}:${salt}:e`) * 30), working: false, complete: (agent) => lift(agent, 0.15, 0.05) };
  }
  if (role === 'smoke') {
    return { action: 'rave', verb: VERBS.SMOKE, destination: ctx.settlement.scatter(a, 3, 71), dwell: 60, working: false, complete: (agent) => { agent.needs.belonging = Math.min(1, agent.needs.belonging + 0.03); } };
  }
  if (built.has(BAR.id) && hashUnit(`${a.id}:${salt}:b`) < DRINK_CHANCE) {
    const front = standAt(ctx.settlement.world, { x: hearth.x + BAR.dx + 1, y: hearth.y, z: hearth.z + BAR.dz - 1 }, hearth.y);
    return { action: 'rave', verb: VERBS.DRINK, destination: front, dwell: 15, working: false, complete: (agent) => { agent.needs.hydration = Math.min(1, agent.needs.hydration + 0.15); lift(agent, 0.08, 0); } };
  }
  announce(s, ctx, a, 'social', `${a.name} is on the floor.`, 'dance');
  return { action: 'rave', verb: role === 'glow' ? VERBS.GLOW : VERBS.DANCE, destination: floorSpot(ctx, stage, a, salt), dwell, working: false, complete: (agent) => lift(agent, 0.12, 0.04) };
}

/** @type {ReadonlyArray<Object>} */
export const RAVE_ACTIONS = Object.freeze([
  {
    id: 'rave',
    verb: 'dancing',
    score: (a, ctx) => {
      const s = tendRave(ctx);
      if (!s.open || !fit(a) || a.pressing.value < NEED_BAR) return 0;
      // Lifted over the crowd: nothing else gets a look in until they are set down.
      if (s.surf && s.surf.id === a.id) return SURF_SCORE;
      // After the floor closes only the stayers feel the pull.
      if (s.late && !s.stayers.has(a.id)) return 0;
      const e = Math.max(0, Math.min(1, (a.needs.energy - ENERGY_FLOOR) / (ENERGY_FULL - ENERGY_FLOOR)));
      if (e <= 0) return 0;
      const role = roleOf(s, a, ctx.settlement.built).role;
      const post = role === 'dj' || role === 'bar' || role === 'fire' ? POST_BONUS : 0;
      // Two nights running, a bare larder and work on the board all pull the
      // other way; who they are decides whether the floor still wins.
      return Math.max(0, (RAVE_SCORE + post) * (0.5 + 0.5 * e) - partyFatigue(a, s.day) - dutyPull(a, ctx));
    },
    begin: (a, ctx) => planFor(a, ctx, raveState(ctx.society)),
  },
]);
