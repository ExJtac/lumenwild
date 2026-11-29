/**
 * @file Cheap steering for a herd: wander, graze, flee, follow, sleep, hunt.
 *
 * Pure functions over a herd's typed arrays. Nothing here allocates: every
 * decision writes a state, a heading and a speed back into the herd and the
 * herd's own move step does the walking. Threats win over everything, then a
 * bonded person, then hunting, then sleep, then hunger, then a lazy wander.
 *
 * @module fauna/steer
 */

import { TIME_SCALE } from '../agents/society.js';
import { makeRng } from '../core/rng.js';

/** Seeded, so a run of the valley's animals is reproducible. @type {function(): number} */
const rand = makeRng(0xfa17a);
import { ADULT_AGE } from './species.js';

/** Behaviour states, stored as small integers per animal. @enum {number} */
export const STATE = Object.freeze({ WANDER: 0, GRAZE: 1, FLEE: 2, FOLLOW: 3, SLEEP: 4, HUNT: 5 });

/** State names by index, for saves and the roster. @type {ReadonlyArray<string>} */
export const STATE_NAMES = Object.freeze(['wander', 'graze', 'flee', 'follow', 'sleep', 'hunt']);

/** Cells within which prey notice a predator. @type {number} */
const FLEE_RADIUS = 10;
/** Cells within which a skittish animal notices a person. @type {number} */
const SHY_RADIUS = 7;
/** Cells a hunting predator will notice prey from. @type {number} */
const HUNT_RADIUS = 40;
/** Cells at which a bite lands. @type {number} */
const BITE = 0.9;
/** Cells within which an unclaimed dog or cat takes an interest in a person. @type {number} */
const CURIOUS_RADIUS = 6;
/** Cells a bonded animal keeps from its person. @type {number} */
const HEEL = 2.2;
/** Radians per second an animal can turn. @type {number} */
const TURN_RATE = 3.5;
/** Real seconds between breeding scans: animals walk in real time, so a pair is together for real seconds, not in-game ones. @type {number} */
const BREED_EVERY = 10;
/** In-game seconds a herd rests after a birth. @type {number} */
const BREED_COOLDOWN = 300;
/** Hunger per in-game second. @type {number} */
const HUNGER_RATE = 1 / 900;

/**
 * Shortest signed angle from `from` to `to`.
 * @param {number} from Radians.
 * @param {number} to Radians.
 * @returns {number} Radians in -PI..PI.
 */
function angleDelta(from, to) {
  let d = (to - from) % (Math.PI * 2);
  if (d > Math.PI) d -= Math.PI * 2;
  if (d < -Math.PI) d += Math.PI * 2;
  return d;
}

/**
 * Turn an animal's heading toward a desired angle at a bounded rate.
 * @param {import('./herd.js').Herd} herd The herd.
 * @param {number} i Animal index.
 * @param {number} desired Desired heading in radians.
 * @param {number} dt In-game seconds.
 * @param {number} [rate=TURN_RATE] Radians per second.
 * @returns {void}
 */
export function turnToward(herd, i, desired, dt, rate = TURN_RATE) {
  const d = angleDelta(herd.heading[i], desired);
  const step = rate * dt / TIME_SCALE;
  herd.heading[i] += Math.max(-step, Math.min(step, d));
}

/**
 * Heading from an animal to a point.
 * @param {import('./herd.js').Herd} herd The herd.
 * @param {number} i Animal index.
 * @param {number} px Target X.
 * @param {number} pz Target Z.
 * @returns {number} Radians, matching the herd's forward convention.
 */
const headingTo = (herd, i, px, pz) => Math.atan2(px - herd.x[i], pz - herd.z[i]);

/**
 * Nearest person to an animal within a radius.
 * @param {import('./herd.js').Herd} herd The herd.
 * @param {number} i Animal index.
 * @param {Array<{id:string, position:{x:number,z:number}}>} people Inhabitants.
 * @param {number} radius Cells.
 * @returns {Object|null} The person, or null.
 */
export function nearestPerson(herd, i, people, radius) {
  let best = null;
  let bestD = radius * radius;
  for (let k = 0; k < people.length; k += 1) {
    const p = people[k].position;
    const dx = p.x - herd.x[i];
    const dz = p.z - herd.z[i];
    const d = dx * dx + dz * dz;
    if (d < bestD) { bestD = d; best = people[k]; }
  }
  return best;
}

/**
 * Find a person by id without allocating.
 * @param {Array<{id:string}>} people Inhabitants.
 * @param {string} id Agent id.
 * @returns {Object|null} The person, or null.
 */
export function personById(people, id) {
  for (let k = 0; k < people.length; k += 1) if (people[k].id === id) return people[k];
  return null;
}

/**
 * Nearest animal across a list of herds. Writes the hit into `out`.
 * @param {import('./herd.js').Herd[]} herds Herds to search.
 * @param {number} x Query X.
 * @param {number} z Query Z.
 * @param {number} radius Cells.
 * @param {{herd: Object|null, index: number, dist: number}} out Scratch result.
 * @returns {boolean} Whether anything was found.
 */
export function nearestAcross(herds, x, z, radius, out) {
  out.herd = null; out.index = -1; out.dist = radius;
  for (let h = 0; h < herds.length; h += 1) {
    const hit = herds[h].nearest(x, z, out.dist);
    if (hit >= 0) {
      out.herd = herds[h];
      out.index = hit;
      out.dist = Math.hypot(herds[h].x[hit] - x, herds[h].z[hit] - z);
    }
  }
  return out.herd !== null;
}

const _hit = { herd: null, index: -1, dist: 0 };

/**
 * Decide what one animal does this step and set its heading and speed.
 * @param {import('./herd.js').Herd} herd The herd.
 * @param {number} i Animal index.
 * @param {number} dt In-game seconds.
 * @param {Object} ctx Sim context from `Fauna`.
 * @returns {void}
 */
export function decide(herd, i, dt, ctx) {
  const sp = herd.species;
  herd.hunger[i] = Math.min(1, herd.hunger[i] + HUNGER_RATE * dt);
  herd.age[i] += dt;

  // A blocked animal side-steps on the heading its move step gave it.
  if (herd.evade[i] > 0) {
    herd.evade[i] -= dt / TIME_SCALE;
    if (herd.speed[i] <= 0) herd.speed[i] = sp.speed;
    return;
  }

  // Threats first: a predator for prey, a person for the skittish.
  if (sp.prey && nearestAcross(ctx.predators, herd.x[i], herd.z[i], FLEE_RADIUS, _hit)) {
    turnToward(herd, i, headingTo(_hit.herd, _hit.index, herd.x[i], herd.z[i]), dt, TURN_RATE * 2);
    herd.state[i] = STATE.FLEE; herd.speed[i] = sp.speed * 1.6;
    return;
  }
  if (sp.skittish) {
    const person = nearestPerson(herd, i, ctx.people, SHY_RADIUS);
    if (person) {
      turnToward(herd, i, Math.atan2(herd.x[i] - person.position.x, herd.z[i] - person.position.z), dt, TURN_RATE * 2);
      herd.state[i] = STATE.FLEE; herd.speed[i] = sp.speed * 1.6;
      return;
    }
  }

  if (herd.bondedTo[i]) {
    const person = personById(ctx.people, herd.bondedTo[i]);
    if (person) {
      const d = Math.hypot(person.position.x - herd.x[i], person.position.z - herd.z[i]);
      herd.state[i] = STATE.FOLLOW;
      if (d > HEEL) {
        turnToward(herd, i, headingTo(herd, i, person.position.x, person.position.z), dt, TURN_RATE * 2);
        herd.speed[i] = sp.speed * (d > 6 ? 1.6 : 1);
      } else herd.speed[i] = 0;
      return;
    }
  }

  if (sp.predator && ctx.night && herd.hunger[i] > 0.3
    && nearestAcross(ctx.prey, herd.x[i], herd.z[i], HUNT_RADIUS, _hit)) {
    herd.state[i] = STATE.HUNT;
    turnToward(herd, i, headingTo(herd, i, _hit.herd.x[_hit.index], _hit.herd.z[_hit.index]), dt, TURN_RATE * 2);
    herd.speed[i] = sp.speed * 1.5;
    if (_hit.dist < BITE) { herd.hunger[i] = 0; ctx.hunted(herd, _hit.herd, _hit.index); }
    return;
  }

  if (ctx.night && sp.sleepAtNight) { herd.state[i] = STATE.SLEEP; herd.speed[i] = 0; return; }

  // An unclaimed dog or cat drifts toward whoever is near, which is how bonds begin.
  if (sp.tame) {
    const person = nearestPerson(herd, i, ctx.people, CURIOUS_RADIUS);
    if (person) {
      const d = Math.hypot(person.position.x - herd.x[i], person.position.z - herd.z[i]);
      herd.state[i] = STATE.WANDER;
      if (d > 1.3) { turnToward(herd, i, headingTo(herd, i, person.position.x, person.position.z), dt); herd.speed[i] = sp.speed * 0.6; }
      else herd.speed[i] = 0;
      return;
    }
  }

  const grazes = sp.diet === 'graze' || sp.diet === 'peck';
  if (grazes && (herd.state[i] === STATE.GRAZE ? herd.hunger[i] > 0.08 : herd.hunger[i] > 0.45)) {
    herd.state[i] = STATE.GRAZE; herd.speed[i] = 0;
    herd.hunger[i] = Math.max(0, herd.hunger[i] - dt / 60);
    return;
  }
  wander(herd, i, dt);
}

/**
 * Amble with heading noise, drift back toward the flock, keep a little apart.
 * @param {import('./herd.js').Herd} herd The herd.
 * @param {number} i Animal index.
 * @param {number} dt In-game seconds.
 * @returns {void}
 */
function wander(herd, i, dt) {
  const sp = herd.species;
  herd.state[i] = STATE.WANDER;
  // Legs are a few real seconds long, since walking happens in real time.
  herd.turnClock[i] -= dt / TIME_SCALE;
  if (herd.turnClock[i] <= 0) {
    herd.turnClock[i] = 1.5 + rand() * 3;
    herd.heading[i] += (rand() - 0.5) * 1.6;
    herd.speed[i] = rand() < 0.35 ? 0 : sp.speed * (0.6 + rand() * 0.4);
  }
  const toCentre = Math.hypot(herd.cx - herd.x[i], herd.cz - herd.z[i]);
  if (toCentre > sp.flock) {
    turnToward(herd, i, headingTo(herd, i, herd.cx, herd.cz), dt, TURN_RATE * 0.6);
    if (herd.speed[i] === 0 && toCentre > sp.flock * 2) herd.speed[i] = sp.speed * 0.7;
  }
  const mate = herd.nearest(herd.x[i], herd.z[i], 0.8, i);
  if (mate >= 0) turnToward(herd, i, headingTo(herd, mate, herd.x[i], herd.z[i]), dt, TURN_RATE * 0.5);
}

/**
 * Two well-fed adults close together, with room in the herd, make a newborn.
 * @param {import('./herd.js').Herd} herd The herd.
 * @param {number} dt In-game seconds.
 * @param {Object} ctx Sim context with `log`.
 * @returns {void}
 */
export function breed(herd, dt, ctx) {
  herd.breedCooldown = Math.max(0, herd.breedCooldown - dt);
  herd.breedClock -= dt / TIME_SCALE;
  if (herd.breedClock > 0) return;
  herd.breedClock = BREED_EVERY;
  if (herd.breedCooldown > 0 || herd.count >= herd.capacity) return;
  for (let i = 0; i < herd.count; i += 1) {
    if (herd.age[i] < ADULT_AGE || herd.hunger[i] > 0.35) continue;
    for (let j = i + 1; j < herd.count; j += 1) {
      if (herd.age[j] < ADULT_AGE || herd.hunger[j] > 0.35) continue;
      const dx = herd.x[i] - herd.x[j];
      const dz = herd.z[i] - herd.z[j];
      if (dx * dx + dz * dz > 4) continue;
      const k = herd.add((herd.x[i] + herd.x[j]) / 2, herd.y[i], (herd.z[i] + herd.z[j]) / 2, { age: 0 });
      if (k < 0) return;
      herd.breedCooldown = BREED_COOLDOWN;
      ctx.log(`A ${herd.species.young} is born among the ${herd.species.plural.toLowerCase()}.`, { species: herd.species.id, count: herd.count });
      return;
    }
  }
}
