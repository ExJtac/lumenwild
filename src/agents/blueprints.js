/**
 * @file What the settlement builds, and in what order.
 *
 * Each blueprint is a pure generator from an origin cell to a list of cells to
 * place, so a structure is data the build queue walks block by block. Split out
 * of `settlement.js` so construction can grow — houses, barns, mills, walls,
 * bridges, roads — without the settlement's own logic growing with it.
 *
 * @module agents/blueprints
 */

import { MAT } from '../core/constants.js';
import { workbenchPlan } from './actionsCraft.js';
import { FARM_BLUEPRINTS } from './blueprintsFarm.js';
import { jailPlan } from './blueprintsLaw.js';
import { TOWN_BLUEPRINTS } from './blueprintsTown.js';

/**
 * The hearth: a ring of chalkrib around a lumen core.
 * @param {{x:number,y:number,z:number}} o Origin cell.
 * @returns {Array<Object>} Cells to place.
 */
export function hearthPlan(o) {
  const cells = [];
  for (let dx = -2; dx <= 2; dx += 1) {
    for (let dz = -2; dz <= 2; dz += 1) {
      const edge = Math.abs(dx) === 2 || Math.abs(dz) === 2;
      if (edge) cells.push({ x: o.x + dx, y: o.y, z: o.z + dz, id: MAT.CHALKRIB });
    }
  }
  cells.push({ x: o.x, y: o.y, z: o.z, id: MAT.LUMEN });
  cells.push({ x: o.x, y: o.y + 1, z: o.z, id: MAT.LUMEN });
  return cells;
}

/**
 * Build a hut blueprint generator: walls with a doorway and a flat roof.
 * @param {number} w Width.
 * @param {number} h Height.
 * @param {number} ox Offset X from the settlement centre.
 * @param {number} oz Offset Z from the settlement centre.
 * @returns {Function} Plan generator.
 */
export function hutPlan(w, h, ox, oz) {
  return (o) => {
    const cells = [];
    const x0 = o.x + ox;
    const z0 = o.z + oz;
    for (let dx = 0; dx < w; dx += 1) {
      for (let dz = 0; dz < w; dz += 1) {
        const edge = dx === 0 || dz === 0 || dx === w - 1 || dz === w - 1;
        for (let dy = 0; dy < h; dy += 1) {
          const doorway = dx === Math.floor(w / 2) && dz === 0 && dy < 2;
          if (edge && !doorway) {
            cells.push({ x: x0 + dx, y: o.y + dy, z: z0 + dz, id: dy === 0 ? MAT.CHALKRIB : MAT.EMBERWOOD });
          }
        }
        cells.push({ x: x0 + dx, y: o.y + h, z: z0 + dz, id: MAT.CANOPY });
      }
    }
    return cells;
  };
}

/**
 * A four-storey watchtower with a lumen beacon on top.
 * @param {{x:number,y:number,z:number}} o Origin cell.
 * @returns {Array<Object>} Cells to place.
 */
export function towerPlan(o) {
  const cells = [];
  const x0 = o.x - 8;
  const z0 = o.z + 7;
  for (let dy = 0; dy < 9; dy += 1) {
    for (const [dx, dz] of [[0, 0], [1, 0], [0, 1], [1, 1]]) {
      cells.push({ x: x0 + dx, y: o.y + dy, z: z0 + dz, id: MAT.DEEPSTONE });
    }
  }
  cells.push({ x: x0, y: o.y + 9, z: z0, id: MAT.LUMEN });
  return cells;
}

/**
 * A well: a ring of chalkrib around a cell of tidewater, sunk one deep.
 * @param {{x:number,y:number,z:number}} o Origin cell.
 * @returns {Array<Object>} Cells to place.
 */
export function wellPlan(o) {
  const cells = [];
  // Just south of the hearth ring, clear of the storehouse and the workbench.
  const x0 = o.x;
  const z0 = o.z + 5;
  for (let dx = -1; dx <= 1; dx += 1) {
    for (let dz = -1; dz <= 1; dz += 1) {
      const edge = dx !== 0 || dz !== 0;
      cells.push({ x: x0 + dx, y: o.y, z: z0 + dz, id: edge ? MAT.CHALKRIB : MAT.TIDEWATER });
    }
  }
  return cells;
}

/**
 * Structures the settlement wants, in the order it wants them.
 * @type {ReadonlyArray<{id: string, label: string, plan: Function, priority: number}>}
 */
export const BLUEPRINTS = Object.freeze([
  { id: 'hearth', label: 'hearth', plan: hearthPlan, priority: 0 },
  { id: 'store', label: 'storehouse', plan: hutPlan(4, 3, -6, 0), priority: 1 },
  { id: 'well', label: 'well', plan: wellPlan, priority: 1.5 },
  { id: 'workbench', label: 'workbench', plan: workbenchPlan, priority: 1.7 },
  { id: 'hall', label: 'council hall', plan: hutPlan(6, 4, 0, -8), priority: 2 },
  { id: 'lodgeA', label: 'lodge', plan: hutPlan(4, 3, 7, -2), priority: 3 },
  { id: 'lodgeB', label: 'lodge', plan: hutPlan(4, 3, 7, 4), priority: 4 },
  { id: 'jail', label: 'jail', plan: jailPlan, priority: 4.5 },
  { id: 'tower', label: 'watchtower', plan: towerPlan, priority: 5 },
  ...FARM_BLUEPRINTS,
  ...TOWN_BLUEPRINTS,
]);
