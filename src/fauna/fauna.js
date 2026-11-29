/**
 * @file The valley's animals: herds around the settlement, wild deer and wolves beyond.
 *
 * Owns one herd per species, seeds the starting populations on standable
 * ground, and runs the things that cross herds: taming (a person who keeps a
 * dog or cat company long enough is followed thereafter), passive yields (hens
 * lay into the settlement's stock), and the log lines for births and kills.
 * Time is scaled by the society's `TIME_SCALE` so animals and people share a day.
 *
 * @module fauna/fauna
 */

import { SPECIES, SPECIES_IDS, ADULT_AGE } from './species.js';
import { Herd } from './herd.js';
import { nearestPerson, personById } from './steer.js';
import { TIME_SCALE } from '../agents/society.js';
import { groundAt, flatAround } from './ground.js';
import { hash2 } from '../core/rng.js';

/** Starting populations: species, count, minimum and maximum cells from the hearth. */
const STARTING = Object.freeze([
  ['chicken', 6, 3, 20], ['sheep', 5, 4, 20], ['cow', 2, 6, 20], ['pig', 2, 6, 20],
  ['dog', 2, 2, 12], ['cat', 2, 2, 12], ['deer', 6, 40, 70], ['wolf', 3, 60, 90],
]);

/** Most animals a herd may hold. @type {Object<string, number>} */
const CAPACITY = Object.freeze({ chicken: 24, sheep: 16, cow: 8, pig: 10, dog: 6, cat: 6, deer: 12, wolf: 4 });

/** In-game seconds beside an animal before it bonds. @type {number} */
const TAME_SECONDS = 20;
/** Cells within which company counts. @type {number} */
const TAME_RADIUS = 2;
/** In-game seconds between eggs per hen. @type {number} */
const EGG_EVERY = 600;
/** Attempts to find standable ground per animal. @type {number} */
const SPAWN_TRIES = 16;
/** Of those, how many insist on flat ground before settling for any. @type {number} */
const FLAT_TRIES = 10;

export class Fauna {
  /**
   * @param {import('three').Scene|null} scene Scene to draw into.
   * @param {import('../world/world.js').World} world Terrain the animals walk.
   * @param {import('../agents/society.js').Society} society The people they live beside.
   * @param {{log?: function(string, Object=): void}} [hooks] Chronicle sink.
   */
  constructor(scene, world, society, hooks = {}) {
    this.world = world;
    this.society = society;
    this.log = typeof hooks.log === 'function' ? hooks.log : () => {};

    /** @type {Map<string, Herd>} */
    this.herds = new Map();
    for (const id of SPECIES_IDS) this.herds.set(id, new Herd(SPECIES[id], CAPACITY[id], scene));

    const all = [...this.herds.values()];
    /** Shared steering context, reused every frame. */
    this.ctx = {
      world,
      night: false,
      people: society.agents,
      predators: all.filter((h) => h.species.predator),
      prey: all.filter((h) => h.species.prey),
      log: this.log,
      hunted: (hunter, prey, index) => this.onHunted(hunter, prey, index),
    };

    this.eggClock = 0;
    this.eggsLaid = 0;
    this.spawnAll();
  }

  /**
   * Seed every starting population.
   * @returns {void}
   */
  spawnAll() {
    for (const [id, count, min, max] of STARTING) {
      const herd = this.herds.get(id);
      for (let n = 0; n < count; n += 1) {
        const cell = this.spawnCell(SPECIES_IDS.indexOf(id) * 100 + n, min, max);
        if (cell) herd.add(cell.x + 0.5, cell.y, cell.z + 0.5);
      }
      herd.pose();
    }
  }

  /**
   * A standable, dry cell in a ring around the hearth, deterministic per salt.
   * @param {number} salt Distinguishes animals.
   * @param {number} min Minimum cells from the hearth.
   * @param {number} max Maximum cells from the hearth.
   * @returns {{x:number,y:number,z:number}|null} The cell, or null when none was found.
   */
  spawnCell(salt, min, max) {
    const hearth = this.society.settlement.hearth;
    const seed = this.world.seed;
    for (let t = 0; t < SPAWN_TRIES; t += 1) {
      const angle = hash2(seed, salt, t) * Math.PI * 2;
      const dist = min + hash2(seed, t + 31, salt) * (max - min);
      const x = Math.round(hearth.x + Math.cos(angle) * dist);
      const z = Math.round(hearth.z + Math.sin(angle) * dist);
      this.world.ensureAround(x, z, 0);
      const y = groundAt(this.world, x, z);
      if (y >= 0 && (t >= FLAT_TRIES || flatAround(this.world, x, z, y))) return { x, y, z };
    }
    return null;
  }

  /**
   * A predator caught its prey.
   * @param {Herd} hunter The predator's herd.
   * @param {Herd} prey The prey's herd.
   * @param {number} index Prey index.
   * @returns {void}
   */
  onHunted(hunter, prey, index) {
    prey.remove(index);
    this.log(`A ${hunter.species.label.toLowerCase()} took a ${prey.species.label.toLowerCase()} in the dark.`,
      { species: prey.species.id, by: hunter.species.id, left: prey.count });
  }

  /**
   * Advance every herd and the cross-herd rules.
   * @param {number} dt Real seconds since the last frame.
   * @returns {void}
   */
  update(dt) {
    const scaled = dt * TIME_SCALE;
    this.ctx.night = Boolean(this.society.night);
    for (const herd of this.herds.values()) herd.update(scaled, this.ctx);
    this.tameStep(scaled);
    this.yieldStep(scaled);
  }

  /**
   * People who keep company with a dog or cat are adopted by it.
   * @param {number} dt In-game seconds.
   * @returns {void}
   */
  tameStep(dt) {
    for (const herd of this.herds.values()) {
      if (!herd.species.tame) continue;
      for (let i = 0; i < herd.count; i += 1) {
        if (herd.bondedTo[i]) continue;
        const person = nearestPerson(herd, i, this.ctx.people, TAME_RADIUS);
        if (!person) continue;
        herd.tameWho[i] = person.id;
        herd.tame[i] += dt;
        if (herd.tame[i] >= TAME_SECONDS) this.bond(herd, i, person);
      }
    }
  }

  /**
   * Tie an animal to a person for good.
   * @param {Herd} herd The animal's herd.
   * @param {number} i Animal index.
   * @param {import('../agents/agent.js').Agent} person The new keeper.
   * @returns {void}
   */
  bond(herd, i, person) {
    const kind = herd.species.label.toLowerCase();
    herd.bondedTo[i] = person.id;
    if (typeof person.remember === 'function') person.remember(`A ${kind} has taken to me.`);
    this.log(`A ${kind} has taken to ${person.name} and follows at heel.`, { species: herd.species.id, who: person.id });
  }

  /**
   * Hens lay; the eggs go straight to the stores.
   * @param {number} dt In-game seconds.
   * @returns {void}
   */
  yieldStep(dt) {
    const hens = this.herds.get('chicken');
    const every = SPECIES.chicken.yields.eggs.every || EGG_EVERY;
    for (let i = 0; i < hens.count; i += 1) {
      if (hens.age[i] < ADULT_AGE) continue;
      hens.yieldClock[i] += dt;
      if (hens.yieldClock[i] < every) continue;
      hens.yieldClock[i] -= every;
      this.society.settlement.deposit('eggs', 1);
      this.eggsLaid += 1;
    }
    this.eggClock += dt;
    if (this.eggClock >= every) {
      this.eggClock -= every;
      if (this.eggsLaid > 0) this.log(`The hens laid ${this.eggsLaid} egg${this.eggsLaid === 1 ? '' : 's'}.`, { eggs: this.eggsLaid });
      this.eggsLaid = 0;
    }
  }

  /**
   * Who an animal follows, if anyone.
   * @param {string} id Species id.
   * @param {number} i Animal index.
   * @returns {Object|null} The person, or null.
   */
  keeperOf(id, i) {
    const herd = this.herds.get(id);
    return herd && herd.bondedTo[i] ? personById(this.ctx.people, herd.bondedTo[i]) : null;
  }

  /** @returns {Object<string, number>} Live count per species. */
  counts() {
    const out = {};
    for (const [id, herd] of this.herds) out[id] = herd.count;
    return out;
  }

  /** @returns {string} A short roster line, e.g. `6 chickens · 5 sheep`. */
  summary() {
    const parts = [];
    for (const [id, herd] of this.herds) {
      if (!herd.count) continue;
      const sp = SPECIES[id];
      parts.push(`${herd.count} ${(herd.count === 1 ? sp.label : sp.plural).toLowerCase()}`);
    }
    return parts.join(' · ');
  }

  /** @returns {Object} Serialisable state. */
  serialize() {
    const herds = {};
    for (const [id, herd] of this.herds) herds[id] = herd.serialize();
    return { herds, eggClock: this.eggClock, eggsLaid: this.eggsLaid };
  }

  /**
   * Restore saved animals in place of the starting populations.
   * @param {Object} raw Previously serialised state.
   * @returns {void}
   */
  restore(raw) {
    if (!raw || typeof raw !== 'object' || !raw.herds) return;
    for (const [id, herd] of this.herds) if (raw.herds[id]) herd.restore(raw.herds[id]);
    if (Number.isFinite(raw.eggClock)) this.eggClock = raw.eggClock;
    if (Number.isFinite(raw.eggsLaid)) this.eggsLaid = raw.eggsLaid;
  }

  /** Release every herd's GPU resources. @returns {void} */
  dispose() {
    for (const herd of this.herds.values()) herd.dispose();
    this.herds.clear();
    this.ctx.predators.length = 0;
    this.ctx.prey.length = 0;
  }
}
