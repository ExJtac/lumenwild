/**
 * @file The rave: the one contract the sim, the bodies, the lights, the
 * music and the broadcast all read. Every evening after dusk the floors
 * open; whoever has the energy dances, one person spins the decks on each
 * stage, one mixes at the bar, a few smoke by the fire. Nothing here
 * simulates or draws; it says when, where and what the verbs are, so every
 * module agrees.
 *
 * @module agents/rave
 */

/** Sky phase the floors open and close (0 midnight, 0.5 noon). */
export const RAVE_START = 0.78, RAVE_END = 0.97;
/** Sky phase past which even the last stayers give up: dawn. @type {number} */
export const AFTERPARTY_END = 0.25;

/**
 * Whether the sky says it is party hours.
 * @param {number} phase 0..1.
 * @returns {boolean} True through the evening.
 */
export const raveOn = (phase) => { const p = ((phase % 1) + 1) % 1; return p >= RAVE_START && p < RAVE_END; };

/**
 * The festival. Nobody can rave every night and still bring the harvest
 * in, so the party is a season: a week of nights, then the valley goes
 * back to its own evenings — the fire, the hall, an early bed — until the
 * festival comes round again.
 */
export const FESTIVAL_NAME = 'the Lumenwild Festival';
/** Nights a festival runs, days from one festival to the next, and the day the first one opened. */
export const FESTIVAL_DAYS = 7, FESTIVAL_EVERY = 14, FESTIVAL_FIRST = 1;

/**
 * The day a valley clock reads, counting from one.
 * @param {number} elapsed In-game seconds since the founding.
 * @param {number} daySeconds In-game seconds in a day.
 * @returns {number} Day number.
 */
export const dayOf = (elapsed, daySeconds) => Math.floor((elapsed || 0) / (daySeconds || 1)) + 1;

/**
 * Which night of the festival a day is, or 0 for an ordinary day. An
 * evening that has run past midnight still belongs to the night it began.
 * @param {number} day Day number from {@link dayOf}.
 * @param {number} [phase] Sky phase, to place the small hours.
 * @returns {number} 1..{@link FESTIVAL_DAYS}, or 0.
 */
export function festivalNight(day, phase = 0.5) {
  const p = ((phase % 1) + 1) % 1;
  const d = (p < AFTERPARTY_END ? day - 1 : day) - FESTIVAL_FIRST;
  if (d < 0) return 0;
  const i = d % FESTIVAL_EVERY;
  return i < FESTIVAL_DAYS ? i + 1 : 0;
}

/**
 * Whether the floors are meant to open tonight at all: the sky says
 * evening and the calendar says festival.
 * @param {{elapsed: number, phase: number, log: Object}} society The people.
 * @param {number} phase Sky phase.
 * @returns {boolean} True when the party is scheduled.
 */
export function ravePlanned(society, phase) {
  if (!raveOn(phase)) return false;
  const daySeconds = society && society.log ? society.log.daySeconds : 1440;
  return festivalNight(dayOf(society ? society.elapsed : 0, daySeconds), phase) > 0;
}

/**
 * How the festival stands right now, for the strip and the narrator.
 * @param {{elapsed: number, log: Object}} society The people.
 * @param {number} phase Sky phase.
 * @returns {{night: number, of: number, name: string, last: boolean, nextIn: number}} Where we are.
 */
export function festivalState(society, phase) {
  const daySeconds = society && society.log ? society.log.daySeconds : 1440;
  const day = dayOf(society ? society.elapsed : 0, daySeconds);
  const night = festivalNight(day, phase);
  let nextIn = 0;
  if (!night) { let d = day; while (festivalNight(d + 1, 0.5) === 0 && nextIn < FESTIVAL_EVERY) { d += 1; nextIn += 1; } nextIn += 1; }
  return { night, of: FESTIVAL_DAYS, name: FESTIVAL_NAME, last: night === FESTIVAL_DAYS, nextIn };
}

/** The verbs, as they read in the roster, the cast card and the cues. */
export const VERBS = Object.freeze({
  DANCE: 'dancing', GLOW: 'glowstick dancing', FIRE: 'fire dancing', DJ: 'spinning the decks', BAR: 'mixing cocktails',
  DRINK: 'sipping a cocktail', SMOKE: 'smoking by the fire', BEG: 'begging the DJ for one more', SURF: 'crowd surfing',
});
/** Every rave verb. @type {ReadonlyArray<string>} */
export const RAVE_VERBS = Object.freeze(Object.values(VERBS));

/**
 * Whether a verb belongs to the rave.
 * @param {string} verb An agent's verb.
 * @returns {boolean} True for any of {@link VERBS}.
 */
export const isRaving = (verb) => RAVE_VERBS.includes(verb);

/**
 * Whether the party is on right now: the evening window, or anyone still
 * at it after the floor officially closed. The lights, the music and the
 * chair follow this, not the clock, so a night that runs till morning is
 * lit till morning.
 * @param {{agents: Array<{verb: string}>}} society The people.
 * @param {number} phase Sky phase.
 * @returns {boolean} True while anyone raves or the window is open.
 */
export function raveLive(society, phase) {
  if (ravePlanned(society, phase)) return true;
  const agents = society && society.agents ? society.agents : [];
  for (const a of agents) if (isRaving(a.verb)) return true;
  return false;
}

/**
 * The stages, as offsets from the hearth cell. Each is a raised platform
 * (`size` square, `height` cells up, the DJ on top at its centre, an LED
 * wall along its back edge on the far side from the floor) with a dance
 * floor in front of it. The first is the main stage.
 * @type {ReadonlyArray<{id: string, label: string, dx: number, dz: number, size: number, height: number, floor: {dx: number, dz: number, radius: number}}>}
 */
export const STAGES = Object.freeze([
  Object.freeze({ id: 'festivalStage', label: 'main stage', dx: -21, dz: -16, size: 5, height: 3, floor: Object.freeze({ dx: -21, dz: -8, radius: 3.5 }) }),
  Object.freeze({ id: 'festivalStage2', label: 'second stage', dx: -26, dz: -12, size: 3, height: 2, floor: Object.freeze({ dx: -29, dz: -8, radius: 2.2 }) }),
]);
/** The bar: a counter this long, south of the main floor. */
export const BAR = Object.freeze({ id: 'festivalBar', label: 'bar', dx: -21, dz: -3, length: 3 });
/**
 * The festival field: open, level, dry ground northwest of the settlement,
 * clear of every footprint, where the stages stand. A party belongs in a
 * field, not in the barnyard — and a dance floor laid over a building's
 * cells seals its dancers in stone, which is what happened when the stages
 * stood in the middle of the town.
 */
export const FIELD = Object.freeze({ id: 'festivalField', name: 'the festival field', kind: 'field', dx: -21, dz: -9, radius: 11 });

/**
 * A world position for one of the spots.
 * @param {{x: number, y: number, z: number}} hearth The hearth cell.
 * @param {{dx: number, dz: number}} spot A stage, a floor or the bar.
 * @returns {{x: number, y: number, z: number}} Its centre at ground level.
 */
export const spotAt = (hearth, spot) => ({ x: hearth.x + spot.dx, y: hearth.y, z: hearth.z + spot.dz });

/** Beats per minute the bodies and lights move to when no music is heard. @type {number} */
export const DEFAULT_BPM = 124;
