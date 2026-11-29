/**
 * @file Actions that are about other people: visiting a friend, confronting a
 * rival, tending the wounded, and standing between two people at odds.
 *
 * Merged into `ACTIONS` by `actions.js`. Every action reads
 * `ctx.society.relations` and works, more quietly, when it is absent.
 *
 * @module agents/actionsRelate
 */

import { want } from './score.js';
import { healthOf, isHealer, tend } from './health.js';

/** Cells within which a rival is worth walking to. @type {number} */
const CONFRONT_RANGE = 20;
/** Health below which a healer goes to someone. @type {number} */
const WOUNDED = 0.6;

/**
 * A standable cell at another inhabitant's feet.
 * @param {Object} other The inhabitant.
 * @returns {{x:number,y:number,z:number}} Their cell.
 */
const cellOf = (other) => ({ x: Math.floor(other.position.x), y: Math.round(other.position.y), z: Math.floor(other.position.z) });

/**
 * The person they most want to see, with or without the relations system.
 * @param {Object} a Who is looking.
 * @param {Object} ctx Sim context.
 * @returns {Object|null} A friend, or null.
 */
function friendFor(a, ctx) {
  const rel = ctx.society.relations;
  if (rel) return rel.bestFriend(a);
  let best = null; let bestV = 0.25;
  for (const [id, v] of Object.entries(a.opinions)) {
    if (v > bestV) { const o = ctx.society.byId(id); if (o && o !== a) { best = o; bestV = v; } }
  }
  return best;
}

/**
 * The nearest rival within range.
 * @param {Object} a Who is looking.
 * @param {Object} ctx Sim context.
 * @returns {Object|null} A rival, or null.
 */
function rivalFor(a, ctx) {
  const rel = ctx.society.relations;
  if (!rel) return null;
  let best = null; let bestD = CONFRONT_RANGE * CONFRONT_RANGE;
  for (const r of rel.rivalsOf(a)) {
    const d = r.position.distanceToSquared(a.position);
    if (d < bestD) { bestD = d; best = r; }
  }
  return best;
}

/**
 * The person most in need of care.
 * @param {Object} a The healer.
 * @param {Object} ctx Sim context.
 * @returns {Object|null} A patient below the wounded line, or null.
 */
function patientFor(a, ctx) {
  let worst = null; let low = WOUNDED;
  for (const o of ctx.society.agents) {
    const h = healthOf(o);
    if (o !== a && h < low) { low = h; worst = o; }
  }
  return worst;
}

/** @type {ReadonlyArray<Object>} */
export const RELATE_ACTIONS = Object.freeze([
  {
    id: 'visit',
    verb: 'visiting',
    score: (a, ctx) => {
      const friend = friendFor(a, ctx);
      if (!friend) return 0;
      const rel = ctx.society.relations;
      const partner = rel && rel.partnerOf(a) === friend ? 1.5 : 1;
      return want(a.needs.belonging) * (0.4 + a.traits.warmth * 1.2) * partner;
    },
    begin: (a, ctx) => {
      const friend = friendFor(a, ctx);
      return {
        action: 'visit', verb: friend ? `visiting ${friend.name.split(' ')[0]}` : 'visiting',
        destination: friend ? cellOf(friend) : ctx.settlement.hearth, dwell: 8, working: false,
        complete: (agent, c) => {
          if (!friend) return;
          agent.needs.belonging = Math.min(1, agent.needs.belonging + 0.3);
          friend.needs.belonging = Math.min(1, friend.needs.belonging + 0.3);
          agent.bond(friend, 0.06); friend.bond(agent, 0.06);
          c.society.log.record('social', agent.id, `${agent.name} spends a while with ${friend.name}.`, { phase: 'visit', about: friend.id });
        },
      };
    },
  },
  {
    id: 'confront',
    verb: 'squaring up',
    score: (a, ctx) => {
      const rival = rivalFor(a, ctx);
      if (!rival) return 0;
      return (0.15 + a.traits.volatility * 0.8) * (0.3 + a.affect.resentment * 0.7) * (1 - a.traits.deference * 0.3);
    },
    begin: (a, ctx) => {
      const rival = rivalFor(a, ctx);
      return {
        action: 'confront', verb: rival ? `squaring up to ${rival.name.split(' ')[0]}` : 'squaring up',
        destination: rival ? cellOf(rival) : null, dwell: 4, working: false,
        complete: (agent, c) => {
          if (rival && c.society.relations) c.society.relations.argue(agent, rival);
        },
      };
    },
  },
  {
    id: 'tend-wounded',
    verb: 'tending the wounded',
    score: (a, ctx) => {
      if (!isHealer(a)) return 0;
      const patient = patientFor(a, ctx);
      return patient ? 0.9 + (1 - healthOf(patient)) * 1.5 : 0;
    },
    begin: (a, ctx) => {
      const patient = patientFor(a, ctx);
      return {
        action: 'tend-wounded', verb: patient ? `tending ${patient.name.split(' ')[0]}` : 'tending the wounded',
        destination: patient ? cellOf(patient) : ctx.settlement.hearth, dwell: 6, working: true,
        complete: (agent, c) => {
          if (patient) tend(agent, patient, 0.15, c.society);
          agent.needs.purpose = Math.min(1, agent.needs.purpose + 0.2);
        },
      };
    },
  },
  {
    id: 'make-peace',
    verb: 'making peace',
    score: (a, ctx) => {
      const rel = ctx.society.relations;
      if (!rel || (a.traits.guile < 0.6 && a.traits.warmth < 0.7)) return 0;
      const pair = rel.anyRivalPair(a);
      return pair ? 0.35 + Math.max(a.traits.guile, a.traits.warmth) * 0.5 : 0;
    },
    begin: (a, ctx) => {
      const rel = ctx.society.relations;
      const pair = rel ? rel.anyRivalPair(a) : null;
      return {
        action: 'make-peace', verb: pair ? `between ${pair[0].name.split(' ')[0]} and ${pair[1].name.split(' ')[0]}` : 'making peace',
        destination: pair ? cellOf(pair[0]) : ctx.settlement.hearth, dwell: 6, working: false,
        complete: (agent, c) => {
          if (pair && c.society.relations) c.society.relations.makePeace(pair[0], pair[1], agent);
          agent.needs.purpose = Math.min(1, agent.needs.purpose + 0.15);
        },
      };
    },
  },
]);
