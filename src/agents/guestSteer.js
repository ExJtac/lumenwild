/**
 * @file How a guest moves and where a guest stands: a straight walk toward
 * a target with separation from the crowd and the settlers, ground-snapped
 * each step and sidestepping walls; a spot on a talking circle; a spot on
 * the edge of a floor facing the stage; a spot at the bar; a seat at a
 * camp; and the camps themselves, laid across the valley once a night.
 * Pure helpers over the crowd's typed arrays.
 *
 * @module agents/guestSteer
 */

import { GUEST_COUNT, GUEST_STATE, CAMP_REACH, CAMP_GAP, CAMP_SHARE } from './guests.js';
import { STAGES, BAR, spotAt } from './rave.js';
import { BLUEPRINTS } from './blueprints.js';
import { naturalPlaces, builtPlaces, solidTop } from '../world/places.js';
import { floorAt } from './pathfind.js';
import { MAT, CHUNK_Y, SEA_LEVEL, isLiquid, isSolid } from '../core/constants.js';

/** Compass names by octant, clockwise from north. @type {ReadonlyArray<string>} */
export const COMPASS = Object.freeze(['north', 'northeast', 'east', 'southeast', 'south', 'southwest', 'west', 'northwest']);
/** Cells kept between people, and the strength of the push. */
const SPACE = 0.9, PUSH = 1.6;
/** A step up taller than this is a wall. @type {number} */
const STEP = 1.5;
/** A bank this tall can be scrambled up when nothing gentler leads anywhere; a drop this deep is jumped. */
const SCRAMBLE = 4.5, DROP = 6;
/** Headings tried, as offsets from the wanted one, in radians. @type {ReadonlyArray<number>} */
const WHISKERS = Object.freeze([0, 0.6, -0.6, 1.2, -1.2, 1.9, -1.9, 2.6, -2.6]);
/** Fewest camps a night, and the rings of candidate spots around the settlement. */
const CAMPS_MIN = 10, RINGS = Object.freeze([[18, 12], [26, 16], [33, 20]]);
/** How far above and below the hearth a height may still be real. The valley
 * falls away to the sea, so the rim is legitimately well under the hearth;
 * nothing, ever, is under the map or in the water. */
const SANE_UP = 12, SANE_DOWN = 24;

/** Whether a height is one a guest could really stand at: dry land above the
 * waterline, on ground this valley has. @param {number} y Feet. @param {number} nearY Hearth height. @returns {boolean} Real. */
export const saneY = (y, nearY) => y > SEA_LEVEL && y <= nearY + SANE_UP && y >= nearY - SANE_DOWN;

/** Whether a body here is inside the world — feet or head in a solid cell,
 * which is what stuck in a stage or a wall looks like. @param {Object} world World.
 * @param {number} x X. @param {number} y Feet Y. @param {number} z Z. @returns {boolean} In the rock. */
export const buried = (world, x, y, z) => isSolid(world.getBlock(Math.floor(x), Math.floor(y), Math.floor(z)))
  || isSolid(world.getBlock(Math.floor(x), Math.floor(y) + 1, Math.floor(z)));

/**
 * A height to stand at whatever the column is doing: the real ground, else
 * the terrain the chunk would hold once it loads, else the hearth's own.
 * Never under the map, never under the sea.
 * @param {Object} world World. @param {number} x X. @param {number} z Z. @param {number} nearY Hearth height.
 * @returns {number} Feet Y.
 */
export function safeGround(world, x, z, nearY) {
  const y = groundAt(world, x, z, nearY + 40);
  if (saneY(y, nearY)) return y;
  const top = solidTop(world, x, z, nearY + 40, nearY);
  const feet = floorAt(world, Math.floor(x), Math.floor(z), top + 1);
  if (feet >= 0 && saneY(feet, nearY)) return feet;
  return saneY(top + 1, nearY) ? top + 1 : Math.max(SEA_LEVEL + 1, Math.round(nearY));
}

/** Whether a guest put here would stand on dry ground in open air.
 * @param {Object} world World. @param {number} x X. @param {number} z Z. @param {number} nearY Hearth height. @returns {boolean} It holds. */
export function standable(world, x, z, nearY) {
  const y = groundAt(world, x, z, nearY + 40);
  return saneY(y, nearY) && !buried(world, x, y, z);
}

/**
 * The wanted spot when it holds, else the nearest cell within a few rings that does.
 * @param {Object} world World. @param {number} x X. @param {number} z Z. @param {number} nearY Hearth height. @param {number} [rings] How far to look.
 * @returns {{x: number, z: number, y: number}|null} A spot, or null.
 */
export function nearestStandable(world, x, z, nearY, rings = 3) {
  if (standable(world, x, z, nearY)) return { x, z, y: safeGround(world, x, z, nearY) };
  for (let ring = 1; ring <= rings; ring += 1) for (let k = 0; k < 8; k += 1) {
    const a = (k / 8) * Math.PI * 2 + ring, nx = x + Math.sin(a) * ring * 1.3, nz = z + Math.cos(a) * ring * 1.3;
    if (standable(world, nx, nz, nearY)) return { x: nx, z: nz, y: safeGround(world, nx, nz, nearY) };
  }
  return null;
}

/**
 * A ring spot around the hearth that holds: the last resort, so nobody is
 * ever left in the rock.
 * @param {Object} world World. @param {Object} hearth The hearth cell. @param {string|number} salt Varies it per guest.
 * @returns {{x: number, z: number, y: number}} A spot.
 */
export function hearthRing(world, hearth, salt) {
  for (let k = 0; k < 12; k += 1) {
    const a = hashUnit(`ring:${salt}:${k}`) * Math.PI * 2, r = 5 + hashUnit(`ringr:${salt}:${k}`) * 5;
    const spot = nearestStandable(world, hearth.x + Math.sin(a) * r, hearth.z + Math.cos(a) * r, hearth.y, 1);
    if (spot) return spot;
  }
  return { x: hearth.x + 1.5, z: hearth.z + 1.5, y: safeGround(world, hearth.x + 1.5, hearth.z + 1.5, hearth.y) };
}

/**
 * The standable ground of a column, looking down past the trees: the
 * feet height above the first solid cell that is not a trunk or a crown,
 * or -1 for water, a full column or no room to stand.
 * @param {import('../world/world.js').World} world The world.
 * @param {number} x World X. @param {number} z World Z.
 * @param {number} from Y to look down from.
 * @returns {number} Feet Y, or -1.
 */
export function groundAt(world, x, z, from) {
  const cx = Math.floor(x), cz = Math.floor(z);
  if (typeof world.ensureAround === 'function') world.ensureAround(cx, cz, 0);
  for (let y = Math.min(CHUNK_Y - 1, Math.floor(from)); y >= 1; y -= 1) {
    const id = world.getBlock(cx, y, cz);
    if (id === MAT.VOID || id === MAT.CANOPY || id === MAT.EMBERWOOD) continue;
    if (isLiquid(id)) return -1;
    if (!isSolid(id)) continue;
    const feet = floorAt(world, cx, cz, y + 1);
    return feet >= 0 && feet <= y + 2 ? feet : -1;
  }
  return -1;
}

/**
 * Deterministic 0..1 from a string (FNV-1a).
 * @param {string} salt Anything stable.
 * @returns {number} A value in [0, 1).
 */
export function hashUnit(salt) {
  let h = 2166136261;
  for (let i = 0; i < salt.length; i += 1) { h ^= salt.charCodeAt(i); h = Math.imul(h, 16777619); }
  return (h >>> 0) / 4294967296;
}

/**
 * Walk guest `i` one frame toward its target, snapping to the ground.
 * @param {import('./guestCrowd.js').GuestCrowd} c The crowd.
 * @param {number} i Guest index.
 * @param {number} dt Real seconds.
 * @param {number} speed Cells per second.
 * @param {number} arrived Cells within which the walk is done.
 * @returns {boolean} True when the target is reached.
 */
export function steerGuest(c, i, dt, speed, arrived) {
  let dx = c.tx[i] - c.x[i], dz = c.tz[i] - c.z[i];
  const dist = Math.hypot(dx, dz);
  if (dist <= arrived) return true;
  dx /= dist; dz /= dist;
  let px = 0, pz = 0;
  for (let j = 0; j < GUEST_COUNT; j += 1) {
    if (j === i || c.state[j] === GUEST_STATE.GONE) continue;
    const ox = c.x[i] - c.x[j], oz = c.z[i] - c.z[j], d2 = ox * ox + oz * oz;
    if (d2 > 0 && d2 < SPACE * SPACE) { const d = Math.sqrt(d2); px += (ox / d) * (SPACE - d); pz += (oz / d) * (SPACE - d); }
  }
  for (const a of c.society.agents) {
    const ox = c.x[i] - a.position.x, oz = c.z[i] - a.position.z, d2 = ox * ox + oz * oz;
    if (d2 > 0 && d2 < SPACE * SPACE) { const d = Math.sqrt(d2); px += (ox / d) * (SPACE - d); pz += (oz / d) * (SPACE - d); }
  }
  let mx = dx + px * PUSH, mz = dz + pz * PUSH;
  const ml = Math.hypot(mx, mz) || 1; mx /= ml; mz /= ml;
  // Every whisker that lands on standable ground is scored by the progress
  // it makes, less a price for scrambling up a bank; the best step wins.
  const base = Math.atan2(mx, mz), side = c.dodgeDir[i] >= 0 ? 1 : -1;
  let best = -Infinity, bx = 0, bz = 0, by = c.y[i], bcx = c.cellX[i], bcz = c.cellZ[i], bh = base;
  for (let w = 0; w < WHISKERS.length; w += 1) {
    const heading = base + WHISKERS[w] * side;
    const nx = c.x[i] + Math.sin(heading) * speed * dt, nz = c.z[i] + Math.cos(heading) * speed * dt;
    const cx = Math.floor(nx), cz = Math.floor(nz);
    let y = c.y[i], score = Math.cos(WHISKERS[w]);
    if (cx !== c.cellX[i] || cz !== c.cellZ[i]) {
      if (typeof c.world.ensureAround === 'function') c.world.ensureAround(cx, cz, 0);
      y = groundAt(c.world, cx, cz, c.y[i] + 3);
      if (y < 0 || y - c.y[i] > SCRAMBLE || c.y[i] - y > DROP) continue;
      if (y - c.y[i] > STEP) score -= 0.5;
    }
    if (score > best) { best = score; bx = nx; bz = nz; by = y; bcx = cx; bcz = cz; bh = heading; }
    if (w === 0 && score >= 1) break;
  }
  if (best === -Infinity) { c.dodgeDir[i] = -side; return false; }
  c.x[i] = bx; c.z[i] = bz; c.cellX[i] = bcx; c.cellZ[i] = bcz; c.facing[i] = bh;
  // Feet on the ground every step, not only on a new cell.
  const nearY = c.society.settlement.hearth.y;
  const feet = groundAt(c.world, bcx, bcz, by + 3);
  const settled = feet >= 0 && Math.abs(feet - by) <= SCRAMBLE ? feet : by;
  c.y[i] = saneY(settled, nearY) ? settled : safeGround(c.world, bcx, bcz, nearY);
  return false;
}

/**
 * A spot on the group's talking circle, facing its centre.
 * @param {import('./guestCrowd.js').GuestCrowd} c The crowd.
 * @param {Object} group The group.
 * @param {number} i Guest index.
 * @param {number} [salt] Shuffles the seat.
 * @returns {{x: number, z: number, facing: number}} The spot.
 */
export function circleSpot(c, group, i, salt = 0) {
  const centre = c.meetingSpot(group);
  const n = group.members.length, k = group.members.indexOf(i);
  const r = 0.9 + n * 0.16;
  const angle = ((k + salt * 3) / n) * Math.PI * 2;
  const x = centre.x + Math.sin(angle) * r, z = centre.z + Math.cos(angle) * r;
  return { x, z, facing: Math.atan2(centre.x - x, centre.z - z) };
}

/**
 * A spot on the edge of the group's floor, facing the stage.
 * @param {import('./guestCrowd.js').GuestCrowd} c The crowd.
 * @param {Object} group The group.
 * @param {number} i Guest index.
 * @param {number} [salt] Shuffles the spot.
 * @returns {{x: number, z: number, facing: number}} The spot.
 */
export function floorEdgeSpot(c, group, i, salt = 0) {
  const hearth = c.society.settlement.hearth;
  const stage = STAGES[group.dest.kind === 'floor' ? group.dest.stage : 0];
  const floor = spotAt(hearth, stage.floor), top = spotAt(hearth, stage);
  const angle = hashUnit(`edge:${i}:${salt}`) * Math.PI * 2;
  const r = stage.floor.radius + 0.6 + hashUnit(`ring:${i}:${salt}`) * 1.4;
  const x = floor.x + Math.sin(angle) * r, z = floor.z + Math.cos(angle) * r;
  return { x, z, facing: Math.atan2(top.x - x, top.z - z) };
}

/**
 * A spot in front of the bar.
 * @param {import('./guestCrowd.js').GuestCrowd} c The crowd.
 * @param {number} i Guest index.
 * @param {number} [salt] Shuffles the spot.
 * @returns {{x: number, z: number, facing: number}} The spot.
 */
export function barSpot(c, i, salt = 0) {
  const hearth = c.society.settlement.hearth;
  const bar = spotAt(hearth, BAR);
  const along = (hashUnit(`bar:${i}:${salt}`) - 0.5) * BAR.length;
  const x = bar.x + along, z = bar.z - 1.4 - hashUnit(`barrow:${i}:${salt}`) * 0.8;
  return { x, z, facing: Math.atan2(bar.x + along - x, bar.z - z) };
}

/**
 * A seat around the group's camp, facing its fire.
 * @param {import('./guestCrowd.js').GuestCrowd} c The crowd.
 * @param {Object} group The group.
 * @param {number} i Guest index.
 * @param {number} [salt] Shuffles the seat.
 * @returns {{x: number, z: number, facing: number}} The spot.
 */
export function campSpot(c, group, i, salt = 0) {
  const camp = c.night.camps[group.dest.camp];
  const angle = hashUnit(`camp:${i}:${salt}`) * Math.PI * 2, r = 1.6 + hashUnit(`campr:${i}:${salt}`) * 2;
  const x = camp.x + Math.sin(angle) * r, z = camp.z + Math.cos(angle) * r;
  return { x, z, facing: Math.atan2(camp.x - x, camp.z - z) };
}

/**
 * Every cell any blueprint would cover at this hearth, with a one-cell
 * margin, plus the floors and the bar, as `"x,z"` keys.
 * @param {{x: number, y: number, z: number}} hearth The hearth cell.
 * @returns {Set<string>} Footprint keys.
 */
export function footprintSet(hearth) {
  const keys = new Set();
  const mark = (x, z) => { for (let dx = -1; dx <= 1; dx += 1) for (let dz = -1; dz <= 1; dz += 1) keys.add(`${x + dx},${z + dz}`); };
  for (const bp of BLUEPRINTS) { let cells = []; try { cells = bp.plan(hearth) || []; } catch { cells = []; } for (const cell of cells) mark(cell.x, cell.z); }
  for (const stage of STAGES) { const f = spotAt(hearth, stage.floor), r = Math.ceil(stage.floor.radius + 2); for (let dx = -r; dx <= r; dx += 1) for (let dz = -r; dz <= r; dz += 1) if (dx * dx + dz * dz <= r * r) keys.add(`${Math.floor(f.x) + dx},${Math.floor(f.z) + dz}`); }
  const bar = spotAt(hearth, BAR); for (let dx = -3; dx <= 3; dx += 1) for (let dz = -3; dz <= 3; dz += 1) keys.add(`${Math.floor(bar.x) + dx},${Math.floor(bar.z) + dz}`);
  return keys;
}

/**
 * Lay the night's camps: spots across the valley within `CAMP_REACH` of the
 * hearth, at least `CAMP_GAP` apart, on ground that holds, clear of every
 * building and floor. Seeded from the named places, then rings around
 * the settlement, so a grove, the shore and the open ground all get one.
 * @param {import('../world/world.js').World} world The world.
 * @param {import('./settlement.js').Settlement} settlement The settlement, for the hearth and what is built.
 * @param {string} salt Varies the ring offsets night to night.
 * @returns {Array<{x: number, z: number, y: number, name: string}>} Camps.
 */
export function layoutCamps(world, settlement, salt = '') {
  const hearth = settlement.hearth, taken = footprintSet(hearth);
  const natural = naturalPlaces(world, hearth);
  const named = [...natural, ...builtPlaces(settlement)];
  const candidates = [];
  for (const p of natural) {
    const dx = p.x - hearth.x, dz = p.z - hearth.z, d = Math.hypot(dx, dz) || 1, r = Math.min(d, CAMP_REACH - 2);
    candidates.push({ x: hearth.x + (dx / d) * r, z: hearth.z + (dz / d) * r });
  }
  const spin = hashUnit(`camps:${salt}`) * Math.PI * 2;
  for (const [radius, n] of RINGS) for (let k = 0; k < n; k += 1) { const a = spin + (k / n) * Math.PI * 2; candidates.push({ x: hearth.x + Math.sin(a) * radius, z: hearth.z + Math.cos(a) * radius }); }
  const camps = [];
  const nameOf = (x, z) => { let best = null, bd = Infinity; for (const p of named) { const d = Math.hypot(p.x - x, p.z - z); if (d < bd) { bd = d; best = p; } } return best ? best.name : 'the open ground'; };
  for (const cand of candidates) {
    if (camps.length >= CAMPS_MIN + 6) break;
    let spot = null;
    for (let ring = 0; ring < 5 && !spot; ring += 1) for (let k = 0; k < 8 && !spot; k += 1) {
      const a = (k / 8) * Math.PI * 2, x = Math.round(cand.x + Math.sin(a) * ring * 1.5), z = Math.round(cand.z + Math.cos(a) * ring * 1.5);
      if (Math.hypot(x - hearth.x, z - hearth.z) > CAMP_REACH || taken.has(`${x},${z}`)) continue;
      if (camps.some((c) => Math.hypot(c.x - x, c.z - z) < CAMP_GAP)) continue;
      if (standable(world, x + 0.5, z + 0.5, hearth.y)) spot = { x: x + 0.5, z: z + 0.5, y: safeGround(world, x + 0.5, z + 0.5, hearth.y), name: nameOf(x, z) };
    }
    if (spot) camps.push(spot);
  }
  return camps;
}

/**
 * A stop for a group: the first by the night's share of camps, later ones
 * always of a different kind than the last, so everyone circulates.
 * @param {Object} group The group. @param {Object|null} from The stop they are leaving. @param {number} roll 0..1. @param {number} camps How many camps there are.
 * @returns {{kind: string, stage?: number, camp?: number}} A stop.
 */
export function pickDest(group, from, roll, camps) {
  const camp = () => ({ kind: 'camp', camp: Math.floor(hashUnit(`camp:${group.members[0]}:${group.moves}`) * Math.max(1, camps)) });
  const floor = () => ({ kind: 'floor', stage: roll < 0.65 ? 0 : 1 });
  if (!camps) return roll < 0.85 ? floor() : { kind: 'bar' };
  if (!from) return roll < CAMP_SHARE ? camp() : roll < CAMP_SHARE + (1 - CAMP_SHARE) * 0.8 ? floor() : { kind: 'bar' };
  if (from.kind === 'camp') return floor();
  if (from.kind === 'floor') return roll < 0.35 ? { kind: 'bar' } : camp();
  return floor();
}

/** What a stop is called. @param {Object} dest A stop. @returns {string} "main floor", "a camp near the North Grove". */
export function spotName(night, dest) {
  if (dest.kind === 'bar') return 'the bar';
  if (dest.kind === 'floor') return dest.stage === 0 ? 'main floor' : 'second stage';
  const camp = night && night.camps[dest.camp];
  return `a camp near ${camp ? camp.name : 'the open ground'}`;
}
