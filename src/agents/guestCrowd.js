/**
 * @file The guest crowd, simulated: a hundred and fifty people who come in
 * for the evening from every side of the valley. Each day, a little before
 * the floor opens, the night is planned from the seed and the day — groups
 * of three to six, each with a start time, a compass edge to appear on and
 * a first destination: a floor, the bar, or one of the camps laid across
 * the valley. They walk in (ground-snapped, sidestepping walls), stand in
 * circles talking, dance at the floor edges, sit at the camps, drink at the
 * bar, and every few minutes a group moves on somewhere else, so the whole
 * valley sees people all night. When the party dies or dawn comes they walk
 * back out the way they came. Typed arrays, no scene: the host runs this
 * like the herds and streams it; the renderer draws from the same contract.
 *
 * @module agents/guestCrowd
 */

import { GUEST_COUNT, GROUP_MIN, GROUP_MAX, ARRIVE_FROM, ARRIVE_SPREAD, EDGE_RADIUS, WALK_SPEED, GUEST_STATE, CAMP_SHARE, ROAM_MIN, ROAM_MAX, guestPersona } from './guests.js';
import { STAGES, BAR, spotAt, raveLive, RAVE_END, AFTERPARTY_END } from './rave.js';
import { steerGuest, circleSpot, floorEdgeSpot, barSpot, campSpot, layoutCamps, pickDest, spotName, COMPASS, hashUnit,
  saneY, buried, safeGround, standable, nearestStandable, hearthRing } from './guestSteer.js';

/** Real seconds a circle, a dance, a seat or a drink holds before people shuffle or move on. */
const MINGLE = [30, 60], DANCE = [40, 90], CHILL = [40, 90], DRINK = [15, 30];
/** Cells within which a walker has arrived, and seconds without progress before a stumble. */
const ARRIVED = 1.2, STUCK_AFTER = 6;
/** Rings searched around a wanted spot for ground that actually holds. @type {number} */
const SPOT_RINGS = 3;
/** Most people dancing on the two floors at once; the rest wait at the edge. @type {number} */
export const FLOOR_CAP = 60;

const S = GUEST_STATE;
/** A timer drawn from a range by a roll. @returns {number} Seconds. */
const span = ([lo, hi], roll) => lo + roll * (hi - lo);

export class GuestCrowd {
  /**
   * @param {import('../world/world.js').World} world The terrain they walk.
   * @param {import('../agents/society.js').Society} society The settlers, for the hearth, the sky and the log.
   * @param {{log?: function(string, Object=): void}} [hooks] Chronicle sink.
   */
  constructor(world, society, hooks = {}) {
    this.world = world;
    this.society = society;
    this.log = typeof hooks.log === 'function' ? hooks.log : () => {};
    const n = GUEST_COUNT;
    this.x = new Float32Array(n); this.y = new Float32Array(n); this.z = new Float32Array(n);
    this.facing = new Float32Array(n); this.tx = new Float32Array(n); this.tz = new Float32Array(n);
    this.timer = new Float32Array(n); this.dodge = new Float32Array(n); this.dodgeDir = new Float32Array(n);
    this.state = new Uint8Array(n).fill(S.GONE); this.group = new Uint8Array(n);
    this.cellX = new Int32Array(n); this.cellZ = new Int32Array(n);
    this.lastDist = new Float32Array(n); this.stuck = new Float32Array(n);
    /** Personas, made once each. @type {Array<Object|null>} */
    this.personas = new Array(n).fill(null);
    /** Looks, fixed per guest number. @type {Array<{id: number, name: string, style: number, pack: boolean, glasses: boolean}>} */
    this.records = Array.from({ length: n }, (_, i) => { const p = this.persona(i); return { id: i, name: p.name, style: p.look.style, pack: p.look.pack, glasses: p.look.glasses }; });
    /** The night's plan. @type {Object|null} */
    this.night = null;
    this.ready = true;
    this.day = 0;
    this.dancing = 0;
    /** How many times someone has been pulled back out of the rock. @type {number} */
    this.rescued = 0;
  }

  /** @returns {number} Guests in the valley right now. */
  get present() { let c = 0; for (let i = 0; i < GUEST_COUNT; i += 1) if (this.state[i] !== S.GONE) c += 1; return c; }

  /** @param {number} i Guest index. @returns {Object} Their persona, cached. */
  persona(i) { return this.personas[i] || (this.personas[i] = guestPersona(i)); }

  /** Plan tonight from the seed and the day: groups, edges, starts, first stops, camps. @param {number} day The day number. @returns {void} */
  plan(day) {
    const hearth = this.society.settlement.hearth, seed = this.world.seed, key = `${seed}:${day}`;
    const camps = layoutCamps(this.world, this.society.settlement, key);
    const groups = [];
    let i = 0, g = 0;
    while (i < GUEST_COUNT) {
      const left = GUEST_COUNT - i;
      let size = Math.min(left, GROUP_MIN + Math.floor(hashUnit(`size:${g}:${key}`) * (GROUP_MAX - GROUP_MIN + 1)));
      if (left - size > 0 && left - size < GROUP_MIN) size = left <= GROUP_MAX ? left : left - GROUP_MIN;
      // Every side of the valley sends people: octants in turn, water sides skipped.
      let octant = g % 8, edge = null;
      for (let turn = 0; turn < 8 && !edge; turn += 1) {
        const angle = (((octant + turn) % 8) / 8) * Math.PI * 2 + (hashUnit(`jit:${g}:${key}`) - 0.5) * 0.5;
        for (let r = EDGE_RADIUS; r >= 28 && !edge; r -= 2) {
          const ex = hearth.x + Math.sin(angle) * r, ez = hearth.z - Math.cos(angle) * r;
          if (standable(this.world, ex, ez, hearth.y)) edge = { x: ex, z: ez };
        }
        if (edge) octant = (octant + turn) % 8;
      }
      if (!edge) edge = { x: hearth.x, z: hearth.z - 30 };
      const members = []; for (let k = 0; k < size; k += 1) { members.push(i); this.group[i] = g; i += 1; }
      const group = { start: ARRIVE_FROM + hashUnit(`start:${g}:${key}`) * ARRIVE_SPREAD, octant, edge, dest: null, members, out: false, roam: 0, moves: 0 };
      group.dest = pickDest(group, null, hashUnit(`dest:${g}:${key}`), camps.length);
      groups.push(group);
      g += 1;
    }
    this.night = { day, groups, camps, out: 0, leaving: false, said: { arrive: false, all: false, leave: false } };
  }

  /** Put a group on the valley's edge, walking in. @param {Object} group The group. @returns {void} */
  spawn(group) {
    const hearth = this.society.settlement.hearth;
    group.out = true;
    this.night.out += 1;
    group.members.forEach((i, k) => {
      let at = null;
      for (let ring = 0; ring < 6 && !at; ring += 1) {
        const a = (k * 2.4 + ring * 1.7), r = ring === 0 ? 0 : 0.8 + ring * 0.9;
        at = nearestStandable(this.world, group.edge.x + Math.sin(a) * r, group.edge.z + Math.cos(a) * r, hearth.y, 1);
      }
      if (!at) at = hearthRing(this.world, hearth, i);
      this.x[i] = at.x; this.z[i] = at.z; this.y[i] = at.y;
      this.cellX[i] = Math.floor(at.x); this.cellZ[i] = Math.floor(at.z);
      this.dodge[i] = 0;
      this.walkTo(i, group, k);
    });
    group.roam = span([ROAM_MIN, ROAM_MAX], hashUnit(`roam:${group.members[0]}:${this.night.day}`));
    const lead = this.persona(group.members[0]);
    this.log(`${lead.name} and ${group.members.length - 1} friends in from ${lead.from}, bound for ${spotName(this.night, group.dest)}.`, { phase: 'guests', event: 'group', count: group.members.length, from: lead.from });
  }

  /** Point a guest at their group's meeting spot and set them walking. @returns {void} */
  walkTo(i, group, k) {
    const meet = this.meetingSpot(group);
    this.tx[i] = meet.x + Math.cos(k) * 1.2; this.tz[i] = meet.z + Math.sin(k) * 1.2;
    this.facing[i] = Math.atan2(this.tx[i] - this.x[i], this.tz[i] - this.z[i]);
    this.state[i] = S.ARRIVING; this.timer[i] = 0; this.lastDist[i] = Infinity; this.stuck[i] = 0;
  }

  /** Where a group gathers, on the near side of its stop. @param {Object} group The group. @returns {{x: number, z: number}} A point. */
  meetingSpot(group) {
    const hearth = this.society.settlement.hearth, d = group.dest;
    if (d.kind === 'camp') { const c = this.night.camps[d.camp]; return { x: c.x, z: c.z }; }
    const at = d.kind === 'bar' ? spotAt(hearth, BAR) : spotAt(hearth, STAGES[d.stage].floor);
    const r = d.kind === 'bar' ? 3 : STAGES[d.stage].floor.radius + 2.5;
    const dx = group.edge.x - at.x, dz = group.edge.z - at.z, len = Math.hypot(dx, dz) || 1;
    return { x: at.x + (dx / len) * r, z: at.z + (dz / len) * r };
  }

  /** A walker boxed in too long stumbles toward its target; a leaver has slipped out of sight. @returns {void} */
  unstick(i, dt, s) {
    const d = Math.hypot(this.tx[i] - this.x[i], this.tz[i] - this.z[i]);
    if (this.lastDist[i] - d > 0.5) { this.lastDist[i] = d; this.stuck[i] = 0; return; }
    this.stuck[i] += dt;
    if (this.stuck[i] < STUCK_AFTER) return;
    this.stuck[i] = 0; this.lastDist[i] = d;
    if (s === S.LEAVING && d < EDGE_RADIUS) { this.state[i] = S.GONE; return; }
    const hearth = this.society.settlement.hearth;
    for (let step = 3; step <= 9; step += 3) {
      const nx = this.x[i] + ((this.tx[i] - this.x[i]) / d) * step, nz = this.z[i] + ((this.tz[i] - this.z[i]) / d) * step;
      if (!standable(this.world, nx, nz, hearth.y)) continue;
      this.x[i] = nx; this.z[i] = nz; this.y[i] = safeGround(this.world, nx, nz, hearth.y);
      this.cellX[i] = Math.floor(nx); this.cellZ[i] = Math.floor(nz);
      return;
    }
  }

  /** A height a guest can stand at here, never under the map. @returns {number} Y. */
  ground(x, z, nearY) { return safeGround(this.world, x, z, nearY); }

  /** Where a group's live members stand, on average. @param {Object} group The group. @returns {{x: number, z: number}|null} A point. */
  centroid(group) {
    let x = 0, z = 0, n = 0;
    if (group) for (const i of group.members) if (this.state[i] !== S.GONE) { x += this.x[i]; z += this.z[i]; n += 1; }
    return n ? { x: x / n, z: z / n } : null;
  }

  /**
   * A spot a guest can really be put: the one wanted, else the nearest that
   * holds, else their group's own ground, else a ring by the hearth. Nothing
   * hands out a place in the rock, in the sea or under the map.
   * @param {number} i Guest index. @param {{x: number, z: number}} spot The wanted spot.
   * @returns {{x: number, z: number, y: number}} Where they go.
   */
  resolveSpot(i, spot) {
    const hearth = this.society.settlement.hearth;
    const near = nearestStandable(this.world, spot.x, spot.z, hearth.y, SPOT_RINGS);
    if (near) return near;
    const c = this.centroid(this.night ? this.night.groups[this.group[i]] : null);
    const byGroup = c ? nearestStandable(this.world, c.x, c.z, hearth.y, SPOT_RINGS) : null;
    return byGroup || hearthRing(this.world, hearth, i);
  }

  /**
   * Anyone under the map, in the sea or sealed inside a cell is put back on
   * ground that holds, the moment it is noticed.
   * @param {number} i Guest index.
   * @returns {boolean} Whether they had to be moved.
   */
  rescue(i) {
    const hearth = this.society.settlement.hearth;
    if (saneY(this.y[i], hearth.y) && !buried(this.world, this.x[i], this.y[i], this.z[i])) return false;
    const at = this.resolveSpot(i, { x: this.x[i], z: this.z[i] });
    this.x[i] = at.x; this.z[i] = at.z; this.y[i] = at.y;
    this.cellX[i] = Math.floor(at.x); this.cellZ[i] = Math.floor(at.z);
    this.lastDist[i] = Infinity; this.stuck[i] = 0; this.rescued += 1;
    return true;
  }

  /** One frame. @param {number} dt Real seconds. @param {number} [phase] Sky phase; the society's when omitted. @returns {void} */
  update(dt, phase = this.society.phase) {
    const p = ((phase % 1) + 1) % 1;
    const daytime = p >= AFTERPARTY_END && p < ARRIVE_FROM;
    if (daytime) { if (!this.ready) { this.state.fill(S.GONE); this.night = null; this.ready = true; } return; }
    if (this.ready) { this.day += 1; this.plan(this.day); this.ready = false; }
    const night = this.night;
    if (!night) return;
    for (const group of night.groups) if (!group.out && p >= group.start && p < RAVE_END) this.spawn(group);
    if (night.out && !night.said.arrive) { night.said.arrive = true; this.log(`Guests are coming in from the ${COMPASS[night.groups[0].octant]} for the night: ${this.present} so far.`, { phase: 'guests', event: 'arrive', count: this.present }); }
    if (night.out === night.groups.length && !night.said.all) { night.said.all = true; this.log(`The last of the guests are in: ${this.present} for the night.`, { phase: 'guests', event: 'all', count: this.present }); }
    const over = (p >= RAVE_END || p < AFTERPARTY_END) && !raveLive(this.society, p);
    if (over && !night.leaving && night.out) { night.leaving = true; this.leaveAll(); }
    if (!night.leaving) this.roam(dt);
    this.step(dt);
  }

  /** Every few minutes a settled group moves on to a different kind of stop. @param {number} dt Real seconds. @returns {void} */
  roam(dt) {
    const night = this.night;
    for (const group of night.groups) {
      if (!group.out || group.members.some((i) => this.state[i] === S.ARRIVING)) continue;
      group.roam -= dt;
      if (group.roam > 0) continue;
      group.moves += 1;
      group.dest = pickDest(group, group.dest, hashUnit(`move:${group.members[0]}:${night.day}:${group.moves}`), night.camps.length);
      group.roam = span([ROAM_MIN, ROAM_MAX], hashUnit(`roam:${group.members[0]}:${night.day}:${group.moves}`));
      group.members.forEach((i, k) => { if (this.state[i] !== S.GONE) this.walkTo(i, group, k); });
    }
  }

  /** Send everyone back to their edge. @returns {void} */
  leaveAll() {
    const night = this.night;
    for (const group of night.groups) {
      if (!group.out) { group.out = true; continue; }
      for (const i of group.members) { if (this.state[i] === S.GONE) continue; this.state[i] = S.LEAVING; this.tx[i] = group.edge.x; this.tz[i] = group.edge.z; this.lastDist[i] = Infinity; this.stuck[i] = 0; }
    }
    this.log(`The guests drift off toward the ${COMPASS[night.groups[0].octant]} road.`, { phase: 'guests', event: 'leave', count: this.present });
  }

  /** Put a guest at a spot in a state for a while. @returns {void} */
  go(i, spot, state, range, roll) {
    const at = this.resolveSpot(i, spot);
    this.x[i] = at.x; this.z[i] = at.z; this.y[i] = at.y; this.facing[i] = spot.facing;
    this.cellX[i] = Math.floor(at.x); this.cellZ[i] = Math.floor(at.z);
    this.state[i] = state; this.timer[i] = span(range, roll);
  }

  /** What a guest does next at their stop, by a roll: floors dance (to the cap), drink and talk; camps sit and talk; the bar drinks and talks. @returns {void} */
  settle(i, group, roll) {
    const kind = group.dest.kind, s = this.state[i];
    if (kind === 'camp') { if (roll < 0.5) this.go(i, campSpot(this, group, i, roll), S.CHILL, CHILL, roll); else this.go(i, circleSpot(this, group, i, roll), S.MINGLING, MINGLE, roll); return; }
    if (kind === 'bar') { if (roll < 0.6) this.go(i, barSpot(this, i, roll), S.BAR, DRINK, roll); else this.go(i, circleSpot(this, group, i, roll), S.MINGLING, MINGLE, roll); return; }
    const wantDance = s === S.DANCING ? roll >= 0.3 : s === S.BAR ? true : roll < 0.7;
    if (wantDance && (s === S.DANCING || this.dancing < FLOOR_CAP)) { if (s !== S.DANCING) this.dancing += 1; this.go(i, floorEdgeSpot(this, group, i, roll), S.DANCING, DANCE, roll); return; }
    if (s === S.DANCING) this.dancing -= 1;
    if (roll < 0.2 || (s === S.DANCING && roll < 0.2)) this.go(i, barSpot(this, i, roll), S.BAR, DRINK, roll);
    else this.go(i, circleSpot(this, group, i, roll), S.MINGLING, MINGLE, roll);
  }

  /** Move everyone one frame. @param {number} dt Real seconds. @returns {void} */
  step(dt) {
    const night = this.night;
    this.dancing = 0; for (let i = 0; i < GUEST_COUNT; i += 1) if (this.state[i] === S.DANCING) this.dancing += 1;
    for (let i = 0; i < GUEST_COUNT; i += 1) {
      const s = this.state[i];
      if (s === S.GONE) continue;
      this.rescue(i);
      const group = night.groups[this.group[i]];
      this.timer[i] -= dt;
      if (s === S.ARRIVING || s === S.LEAVING) {
        const done = steerGuest(this, i, dt, WALK_SPEED, ARRIVED);
        if (!done) { this.unstick(i, dt, s); continue; }
        if (s === S.LEAVING) { this.state[i] = S.GONE; continue; }
        this.go(i, circleSpot(this, group, i), S.MINGLING, MINGLE, hashUnit(`m:${i}:${night.day}:${group.moves}`));
        continue;
      }
      if (this.timer[i] > 0) { if (s === S.DANCING) this.facing[i] += Math.sin(this.timer[i] * 1.7) * 0.02; continue; }
      this.settle(i, group, hashUnit(`r:${i}:${night.day}:${Math.floor(this.timer[i] * 100)}`));
    }
  }

  /** @returns {Array<Array<number>>} `[id, x, y, z, facing, state]` for everyone present. */
  rows() {
    const out = [];
    for (let i = 0; i < GUEST_COUNT; i += 1) if (this.state[i] !== S.GONE) out.push([i, +this.x[i].toFixed(2), +this.y[i].toFixed(2), +this.z[i].toFixed(2), +this.facing[i].toFixed(2), this.state[i]]);
    return out;
  }

  /** @returns {Array<Object>} `{ id, name, group, style, pack, glasses }` for everyone present. */
  list() {
    const out = [];
    for (let i = 0; i < GUEST_COUNT; i += 1) if (this.state[i] !== S.GONE) { const r = this.records[i]; out.push({ id: i, name: r.name, group: this.group[i], style: r.style, pack: r.pack, glasses: r.glasses }); }
    return out;
  }

  /** The groups in the valley, for the camera: where each stands and who is in it. @returns {Array<{id: number, x: number, z: number, spot: string, members: number[]}>} Groups with anyone present. */
  groups() {
    const out = [];
    if (!this.night) return out;
    this.night.groups.forEach((g, gi) => {
      const members = g.members.filter((i) => this.state[i] !== S.GONE);
      if (!members.length) return;
      const c = this.centroid(g);
      out.push({ id: gi, x: c.x, z: c.z, spot: spotName(this.night, g.dest), members });
    });
    return out;
  }

  /** Take a streamed row set onto this mirror. @param {Array<Array<number>>} rows From the wire. @returns {void} */
  applyRows(rows) {
    this.state.fill(S.GONE);
    for (const r of rows) {
      const i = r[0]; if (!(i >= 0 && i < GUEST_COUNT)) continue;
      this.x[i] = r[1]; this.y[i] = r[2]; this.z[i] = r[3]; this.facing[i] = r[4]; this.state[i] = r[5];
    }
  }

  /** @returns {Object} Small enough for the save: the plan and everyone present. */
  serialize() {
    const n = this.night;
    return { day: this.day, ready: this.ready, rows: this.rows(), groups: n ? n.groups.map((g) => ({ ...g, members: g.members.slice() })) : null, camps: n ? n.camps : null, out: n ? n.out : 0, leaving: n ? n.leaving : false, said: n ? { ...n.said } : null, nightDay: n ? n.day : 0 };
  }

  /** Restore a save. @param {Object} raw From `serialize`. @returns {void} */
  restore(raw) {
    if (!raw || typeof raw !== 'object') return;
    this.day = raw.day || 0; this.ready = raw.ready !== false;
    this.night = raw.groups ? { day: raw.nightDay || this.day, groups: raw.groups.map((g) => ({ roam: 0, moves: 0, ...g, members: g.members.slice() })), camps: Array.isArray(raw.camps) ? raw.camps : [], out: raw.out || 0, leaving: Boolean(raw.leaving), said: raw.said || { arrive: false, all: false, leave: false } } : null;
    if (this.night) this.night.groups.forEach((g, gi) => { for (const i of g.members) this.group[i] = gi; });
    this.applyRows(Array.isArray(raw.rows) ? raw.rows : []);
  }
}
