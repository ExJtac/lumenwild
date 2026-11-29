/**
 * @file The settlement: where the community keeps its things and what it is building.
 *
 * The settlement owns the shared state agents compete over — the stockpile, the
 * hearth, the build queue — and it is what turns individual actions into a
 * visible community. A completed `build` action pops one cell off the queue and
 * writes it into the world, so structures rise block by block as a consequence of
 * agents choosing to work, never on a timer.
 *
 * @module agents/settlement
 */

import { MAT, isSolid, isOpaque } from '../core/constants.js';
import { findWater } from './waterSpot.js';
import { floorAt, standable } from './pathfind.js';
import { hash2 } from '../core/rng.js';
import { BLUEPRINTS } from './blueprints.js';
import { serializeHarvested, restoreHarvested } from '../world/regrowth.js';

/** In-game seconds a build claim may sit unfinished before anyone else may take it. @type {number} */
const CLAIM_TTL = 120;

export class Settlement {
  /**
   * @param {import('../world/world.js').World} world World to build in.
   * @param {{x:number,y:number,z:number}} centre Settlement centre cell.
   */
  constructor(world, centre) {
    this.world = world;
    this.centre = { ...centre };
    this.hearth = { x: centre.x, y: centre.y, z: centre.z };

    /** Shared stockpile. @type {Object<string, number>} */
    this.stock = { forage: 0, timber: 0, stone: 0, lumen: 0 };
    /** Rising confidence from patrols, 0..1. @type {number} */
    this.morale = 0.5;
    /** Cells of frontier charted by scouts. @type {number} */
    this.charted = 0;
    /** Structures finished, by blueprint id. @type {Set<string>} */
    this.built = new Set();

    /** @type {Array<Object>} */
    this.queue = [];
    /** Claimed cells: key -> { by, at }. A claim releases when its holder claims again or after CLAIM_TTL. @type {Map<string, {by: string, at: number}>} */
    this.claimed = new Map();
    /** In-game clock, set by the society each tick. @type {number} */
    this.now = 0;
    this.currentBlueprint = null;
    /** Nearest drinkable cell, found once. @type {Object|null|undefined} */
    this.waterSource = undefined;
    this.enqueueNext();
  }

  /**
   * Queue the next unbuilt blueprint.
   * @returns {void}
   */
  enqueueNext() {
    const next = BLUEPRINTS.filter((b) => !this.built.has(b.id)).sort((a, b) => a.priority - b.priority)[0];
    if (!next) { this.currentBlueprint = null; return; }
    this.currentBlueprint = next;
    const origin = { ...this.hearth };
    const keep = this.queue.filter((c) => c.blueprint !== next.id);
    this.queue = keep.concat(next.plan(origin)
      .filter((cell) => cell.y > 0)
      // Do not re-place what terrain already provides.
      .filter((cell) => this.world.getBlock(cell.x, cell.y, cell.z) !== cell.id)
      .map((cell) => ({ ...cell, label: next.label, blueprint: next.id })));
  }

  /** Drop claims older than the TTL. @returns {void} */
  expireClaims() {
    for (const [key, c] of this.claimed) if (this.now - c.at > CLAIM_TTL) this.claimed.delete(key);
  }

  /** @returns {boolean} Whether there is anything left to build. */
  hasWork() {
    this.expireClaims();
    return this.queue.length > this.claimed.size;
  }

  /**
   * Claim the next unclaimed build cell for an agent.
   * @param {Object} agent The builder.
   * @returns {Object|null} A site with a `stand` position, or null.
   */
  claimWork(agent) {
    // A builder holds one claim; claiming again releases the last, so an
    // interrupted trip never pins a cell forever.
    for (const [key, c] of this.claimed) if (c.by === agent.id) this.claimed.delete(key);
    this.expireClaims();
    for (const cell of this.queue) {
      const key = `${cell.x},${cell.y},${cell.z}`;
      if (this.claimed.has(key)) continue;
      this.claimed.set(key, { by: agent.id, at: this.now });
      return { ...cell, key, stand: this.standNear(cell), label: cell.label };
    }
    return null;
  }

  /**
   * Place a claimed cell into the world and account for its cost.
   * @param {Object} site Site from {@link claimWork}.
   * @param {Object} agent The builder, credited for the work.
   * @returns {boolean} Whether the cell was placed.
   */
  completeWork(site, agent) {
    this.claimed.delete(site.key);
    const index = this.queue.findIndex((c) => c.x === site.x && c.y === site.y && c.z === site.z);
    if (index < 0) return false;

    const cost = site.id === MAT.EMBERWOOD || site.id === MAT.CANOPY ? 'timber' : site.id === MAT.LUMEN ? 'lumen' : 'stone';
    if (!this.take(cost, 1)) return false;

    this.queue.splice(index, 1);
    this.world.setBlock(site.x, site.y, site.z, site.id);
    if (agent) agent.credit('built', 1);

    // A structure is done when none of its own cells remain, even if roads or repairs still wait.
    const bp = this.currentBlueprint;
    if (bp && !this.queue.some((c) => c.blueprint === bp.id)) {
      this.built.add(this.currentBlueprint.id);
      if (this.currentBlueprint.id === 'well') this.forgetWater();
      this.enqueueNext();
    }
    return true;
  }

  /**
   * Add to the stockpile.
   * @param {string} key Resource key.
   * @param {number} amount How much.
   * @returns {void}
   */
  deposit(key, amount) {
    this.stock[key] = (this.stock[key] || 0) + amount;
  }

  /**
   * Draw from the stockpile.
   * @param {string} key Resource key.
   * @param {number} amount How much.
   * @returns {boolean} Whether the draw succeeded.
   */
  take(key, amount) {
    if ((this.stock[key] || 0) < amount) return false;
    this.stock[key] -= amount;
    return true;
  }

  /**
   * Nudge settlement morale.
   * @param {number} delta Signed change.
   * @returns {void}
   */
  reassure(delta) {
    this.morale = Math.max(0, Math.min(1, this.morale + delta));
  }

  /**
   * Record charted frontier.
   * @param {number} amount Cells charted.
   * @returns {void}
   */
  chart(amount) {
    this.charted += amount;
  }

  /**
   * A standable cell adjacent to a target.
   * @param {{x:number,y:number,z:number}} cell Target cell.
   * @returns {{x:number,y:number,z:number}} Somewhere to stand.
   */
  standNear(cell) {
    for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [-1, -1]]) {
      const y = floorAt(this.world, cell.x + dx, cell.z + dz, cell.y);
      if (y >= 0) return { x: cell.x + dx, y, z: cell.z + dz };
    }
    return { ...this.hearth };
  }

  /**
   * Scatter a deterministic spot around the settlement, unique per agent.
   * @param {Object} agent The agent asking.
   * @param {number} radius How far out.
   * @param {number} salt Distinguishes one spot kind from another.
   * @returns {{x:number,y:number,z:number}} A standable cell.
   */
  scatter(agent, radius, salt) {
    const seed = agent.id.charCodeAt(0) * 13 + agent.id.length;
    const angle = hash2(seed + salt, salt, seed) * Math.PI * 2;
    const dist = 3 + hash2(seed, salt, seed + 7) * radius;
    const x = Math.round(this.hearth.x + Math.cos(angle) * dist);
    const z = Math.round(this.hearth.z + Math.sin(angle) * dist);
    const y = floorAt(this.world, x, z, this.hearth.y);
    return y >= 0 ? { x, y, z } : { ...this.hearth };
  }

  /** @param {Object} a Agent. @returns {Object} Where they sleep. */
  restSpot(a) { return this.scatter(a, 5, 11); }
  /** @param {Object} a Agent. @returns {Object} Where they loaf. */
  loafSpot(a) { return this.scatter(a, 8, 23); }
  /** @param {Object} a Agent. @returns {Object} A perimeter post. */
  perimeterSpot(a) { return this.scatter(a, 18, 37); }
  /** @param {Object} a Agent. @returns {Object} Somewhere out past the edge. */
  frontierSpot(a) { return this.scatter(a, 46, 53); }

  /**
   * Find the nearest cell of a material worth working, searching outward.
   * @param {Object} agent The agent asking, used to vary search direction.
   * @param {number} material Material id wanted.
   * @returns {{x:number,y:number,z:number}} Somewhere to stand and work.
   */
  resourceSpot(agent, material) {
    const from = agent.position;
    const cx = Math.floor(from.x);
    const cz = Math.floor(from.z);
    const bias = hash2(agent.id.length * 7, cx, cz) * Math.PI * 2;

    for (let ring = 2; ring <= 34; ring += 3) {
      for (let step = 0; step < 10; step += 1) {
        const angle = bias + (step / 10) * Math.PI * 2;
        const x = cx + Math.round(Math.cos(angle) * ring);
        const z = cz + Math.round(Math.sin(angle) * ring);
        const surface = floorAt(this.world, x, z, from.y);
        if (surface < 0) continue;
        // Probe a short column for the wanted material.
        for (let y = surface + 1; y >= Math.max(1, surface - 14); y -= 1) {
          if (this.world.getBlock(x, y, z) !== material) continue;
          const stand = this.standNear({ x, y, z });
          if (standable(this.world, stand.x, stand.y, stand.z)) return { ...stand, cell: { x, y, z } };
        }
      }
    }
    return this.scatter(agent, 12, material);
  }

  /**
   * Somewhere to stand and drink: the nearest tidewater, searched outward from
   * the hearth once and cached, so a well built later is found on the next look.
   * @param {Object} agent The agent asking (unused; kept for the action shape).
   * @returns {{x:number,y:number,z:number}|null} A standable cell beside water, or null.
   */
  waterSpot(agent) {
    if (this.waterSource === undefined) this.waterSource = findWater(this);
    return this.waterSource;
  }

  /** Forget the cached water so the next look finds a newly built well. @returns {void} */
  forgetWater() {
    this.waterSource = undefined;
  }

  /**
   * True when a position is under cover, which slows warmth and safety decay.
   * @param {{x:number,y:number,z:number}} position World position.
   * @returns {boolean} Whether it is sheltered.
   */
  shelters(position) {
    const x = Math.floor(position.x);
    const z = Math.floor(position.z);
    const y = Math.round(position.y);
    for (let dy = 1; dy <= 6; dy += 1) {
      const cell = this.world.getBlock(x, y + dy, z);
      if (isSolid(cell) && isOpaque(cell)) return true;
    }
    // The hearth itself counts as shelter regardless of roof.
    return Math.hypot(x - this.hearth.x, z - this.hearth.z) < 4;
  }

  /** @returns {Object} Serialisable state. */
  serialize() {
    return {
      centre: this.centre, hearth: this.hearth, stock: { ...this.stock },
      morale: this.morale, charted: this.charted, built: [...this.built],
      harvested: serializeHarvested(this),
    };
  }

  /**
   * Restore saved settlement state.
   * @param {Object} raw Previously serialised state.
   * @returns {void}
   */
  restore(raw) {
    if (!raw || typeof raw !== 'object') return;
    if (raw.stock) Object.assign(this.stock, raw.stock);
    if (typeof raw.morale === 'number') this.morale = raw.morale;
    if (typeof raw.charted === 'number') this.charted = raw.charted;
    if (Array.isArray(raw.built)) this.built = new Set(raw.built);
    restoreHarvested(this, raw.harvested);
    this.claimed.clear();
    this.enqueueNext();
  }
}
