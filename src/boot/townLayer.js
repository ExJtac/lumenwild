/**
 * @file The world-facing systems: regrowth, the animals, the farm, roads and
 * upkeep, relationships and health, fire and the law.
 *
 * Everything here changes the valley or the people in it and none of it needs
 * the Leader. `societyLayer.js` calls `update` each frame and `serialize` on
 * save; the Leader-facing systems are in `systemsLayer.js`.
 *
 * @module boot/townLayer
 */

import { Regrowth } from '../world/regrowth.js';
import { MATERIALS, MAT } from '../core/constants.js';
import { makeRng } from '../core/rng.js';
import { Fauna } from '../fauna/fauna.js';
import { Farm } from '../agents/farm.js';
import { Roads, planRoadsWhenReady } from '../world/roads.js';
import { Upkeep } from '../agents/upkeep.js';
import { Relations } from '../agents/relations.js';
import { heal } from '../agents/health.js';
import { Fire } from '../world/fire.js';
import { Law } from '../council/law.js';
import { Treasure } from '../world/treasure.js';
import { GuestCrowd } from '../agents/guestCrowd.js';

/**
 * Stand the world systems up beside a running society.
 *
 * @param {Object} deps Live objects from `societyLayer`.
 * @param {import('three').Scene} deps.scene Scene for the animals.
 * @param {import('../world/world.js').World} deps.world The world.
 * @param {import('../agents/society.js').Society} deps.society The population.
 * @param {import('../council/council.js').Council} deps.council The council, for trials.
 * @param {Object} deps.envelope The envelope, for trial items.
 * @param {import('../render/workFx.js').WorkFx} [deps.fx] Work particles, reused for sparks over burning cells.
 * @returns {Object} Handle: fauna, farm, roads, upkeep, relations, fire, law, regrowth, update, faunaSummary, serialize, restore, dispose.
 */
export function installTown({ scene, world, society, council, envelope, fx }) {
  const log = (text, data) => society.log.record('event', null, text, data);

  const regrowth = new Regrowth(
    world,
    society.settlement,
    (cell, mat) => log(`${MATERIALS[mat].name} has grown back at ${cell.x}, ${cell.y}, ${cell.z}.`, { kind: 'regrowth', x: cell.x, y: cell.y, z: cell.z, material: mat }),
    () => society.elapsed,
  );

  // The valley's animals: herds by the hearth, deer and wolves in the wild.
  const fauna = new Fauna(scene, world, society, { log });
  // The farm: plots that ripen in the world and the pens that keep the stock close.
  const farm = new Farm(world, society.settlement, society);
  society.fauna = fauna;
  society.farm = farm;

  // Roads between the hubs, laid through the build queue; worn by haulers and relaid.
  const roads = new Roads(world, society.settlement, { log });
  // Structures age; one cell of one building is looked at every 1800 s and sometimes gives.
  const upkeep = new Upkeep(world, society.settlement, society, makeRng(world.seed ^ 0x5eed));

  // Who is what to whom: friendship, romance, rivalry, reputation.
  const relations = new Relations(society);
  society.relations = relations;

  // Fire and the law: a torch put to a lodge, the watch, trial, jail, exile, pardon.
  const fire = new Fire(world, society.settlement, { log });
  society.fire = fire;
  const law = new Law(society, council, fire, {
    onMajor: (item) => { const from = society.byId(item.from); if (from && envelope) envelope.propose(from, item); },
  });
  society.law = law;
  // Caches out in the valley, and rare finds for those who go looking.
  const treasure = new Treasure(world, society.settlement, society, { log });
  society.treasure = treasure;
  // The guests: fifty who come in for the evening, in groups, and leave by dawn.
  const guests = new GuestCrowd(world, society, { log });
  society.guests = guests;
  /** Real seconds until the next spark burst over the fire. */
  let sparkTimer = 0;

  return {
    fauna, farm, roads, upkeep, relations, fire, law, regrowth, treasure, guests,
    /** The Leader's prerogative: end a sentence or an exile. @param {string} id Who. @returns {boolean} Whether anyone was pardoned. */
    pardon: (id) => law.pardon(id),
    /**
     * Advance every world system.
     * @param {number} dt Real seconds. @param {number} scaled In-game seconds.
     * @returns {void}
     */
    update(dt, scaled) {
      regrowth.update(scaled);
      planRoadsWhenReady(society.settlement, roads);
      roads.update(society);
      upkeep.update(scaled);
      fauna.update(dt);
      farm.update(scaled);
      relations.update(scaled);
      for (const agent of society.agents) heal(agent, scaled, society);
      fire.update(scaled);
      law.update(scaled);
      treasure.update();
      guests.update(dt, society.phase);
      // Sparks over every burning cell, once a second, through the work-particle pool.
      if (fire.active && fx) {
        sparkTimer -= dt;
        if (sparkTimer <= 0) {
          sparkTimer = 1;
          for (const cell of fire.burning.values()) fx.burst(cell, MAT.LUMEN);
        }
      }
    },
    /** @returns {string} Animal counts for the roster summary. */
    faunaSummary: () => fauna.summary(),
    /** @returns {Object} Serialisable state of the town. */
    serialize: () => ({
      fauna: fauna.serialize(), farm: farm.serialize(), roads: roads.serialize(), upkeep: upkeep.serialize(),
      relations: relations.serialize(), fire: fire.serialize(), law: law.serialize(), treasure: treasure.serialize(),
      guests: guests.serialize(),
    }),
    /**
     * Restore saved town state. Runs after the society is restored, so the
     * people the law re-sentences exist.
     * @param {Object} raw Previously serialised state.
     * @returns {void}
     */
    restore(raw) {
      if (!raw) return;
      if (raw.fauna) fauna.restore(raw.fauna);
      if (raw.farm) farm.restore(raw.farm);
      if (raw.roads) roads.restore(raw.roads);
      if (raw.upkeep) upkeep.restore(raw.upkeep);
      if (raw.relations) relations.restore(raw.relations);
      if (raw.fire) fire.restore(raw.fire);
      if (raw.law) law.restore(raw.law);
      if (raw.treasure) treasure.restore(raw.treasure);
      if (raw.guests) guests.restore(raw.guests);
    },
    /** Release GPU resources. @returns {void} */
    dispose() {
      fauna.dispose();
    },
  };
}
