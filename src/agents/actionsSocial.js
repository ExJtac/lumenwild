/**
 * @file The social half of the action set: company, watch, wandering, idling,
 * and answering the Leader's summons. Merged into `ACTIONS` by `actions.js`;
 * split out so the work actions and the social ones can each grow.
 *
 * @module agents/actionsSocial
 */

import { URGENT } from './needs.js';
import { want } from './score.js';

/** @type {ReadonlyArray<Object>} */
export const SOCIAL_ACTIONS = Object.freeze([
  {
    id: 'socialise',
    verb: 'talking',
    score: (a) => want(a.needs.belonging) * (0.5 + a.traits.warmth * 1.3),
    begin: (a, ctx) => ({
      action: 'socialise', verb: 'talking at the hearth',
      destination: ctx.settlement.hearth, dwell: 9, working: false,
      complete: (agent, c) => {
        agent.needs.belonging = Math.min(1, agent.needs.belonging + 0.5);
        agent.needs.safety = Math.min(1, agent.needs.safety + 0.15);
        const other = c.society.nearestTo(agent, 14);
        if (other) agent.bond(other, 0.05 + agent.traits.warmth * 0.05);
      },
    }),
  },
  {
    id: 'patrol',
    verb: 'standing watch',
    score: (a, ctx) => {
      const role = a.role === 'warden' ? 0.85 : 0;
      return (role + (ctx.night ? 0.35 : 0) + want(a.needs.safety) * 0.5) * (0.15 + a.traits.grit * 1.2);
    },
    begin: (a, ctx) => ({
      action: 'patrol', verb: 'standing watch',
      destination: ctx.settlement.perimeterSpot(a), dwell: 14, working: true,
      complete: (agent, c) => {
        // Walking the line settles the walker too; otherwise low safety sends everyone out forever.
        agent.needs.purpose = Math.min(1, agent.needs.purpose + 0.22);
        agent.needs.safety = Math.min(1, agent.needs.safety + 0.45);
        c.settlement.reassure(0.06);
      },
    }),
  },
  {
    id: 'explore',
    verb: 'exploring',
    score: (a, ctx) => {
      const role = a.role === 'scout' || a.role === 'cartographer' ? 0.7 : 0;
      const risky = ctx.night ? -0.4 + a.traits.grit * 0.5 : 0.1;
      return (role + want(a.needs.purpose) * 0.5 + risky) * (0.1 + a.traits.curiosity * 1.3);
    },
    begin: (a, ctx) => ({
      action: 'explore', verb: 'exploring beyond the ridge',
      destination: ctx.settlement.frontierSpot(a), dwell: 6, working: true,
      complete: (agent, c) => {
        agent.needs.purpose = Math.min(1, agent.needs.purpose + 0.3);
        c.settlement.chart(1);
      },
    }),
  },
  {
    id: 'loaf',
    verb: 'loafing',
    score: (a) => {
      // Always available, and genuinely attractive to the idle. This is the
      // floor that stops an agent from ever standing still doing nothing.
      const laziness = 1 - a.traits.diligence;
      const noCrisis = Object.values(a.needs).every((v) => typeof v !== 'number' || v > URGENT) ? 0.25 : 0;
      return 0.12 + laziness * 0.75 + noCrisis * laziness;
    },
    begin: (a, ctx) => ({
      action: 'loaf', verb: a.traits.diligence < 0.3 ? 'avoiding work' : 'taking a moment',
      destination: ctx.settlement.loafSpot(a), dwell: 11, working: false,
      complete: (agent) => {
        agent.needs.energy = Math.min(1, agent.needs.energy + 0.14);
        agent.needs.purpose = Math.max(0, agent.needs.purpose - 0.05);
      },
    }),
  },
  {
    id: 'assemble',
    verb: 'at the town hall',
    // The Leader has called a meeting: everyone goes, and stays while the summons stands.
    score: (a, ctx) => (ctx.society.summons && ctx.society.elapsed < ctx.society.summons.until ? 4.0 : 0),
    begin: (a, ctx) => {
      const s = ctx.society.summons ? ctx.society.summons.spot : ctx.settlement.hearth;
      // Spread the crowd a little so eighteen bodies do not share one cell.
      const spot = { x: s.x + (a.id.charCodeAt(0) % 5) - 2, y: s.y, z: s.z + (a.id.charCodeAt(1) % 4) - 1 };
      return {
        action: 'assemble', verb: 'at the town hall',
        destination: spot, dwell: 30, working: false,
        complete: (agent) => { agent.needs.belonging = Math.min(1, agent.needs.belonging + 0.1); },
      };
    },
  },
]);
