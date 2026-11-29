/**
 * @file The evenings that are not a festival, and the festival's own
 * announcements.
 *
 * Seven nights of dancing is a week, not a life. On the nights the calendar
 * does not give them, the valley has its own evening: whoever has the warmth
 * for it drifts to the hearth after dusk to sit by the fire and talk, and
 * whoever is tired goes to bed instead, because the gathering scores below
 * every need and below sleep. It is an offer, not a timetable.
 *
 * The festival's lines live here too, so `actionsRave` can stay about the
 * floor: a line as each night opens, one for the last night, and one the
 * morning after the week ends.
 *
 * @module agents/actionsEvening
 */

import { DAY_SECONDS } from '../core/constants.js';
import { RAVE_START, RAVE_END, AFTERPARTY_END, FESTIVAL_DAYS, FESTIVAL_NAME, ravePlanned, festivalNight, dayOf } from './rave.js';
import { URGENT } from './needs.js';
import { want } from './score.js';
import { asleep } from './rest.js';
import { hashUnit } from './quarrel.js';

/** The pull of the fire on an ordinary evening: under sleep, over idling. @type {number} */
export const GATHER_SCORE = 1.35;
/** Energy below which they go to bed instead. @type {number} */
export const GATHER_ENERGY = 0.4;

/**
 * The evening's bookkeeping, kept on the society so a restart recomputes it.
 * @param {import('./society.js').Society} society The people.
 * @returns {Object} `{ day, night, last, over }` — days already spoken for.
 */
export function eveningState(society) {
  if (!society.evening) society.evening = { day: -1, night: -1, last: -1, over: -1 };
  return society.evening;
}

/**
 * The day a night belongs to: one that has run past midnight still belongs
 * to the evening it began.
 * @param {number} day Day number. @param {number} phase Sky phase.
 * @returns {number} The owning day.
 */
const ownerDay = (day, phase) => (((phase % 1) + 1) % 1 < AFTERPARTY_END ? day - 1 : day);

/**
 * Whether this is an ordinary evening: after dusk, before the small hours,
 * with no festival on.
 * @param {import('./society.js').Society} society The people.
 * @returns {boolean} True when the fire is the only thing on.
 */
export function eveningLull(society) {
  const p = ((society.phase % 1) + 1) % 1;
  return p >= RAVE_START && p < RAVE_END && !ravePlanned(society, society.phase);
}

/**
 * Say where the week stands, once each time: as every festival night opens,
 * again on the last of them, and once more the morning it is over.
 * @param {Object} ctx Sim context.
 * @returns {void}
 */
export function announceFestival(ctx) {
  const society = ctx.society;
  const e = eveningState(society);
  const day = dayOf(society.elapsed, DAY_SECONDS);
  const night = festivalNight(day, society.phase);
  if (night > 0 && ravePlanned(society, society.phase)) {
    const owner = ownerDay(day, society.phase);
    if (e.night !== owner) {
      e.night = owner;
      const text = night === 1 ? `${FESTIVAL_NAME} opens. Night 1 of ${FESTIVAL_DAYS}.` : `Night ${night} of ${FESTIVAL_DAYS} at ${FESTIVAL_NAME}.`;
      society.log.record('event', null, text[0].toUpperCase() + text.slice(1), { phase: 'festival', event: 'night', night, of: FESTIVAL_DAYS });
    }
    if (night === FESTIVAL_DAYS && e.last !== owner) {
      e.last = owner;
      society.log.record('event', null, `The last night of ${FESTIVAL_NAME}.`, { phase: 'festival', event: 'last', night, of: FESTIVAL_DAYS });
    }
    return;
  }
  // The morning after the week: the stages stand empty and the work waits.
  if (night === 0 && e.over !== day && festivalNight(day - 1, 0.5) === FESTIVAL_DAYS) {
    e.over = day;
    society.log.record('event', null, 'The festival is over. The valley goes back to work.', { phase: 'festival', event: 'over' });
  }
}

/** @type {ReadonlyArray<Object>} */
export const EVENING_ACTIONS = Object.freeze([
  {
    id: 'gather',
    verb: 'sitting by the fire',
    // Only on an evening with no festival, only for those with the warmth
    // and the energy, and never over a need that is pressing.
    score: (a, ctx) => {
      if (!eveningLull(ctx.society)) return 0;
      if (asleep(a) || a.jailed || a.exiled || a.possessed) return 0;
      if (a.pressing.value < URGENT || a.needs.energy < GATHER_ENERGY) return 0;
      return GATHER_SCORE * (0.55 + a.traits.warmth * 0.9) + want(a.needs.belonging) * 0.7;
    },
    begin: (a, ctx) => {
      const society = ctx.society;
      const e = eveningState(society);
      const day = dayOf(society.elapsed, DAY_SECONDS);
      if (e.day !== day) {
        e.day = day;
        society.log.record('social', a.id, 'A few gather at the hearth.', { phase: 'gathering' });
      }
      const talking = hashUnit(`${a.id}:${day}:gather`) < 0.5;
      return {
        action: 'gather', verb: talking ? 'talking at the hearth' : 'sitting by the fire',
        destination: ctx.settlement.scatter(a, 4, 29),
        dwell: 40 + Math.floor(hashUnit(`${a.id}:${day}:dwell`) * 40), working: false,
        complete: (agent) => {
          agent.needs.belonging = Math.min(1, agent.needs.belonging + 0.1);
          agent.needs.warmth = Math.min(1, agent.needs.warmth + 0.15);
          agent.affect.weariness = Math.max(0, agent.affect.weariness - 0.05);
        },
      };
    },
  },
]);
