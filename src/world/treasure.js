/**
 * @file Treasure: caches placed in the world at founding, and rare finds that
 * turn up when someone explores or delves.
 *
 * A cache is a small cairn — chalkrib around a lumen core — set a way out from
 * the hearth at seed-deterministic spots. Whoever walks within reach of one
 * opens it: lumen, hide, seed grain, a tool. Rare finds roll on a per-action
 * chance and land straight in the finder's arms. Every find is an event line
 * and a spark for the finder, so the valley rewards leaving the hearth.
 *
 * @module world/treasure
 */

import { MAT } from '../core/constants.js';
import { hash2 } from '../core/rng.js';
import { spark } from '../agents/affect.js';
import { floorAt } from '../agents/pathfind.js';

/** Caches set into the world at founding. @type {number} */
const CACHES = 3;
/** Cells within which a passer-by notices a cache. @type {number} */
const NOTICE = 3;
/** Chance per finished action that something rare turns up. */
const ROLL = Object.freeze({ explore: 0.014, delve: 0.012, quarry: 0.003, forage: 0.002 });

/** What can be found. Weighted; `gift` applies it. */
const FINDS = Object.freeze([
  { id: 'lumen-vein', weight: 4, text: 'a pocket of loose lumen', gift: (s) => s.deposit('lumen', 4) },
  { id: 'seed-jar', weight: 3, text: 'a sealed jar of old seed grain', gift: (s) => s.deposit('grain', 6) },
  { id: 'hide-bundle', weight: 3, text: 'a bundle of cured hides someone left behind', gift: (s) => s.deposit('hide', 3) },
  { id: 'old-knife', weight: 2, text: 'a knife, still sharp under the rust', gift: (s, a) => { if (a.gear) a.gear.tools.knife = 50; } },
  { id: 'old-axe', weight: 2, text: 'an axe head with a sound haft', gift: (s, a) => { if (a.gear) a.gear.tools.axe = 40; } },
  { id: 'map-fragment', weight: 2, text: 'a scratched map of the ridges beyond', gift: (s) => s.chart(6) },
  { id: 'lumen-heart', weight: 1, text: 'a lumen heart the size of a fist', gift: (s) => s.deposit('lumen', 12) },
]);

export class Treasure {
  /**
   * @param {import('./world.js').World} world The world.
   * @param {import('../agents/settlement.js').Settlement} settlement The settlement.
   * @param {import('../agents/society.js').Society} society The population.
   * @param {Object} hooks { log(text, data) }.
   */
  constructor(world, settlement, society, hooks = {}) {
    this.world = world;
    this.settlement = settlement;
    this.society = society;
    this.hooks = hooks;
    /** @type {Array<{x:number,y:number,z:number,opened:boolean}>} */
    this.caches = [];
    this.found = 0;
    this.scan = 0;
    this.place();
  }

  /**
   * Set the caches into the world, deterministic from the seed, 28–52 cells
   * out on standable ground.
   * @returns {void}
   */
  place() {
    const h = this.settlement.hearth;
    for (let i = 0; i < CACHES; i += 1) {
      const angle = hash2(this.world.seed, 7 + i, 91) * Math.PI * 2;
      const dist = 28 + hash2(this.world.seed, 13, 3 + i) * 24;
      const x = Math.round(h.x + Math.cos(angle) * dist);
      const z = Math.round(h.z + Math.sin(angle) * dist);
      this.world.ensureAround(x, z, 1);
      const y = floorAt(this.world, x, z, h.y);
      if (y < 0) continue;
      this.world.setBlock(x, y, z, MAT.CHALKRIB);
      this.world.setBlock(x, y + 1, z, MAT.LUMEN);
      this.caches.push({ x, y: y + 1, z, opened: false });
    }
  }

  /**
   * Pick a find by weight, deterministic from a salt.
   * @param {number} salt Anything varying.
   * @returns {Object} A FINDS entry.
   */
  pick(salt) {
    const total = FINDS.reduce((n, f) => n + f.weight, 0);
    let roll = hash2(this.world.seed, salt, 977) * total;
    for (const f of FINDS) { roll -= f.weight; if (roll <= 0) return f; }
    return FINDS[0];
  }

  /**
   * Give a find to an agent and tell the valley.
   * @param {Object} agent The finder. @param {Object} find A FINDS entry. @param {string} how 'cache' or the action id.
   * @returns {void}
   */
  award(agent, find, how) {
    find.gift(this.settlement, agent);
    this.found += 1;
    spark(agent, 0.4);
    agent.remember(`I found ${find.text}.`);
    const line = how === 'cache' ? `${agent.name} opened a cairn and found ${find.text}.` : `${agent.name}, while ${how === 'explore' ? 'exploring' : how === 'delve' ? 'delving' : how}, found ${find.text}.`;
    if (this.hooks.log) this.hooks.log(line, { phase: 'treasure', find: find.id, who: agent.id });
  }

  /**
   * A finished action may turn something up.
   * @param {Object} agent Who finished. @param {Object} plan What they finished.
   * @returns {void}
   */
  onFinish(agent, plan) {
    const chance = ROLL[plan.action];
    if (!chance) return;
    const salt = Math.floor(this.society.elapsed) * 31 + agent.id.length * 7;
    if (hash2(this.world.seed, salt, 5) < chance * (0.6 + agent.traits.curiosity * 0.8)) this.award(agent, this.pick(salt), plan.action);
  }

  /**
   * Anyone within reach of an unopened cache opens it. Round-robin over agents.
   * @returns {void}
   */
  update() {
    const agents = this.society.agents;
    if (!agents.length) return;
    const agent = agents[this.scan % agents.length];
    this.scan += 1;
    for (const cache of this.caches) {
      if (cache.opened) continue;
      const dx = agent.position.x - cache.x, dz = agent.position.z - cache.z;
      if (dx * dx + dz * dz > NOTICE * NOTICE) continue;
      cache.opened = true;
      this.world.setBlock(cache.x, cache.y, cache.z, MAT.VOID);
      this.award(agent, this.pick(cache.x * 3 + cache.z), 'cache');
    }
  }

  /** @returns {Object} Serialisable state. */
  serialize() { return { caches: this.caches, found: this.found }; }

  /**
   * Restore saved caches (their cells are restored by the edit diff).
   * @param {Object} raw Previously serialised state.
   * @returns {void}
   */
  restore(raw) {
    if (!raw) return;
    if (Array.isArray(raw.caches)) this.caches = raw.caches.filter((c) => c && typeof c.x === 'number');
    if (typeof raw.found === 'number') this.found = raw.found;
  }
}
