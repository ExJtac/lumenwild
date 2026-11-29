/**
 * @file A herd: every animal of one species, kept in flat arrays and drawn instanced.
 *
 * State lives in typed arrays indexed by animal, packed tight with swap-remove
 * so the instanced meshes draw exactly `count` animals and nothing else. The
 * herd walks its animals over the terrain skin the same way people do — via
 * `floorAt` — but only probes the floor when an animal crosses into a new
 * cell, so a grazing flock costs almost nothing.
 *
 * @module fauna/herd
 */

import { floorAt } from '../agents/pathfind.js';
import { CHUNK_X, CHUNK_Z, isLiquid } from '../core/constants.js';
import { groundAt } from './ground.js';
import { STATE, STATE_NAMES, decide, breed } from './steer.js';
import { makeRng } from '../core/rng.js';

/** Seeded, so a run of the valley's animals is reproducible. @type {function(): number} */
const rand = makeRng(0x4e5d);
import { TIME_SCALE } from '../agents/society.js';

/** Movement runs in real seconds while clocks run in in-game ones; this converts between them. */
const REAL = 1 / TIME_SCALE;
import { buildParts, writeInstances, clearInstance } from './herdMesh.js';
import { ADULT_AGE } from './species.js';

/** Rate the drawn height eases toward the probed floor. @type {number} */
const SETTLE = 8;

export class Herd {
  /**
   * @param {import('./species.js').Species} species What the herd is made of.
   * @param {number} capacity Maximum animals ever alive at once.
   * @param {import('three').Scene|null} scene Scene to draw into; null for headless.
   */
  constructor(species, capacity, scene) {
    this.species = species;
    this.capacity = capacity;
    this.count = 0;

    this.x = new Float32Array(capacity);
    this.y = new Float32Array(capacity);
    this.z = new Float32Array(capacity);
    this.floorY = new Float32Array(capacity);
    this.heading = new Float32Array(capacity);
    this.speed = new Float32Array(capacity);
    this.hunger = new Float32Array(capacity);
    this.age = new Float32Array(capacity);
    this.gait = new Float32Array(capacity);
    this.turnClock = new Float32Array(capacity);
    /** Seconds left of side-stepping after a blocked crossing. */
    this.evade = new Float32Array(capacity);
    /** 1 once the floor has been verified against loaded terrain. */
    this.grounded = new Uint8Array(capacity);
    /** Cumulative seconds a person has spent beside a tameable animal. */
    this.tame = new Float32Array(capacity);
    /** Who is doing the taming, per animal. @type {Array<string|null>} */
    this.tameWho = new Array(capacity).fill(null);
    /** Time since the animal last yielded. */
    this.yieldClock = new Float32Array(capacity);
    this.state = new Uint8Array(capacity);
    this.cellX = new Int32Array(capacity);
    this.cellZ = new Int32Array(capacity);
    /** Bonded person, by agent id. @type {Array<string|null>} */
    this.bondedTo = new Array(capacity).fill(null);

    /** Flock centre, refreshed each update. */
    this.cx = 0;
    this.cz = 0;
    this.breedCooldown = 0;
    this.breedClock = 0;

    const parts = buildParts(species, capacity, scene);
    this.materials = parts.materials;
    this.body = parts.body;
    this.head = parts.head;
    this.legs = parts.legs;
  }

  /**
   * Add an animal at a cell.
   * @param {number} x World X.
   * @param {number} y Floor Y the animal stands on.
   * @param {number} z World Z.
   * @param {Object} [opts] Overrides: heading, age, hunger, state, bondedTo, tame, yieldClock.
   * @returns {number} The new index, or -1 when the herd is full.
   */
  add(x, y, z, opts = {}) {
    if (this.count >= this.capacity) return -1;
    const i = this.count;
    this.count += 1;
    this.x[i] = x; this.y[i] = y; this.z[i] = z; this.floorY[i] = y;
    this.heading[i] = opts.heading === undefined ? rand() * Math.PI * 2 : opts.heading;
    this.speed[i] = 0;
    this.hunger[i] = opts.hunger === undefined ? 0.2 : opts.hunger;
    this.age[i] = opts.age === undefined ? ADULT_AGE : opts.age;
    this.gait[i] = 0;
    this.turnClock[i] = rand() * 2;
    this.evade[i] = 0;
    this.grounded[i] = 1;
    this.tame[i] = opts.tame || 0;
    this.tameWho[i] = null;
    this.yieldClock[i] = opts.yieldClock || 0;
    this.state[i] = opts.state === undefined ? STATE.WANDER : opts.state;
    this.cellX[i] = Math.floor(x);
    this.cellZ[i] = Math.floor(z);
    this.bondedTo[i] = opts.bondedTo || null;
    return i;
  }

  /**
   * Remove an animal, moving the last one into its slot.
   * @param {number} i Animal index.
   * @returns {void}
   */
  remove(i) {
    const last = this.count - 1;
    if (i < 0 || i > last) return;
    if (i !== last) {
      for (const arr of [this.x, this.y, this.z, this.floorY, this.heading, this.speed, this.hunger,
        this.age, this.gait, this.turnClock, this.evade, this.grounded, this.tame, this.yieldClock, this.state, this.cellX, this.cellZ]) {
        arr[i] = arr[last];
      }
      this.bondedTo[i] = this.bondedTo[last];
      this.tameWho[i] = this.tameWho[last];
    }
    this.bondedTo[last] = null;
    this.tameWho[last] = null;
    this.count = last;
    clearInstance(this, last);
  }

  /**
   * Nearest animal in this herd to a point.
   * @param {number} px Query X.
   * @param {number} pz Query Z.
   * @param {number} radius Cells.
   * @param {number} [skip=-1] Index to ignore, for herdmate queries.
   * @returns {number} Index, or -1.
   */
  nearest(px, pz, radius, skip = -1) {
    let best = -1;
    let bestD = radius * radius;
    for (let i = 0; i < this.count; i += 1) {
      if (i === skip) continue;
      const dx = this.x[i] - px;
      const dz = this.z[i] - pz;
      const d = dx * dx + dz * dz;
      if (d < bestD) { bestD = d; best = i; }
    }
    return best;
  }

  /**
   * Advance every animal: decide, walk, breed, then pose the instances.
   * @param {number} dt In-game seconds.
   * @param {Object} ctx Sim context: { world, night, people, predators, prey, log, hunted }.
   * @returns {void}
   */
  update(dt, ctx) {
    if (this.count) {
      let sx = 0;
      let sz = 0;
      for (let i = 0; i < this.count; i += 1) { sx += this.x[i]; sz += this.z[i]; }
      this.cx = sx / this.count;
      this.cz = sz / this.count;
    }
    for (let i = 0; i < this.count; i += 1) {
      decide(this, i, dt, ctx);
      this.move(i, dt, ctx.world);
    }
    breed(this, dt, ctx);
    writeInstances(this);
  }

  /** Pose the instances without simulating, e.g. right after spawning. @returns {void} */
  pose() {
    writeInstances(this);
  }

  /**
   * Step one animal along its heading, tracking the walkable floor.
   * @param {number} i Animal index.
   * @param {number} dt In-game seconds.
   * @param {import('../world/world.js').World} world Terrain to walk on.
   * @returns {void}
   */
  move(i, dt, world) {
    if (!this.grounded[i]) this.reground(i, world);
    const sp = this.speed[i];
    if (sp > 0) {
      const h = this.heading[i];
      const nx = this.x[i] + Math.sin(h) * sp * dt * REAL;
      const nz = this.z[i] + Math.cos(h) * sp * dt * REAL;
      const cx = Math.floor(nx);
      const cz = Math.floor(nz);
      if (cx !== this.cellX[i] || cz !== this.cellZ[i]) {
        // Only probe the terrain on a cell crossing; unloaded ground is walked blind.
        const chunk = world.getChunk(Math.floor(cx / CHUNK_X), Math.floor(cz / CHUNK_Z));
        if (chunk) {
          const fy = floorAt(world, cx, cz, this.floorY[i]);
          const rise = fy - this.floorY[i];
          // A species' climb up, two cells down, never into water.
          if (fy < 0 || rise > this.species.climb + 0.01 || rise < -2.01 || isLiquid(world.getBlock(cx, fy, cz))) {
            this.sidestep(i, h);
            return;
          }
          this.floorY[i] = fy;
        } else this.grounded[i] = 0;
        this.cellX[i] = cx;
        this.cellZ[i] = cz;
      }
      this.x[i] = nx;
      this.z[i] = nz;
      this.gait[i] += sp * dt * REAL * 4;
      if (h > 12.6 || h < -12.6) this.heading[i] = h % (Math.PI * 2);
    }
    this.y[i] += (this.floorY[i] - this.y[i]) * Math.min(1, dt * REAL * SETTLE);
  }

  /**
   * Blocked: veer off to one side for a moment rather than butting the wall,
   * and re-check the ground underfoot in case the remembered floor was wrong.
   * @param {number} i Animal index.
   * @param {number} h Heading that was blocked.
   * @returns {void}
   */
  sidestep(i, h) {
    this.grounded[i] = 0;
    this.heading[i] = h + Math.PI * (0.35 + rand() * 0.4) * (rand() < 0.5 ? 1 : -1);
    this.evade[i] = 0.6 + rand() * 0.6;
    this.turnClock[i] = 1 + rand();
  }

  /**
   * Re-sync the remembered floor to the terrain under the animal, once its chunk is loaded.
   * @param {number} i Animal index.
   * @param {import('../world/world.js').World} world Terrain to probe.
   * @returns {void}
   */
  reground(i, world) {
    const cx = this.cellX[i];
    const cz = this.cellZ[i];
    if (!world.getChunk(Math.floor(cx / CHUNK_X), Math.floor(cz / CHUNK_Z))) return;
    let here = floorAt(world, cx, cz, this.floorY[i]);
    if (here < 0 || isLiquid(world.getBlock(cx, here, cz))) here = groundAt(world, cx, cz);
    if (here >= 0) this.floorY[i] = here;
    this.grounded[i] = 1;
  }

  /** @returns {Object} Serialisable herd state. */
  serialize() {
    const animals = [];
    for (let i = 0; i < this.count; i += 1) {
      animals.push({
        x: this.x[i], y: this.y[i], z: this.z[i], h: this.heading[i],
        age: this.age[i], hunger: this.hunger[i], state: STATE_NAMES[this.state[i]],
        bondedTo: this.bondedTo[i], tame: this.tame[i], yieldClock: this.yieldClock[i],
      });
    }
    return { species: this.species.id, breedCooldown: this.breedCooldown, animals };
  }

  /**
   * Replace the herd with saved animals.
   * @param {Object} raw Previously serialised herd.
   * @returns {void}
   */
  restore(raw) {
    if (!raw || !Array.isArray(raw.animals)) return;
    while (this.count) this.remove(this.count - 1);
    this.breedCooldown = typeof raw.breedCooldown === 'number' ? raw.breedCooldown : 0;
    for (const a of raw.animals) {
      if (!a || !Number.isFinite(a.x) || !Number.isFinite(a.y) || !Number.isFinite(a.z)) continue;
      const state = Math.max(0, STATE_NAMES.indexOf(a.state));
      this.add(a.x, a.y, a.z, {
        heading: a.h, age: a.age, hunger: a.hunger, state,
        bondedTo: typeof a.bondedTo === 'string' ? a.bondedTo : null, tame: a.tame, yieldClock: a.yieldClock,
      });
    }
    writeInstances(this);
  }

  /** Release GPU resources. @returns {void} */
  dispose() {
    for (const mesh of [this.body, this.head, this.legs]) {
      if (mesh.parent) mesh.parent.remove(mesh);
      mesh.dispose();
    }
    for (const m of this.materials) m.dispose();
    this.count = 0;
  }
}
