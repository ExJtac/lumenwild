/**
 * @file What the night asks of them: where a body can stand on a crowded
 * floor, who stays when it closes, and what it costs them tomorrow.
 *
 * When the sky ends the evening the floor does not empty by decree: each
 * raver decides from who they are whether to stay, the keenest beg the DJ
 * for one more, the DJ answers in character — keeps the decks going, or
 * calls it a night and the most curious stayer takes over — and the
 * afterparty runs until the last stayer is spent or the sky lightens. And
 * while the floor is hot enough, every so often the DJ is lifted over the
 * crowd and carried out across the floor and back.
 *
 * A festival week is seven of these in a row, which no one can do and still
 * bring the harvest in, so the night keeps a tally: whoever danced the last
 * two nights feels the pull far less on the third unless they are the sort
 * who never stops, whoever stayed past closing wakes short of sleep, and a
 * bare larder or a stalled build weighs on the diligent. All of it
 * deterministic from the sim's state; nothing here draws.
 *
 * @module agents/raveNight
 */

import { VERBS, STAGES, spotAt, AFTERPARTY_END, RAVE_START, isRaving } from './rave.js';
import { SEA_LEVEL, isSolid } from '../core/constants.js';
import { spark } from './affect.js';
import { hashUnit } from './quarrel.js';
import { floorAt } from './pathfind.js';
import { foodStock } from './actionsFarm.js';

/** How much of a night owl it takes to stay, and how much of a crowd-pleaser for the DJ to. */
export const STAY_BAR = 0.85, DJ_STAY_BAR = 0.7;
/** Most people who beg, and how long they plead, in their seconds. */
export const BEGGARS = 3, BEG_DWELL = 20;
/** Crowd surfing: seconds between chances, the chance, the crowd it takes, how hot they must be, rest per surfer, reach from the stage front. */
export const SURF_EVERY = 90, SURF_CHANCE = 0.34, SURF_CROWD = 4, SURF_HEAT = 0.55, SURF_REST = 240, SURF_REACH = 6;
/** Their seconds a surf may run before it is given up as stuck. @type {number} */
const SURF_STALE = 60;

/** What a mind's fresh wish to rave adds to staying, and to the DJ's staying. */
export const INTENT_STAY = 0.5, INTENT_DJ = 0.3;
/** What each night beyond the first takes off the pull of the floor, and the stamina that shrugs it all off. */
export const NIGHT_OFF = 1.5, STAMINA_FULL = 1.5;
/** Energy a night past closing costs by morning, and the most morning-after lines a day. */
export const LATE_COST = 0.18, MORNING_LINES = 3;
/** Food in the store above which the larder is nobody's worry, and what an empty one weighs. */
export const LARDER_EASY = 12, DUTY_WEIGHT = 1.3;

/**
 * Nights running they had danced before tonight; tonight is not counted, or
 * a dancer would talk themselves off their own floor.
 * @param {Object} a The agent. @param {number} day The night's day.
 * @returns {number} The run up to last night.
 */
export function priorNights(a, day) {
  const r = a.raveRun;
  if (!r) return 0;
  if (r.day === day) return Math.max(0, r.run - 1);
  // A night in does not wipe the slate: a run wears off one night at a
  // time, so a week does not empty and refill the floor all at once.
  return Math.max(0, r.run - Math.max(0, day - 1 - r.day));
}

/** Remember they were at the party tonight. @param {Object} a Agent. @param {number} day The night's day. @returns {void} */
export function markDanced(a, day) {
  const r = a.raveRun;
  if (r && r.day === day) return;
  a.raveRun = { day, run: r && r.day === day - 1 ? r.run + 1 : 1 };
}

/**
 * What two nights running takes out of someone. Stamina is character: the
 * volatile, the undeferential and the curious shrug it off and go again;
 * the steady and the biddable take a night in.
 * @param {Object} a The agent. @param {number} day The night's day.
 * @returns {number} Score to subtract, never below zero.
 */
export function partyFatigue(a, day) {
  const run = priorNights(a, day);
  if (run < 2) return 0;
  const t = a.traits;
  const stamina = t.volatility * 0.9 + (1 - t.deference) * 0.6 + t.curiosity * 0.3;
  // Stamina scales the toll rather than cancelling it, so the week thins by
  // character — the steady peel off early, the wild not at all — instead of
  // the whole floor emptying on one night and refilling on the next.
  const spent = 1 - Math.min(1, stamina / STAMINA_FULL);
  return Math.max(0, (run - 1) * NIGHT_OFF * spent);
}

/**
 * What the settlement's own state asks of them. A bare larder weighs on the
 * diligent and hardly at all on anyone else, so a hungry week keeps the
 * people who feed everybody at their work instead of on the floor. A full
 * store asks nothing: a festival is not a dereliction.
 * @param {Object} a The agent. @param {Object} ctx Sim context.
 * @returns {number} Score to subtract.
 */
export function dutyPull(a, ctx) {
  const short = Math.max(0, 1 - foodStock(ctx.settlement.stock) / LARDER_EASY);
  return short * DUTY_WEIGHT * (0.3 + a.traits.diligence);
}

/**
 * The morning after: everyone who saw the night out is short of sleep and a
 * few say so. Their work suffers because they are tired, not by decree.
 * @param {Object} s The night's state. @param {Object} ctx Sim context.
 * @returns {number} How many were paying for it.
 */
export function payForLastNight(s, ctx) {
  const society = ctx.society;
  let said = 0, paid = 0;
  for (const id of s.stayers) {
    const a = society.byId(id);
    if (!a) continue;
    paid += 1;
    a.needs.energy = Math.max(0, a.needs.energy - LATE_COST);
    a.affect.weariness = Math.min(1, (a.affect.weariness || 0) + 0.2);
    if (said < MORNING_LINES) { said += 1; society.log.record('event', a.id, `${a.name} is paying for last night.`, { phase: 'morningafter' }); }
  }
  return paid;
}

/** Cells tried around a wanted spot, nearest first. @type {ReadonlyArray<Array<number>>} */
const RING = Object.freeze([[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [-1, -1], [2, 0], [0, 2], [-2, 0], [0, -2], [2, 2], [-2, -2], [3, 0], [0, 3], [-3, 0], [0, -3]]);

/**
 * A standable cell near a point, trying a ring of offsets. The floors and the
 * bar sit over what the settlement has built, so even the last resort must be
 * open air above the waterline: nobody is left inside the stage or under the map.
 * @param {Object} world The world. @param {{x: number, y: number, z: number}} at The point. @param {number} nearY Height to search around.
 * @returns {{x: number, y: number, z: number}} Somewhere to stand.
 */
export function standAt(world, at, nearY) {
  const x = Math.round(at.x), z = Math.round(at.z);
  const y = floorAt(world, x, z, nearY);
  if (y >= 0 && Math.abs(y - nearY) <= 1) return { x, y, z };
  for (const [dx, dz] of RING) {
    const yy = floorAt(world, x + dx, z + dz, nearY);
    if (yy >= 0 && Math.abs(yy - nearY) <= 1) return { x: x + dx, y: yy, z: z + dz };
  }
  // Nothing at this height: take any clear floor in the column, then any
  // clear cell at all, before ever standing someone in the rock.
  const anywhere = y >= 0 ? y : floorAt(world, x, z, nearY + 3);
  if (anywhere > SEA_LEVEL) return { x, y: anywhere, z };
  for (const [dx, dz] of RING) {
    const cx = x + dx, cz = z + dz;
    if (!isSolid(world.getBlock(cx, nearY, cz)) && !isSolid(world.getBlock(cx, nearY + 1, cz))) return { x: cx, y: nearY, z: cz };
  }
  return { x, y: Math.max(SEA_LEVEL + 1, nearY), z };
}

/**
 * Whether the ground-level column here is open air: a floor can overlap a
 * stage platform, and a dancer sent into it ends up inside the scenery.
 * @param {Object} world The world. @param {number} x World X. @param {number} z World Z. @param {number} hy The hearth's height.
 * @returns {boolean} True when a body fits at ground level.
 */
export const openGround = (world, x, z, hy) => !isSolid(world.getBlock(Math.round(x), hy, Math.round(z)))
  && !isSolid(world.getBlock(Math.round(x), hy + 1, Math.round(z)));

/** Whether the mind has lately asked for the rave. @param {Object} a Agent. @param {number} elapsed Their seconds now. @returns {boolean} A fresh `rave` intent. */
export const wantsRave = (a, elapsed) => Boolean(a.intent && a.intent.action === 'rave' && elapsed < a.intent.until);

/**
 * Whether someone would keep going after the floor closes.
 * @param {Object} a The raver. @param {number} day The night's day, for the jitter. @param {number} floor Energy below which nobody stays.
 * @param {number} [elapsed] Their seconds now, for a fresh intent.
 * @returns {boolean} A night owl with energy left.
 */
export function wantsToStay(a, day, floor, elapsed = Infinity) {
  if (a.needs.energy <= floor) return false;
  const t = a.traits;
  const pull = t.volatility * 0.5 + t.curiosity * 0.3 + (1 - t.deference) * 0.3 + a.needs.energy * 0.4 + (hashUnit(`${a.id}:${day}:stay`) - 0.5) * 0.1 + (wantsRave(a, elapsed) ? INTENT_STAY : 0);
  return pull - STAY_BAR > 0;
}

/**
 * Whether the DJ keeps the decks going when begged.
 * @param {Object} dj The DJ. @param {number} beggars How many begged. @param {number} floor Energy below which they cannot.
 * @param {number} [elapsed] Their seconds now, for a fresh intent.
 * @returns {boolean} True to stay.
 */
export function djStays(dj, beggars, floor, elapsed = Infinity) {
  const t = dj.traits;
  return dj.needs.energy > floor && t.warmth + t.volatility - t.deference + beggars * 0.15 + (wantsRave(dj, elapsed) ? INTENT_DJ : 0) > DJ_STAY_BAR;
}

/** Make someone decide afresh on their next tick. @param {Object} a Agent. @returns {void} */
const rethink = (a) => { a.plan = null; a.state = 'deciding'; a.path = []; };

/**
 * The floor closes: who stays, who begs, what the DJ says.
 * @param {Object} s The night's state. @param {Object} ctx Sim context. @param {(a: Object) => boolean} fit Who is up and free. @param {number} floor Energy floor.
 * @returns {boolean} True when an afterparty begins; false when everyone goes home.
 */
export function closeFloor(s, ctx, fit, floor) {
  const society = ctx.society;
  const ravers = society.agents.filter((a) => fit(a) && isRaving(a.verb));
  const stayers = ravers.filter((a) => wantsToStay(a, s.day, floor, society.elapsed));
  if (!stayers.length) return false;
  s.late = true;
  s.stayers = new Set(stayers.map((a) => a.id));
  const djEntry = [...s.roles.entries()].find(([, r]) => r.role === 'dj' && r.stage === 0);
  const dj = djEntry ? society.byId(djEntry[0]) : null;
  const beggars = dj ? stayers.filter((a) => a !== dj).sort((p, q) => q.affect.excitement - p.affect.excitement).slice(0, BEGGARS) : [];
  s.beggars = new Set(beggars.map((a) => a.id));
  for (const b of beggars) {
    society.log.record('social', b.id, `${b.name} begs ${dj.name} for one more.`, { phase: 'beg', about: dj.id });
    rethink(b);
  }
  if (dj && fit(dj)) {
    if (djStays(dj, beggars.length, floor, society.elapsed)) {
      s.stayers.add(dj.id);
      society.log.record('social', dj.id, `${dj.name} keeps the decks going.`, { phase: 'stay' });
    } else {
      s.stayers.delete(dj.id);
      s.roles.delete(dj.id);
      society.log.record('social', dj.id, `${dj.name} calls it a night.`, { phase: 'leave' });
      rethink(dj);
      const heir = [...s.stayers].map((id) => society.byId(id)).filter(Boolean).sort((p, q) => q.traits.curiosity - p.traits.curiosity)[0];
      if (heir) {
        s.roles.set(heir.id, { role: 'dj', stage: 0 });
        society.log.record('social', heir.id, `${heir.name} takes the decks.`, { phase: 'handover', about: dj.id });
        rethink(heir);
      }
    }
  }
  return true;
}

/**
 * Keep the afterparty honest: it ends when the last stayer is spent or at dawn.
 * @param {Object} s The night's state. @param {Object} ctx Sim context. @param {(a: Object) => boolean} fit Who is up. @param {number} floor Energy floor.
 * @returns {boolean} True when it just ended.
 */
export function tendLate(s, ctx, fit, floor) {
  const society = ctx.society;
  const p = ((society.phase % 1) + 1) % 1;
  const dawn = p >= AFTERPARTY_END && p < RAVE_START;
  const alive = [...s.stayers].some((id) => { const a = society.byId(id); return a && fit(a) && a.needs.energy > floor; });
  if (!dawn && alive) return false;
  society.log.record('event', null, dawn ? 'The afterparty ends as the sky lightens.' : 'The afterparty ends as the last dancer heads to bed.', { phase: 'rave', event: 'close', dancers: s.dancers, late: true });
  return true;
}

/** Where the crowd gathers: between the main stage and its floor. @param {{x: number, y: number, z: number}} hearth The hearth. @returns {{x: number, y: number, z: number}} The stage front. */
export function stageFront(hearth) {
  const st = spotAt(hearth, STAGES[0]), fl = spotAt(hearth, STAGES[0].floor);
  return { x: (st.x + fl.x) / 2, y: hearth.y, z: (st.z + fl.z) / 2 };
}

/**
 * Now and then, when the floor is packed and hot, lift the DJ over the crowd.
 * @param {Object} s The night's state. @param {Object} ctx Sim context. @param {(a: Object) => boolean} fit Who is up.
 * @returns {void}
 */
export function tendSurf(s, ctx, fit) {
  const society = ctx.society, t = society.elapsed;
  if (s.surf) {
    const rider = society.byId(s.surf.id);
    if (!rider || !fit(rider) || t - s.surf.at > SURF_STALE) { s.surf = null; }
    return;
  }
  const slot = Math.floor(t / SURF_EVERY);
  if (slot === s.surfSlot) return;
  s.surfSlot = slot;
  const front = stageFront(ctx.settlement.hearth);
  const crowd = society.agents.filter((a) => (a.verb === VERBS.DANCE || a.verb === VERBS.GLOW) && Math.hypot(a.position.x - front.x, a.position.z - front.z) <= SURF_REACH);
  if (crowd.length < SURF_CROWD) return;
  const heat = crowd.reduce((sum, a) => sum + a.affect.excitement, 0) / crowd.length;
  if (heat <= SURF_HEAT || hashUnit(`surf:${s.day}:${slot}`) >= SURF_CHANCE) return;
  const entries = [...s.roles.entries()];
  const djId = (entries.find(([, r]) => r.role === 'dj' && r.stage === 0) || [])[0];
  const fireId = (entries.find(([, r]) => r.role === 'fire') || [])[0];
  const rider = society.byId(djId) || society.byId(fireId);
  if (!rider || !fit(rider) || !isRaving(rider.verb) || t - (s.surfedAt.get(rider.id) || -1e9) < SURF_REST) return;
  s.surf = { id: rider.id, leg: 'out', at: t };
  s.surfedAt.set(rider.id, t);
  society.log.record('event', rider.id, `${rider.name} is lifted over the crowd.`, { phase: 'crowdsurf', from: STAGES[0].id });
  for (const a of crowd) spark(a, 0.15);
  spark(rider, 0.25);
  rethink(rider);
}

/**
 * The surfer's plan: out across the floor, then back to the stage front.
 * @param {Object} a The rider. @param {Object} ctx Sim context. @param {Object} s The night's state.
 * @returns {Object} A plan.
 */
export function surfPlan(a, ctx, s) {
  const hearth = ctx.settlement.hearth, world = ctx.settlement.world;
  const front = stageFront(hearth), fl = spotAt(hearth, STAGES[0].floor);
  if (s.surf.leg === 'out') {
    const dx = fl.x - front.x, dz = fl.z - front.z, len = Math.hypot(dx, dz) || 1;
    const far = { x: fl.x + (dx / len) * STAGES[0].floor.radius * 0.8, y: hearth.y, z: fl.z + (dz / len) * STAGES[0].floor.radius * 0.8 };
    return { action: 'rave', verb: VERBS.SURF, destination: standAt(world, far, hearth.y), dwell: 3, working: false, complete: () => { if (s.surf && s.surf.id === a.id) s.surf.leg = 'back'; } };
  }
  return { action: 'rave', verb: VERBS.SURF, destination: standAt(world, front, hearth.y), dwell: 1, working: false, complete: () => { if (s.surf && s.surf.id === a.id) s.surf = null; } };
}
