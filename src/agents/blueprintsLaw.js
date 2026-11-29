/**
 * @file The jail: the settlement's one structure built to keep someone in.
 *
 * A three-by-three chalkrib cell, three high, roofed, with no doorway: chalkrib
 * does not burn, so a dissident cannot torch their way out. Sits south-west of
 * the hearth. Kept apart from `blueprints.js` so the build order can adopt it
 * with a one-line append at priority 4.5, between the second lodge and the
 * watchtower.
 *
 * @module agents/blueprintsLaw
 */

import { MAT } from '../core/constants.js';

/** Offset of the jail's corner from the hearth. @readonly */
export const JAIL_OFFSET = Object.freeze({ x: -9, z: -6 });
/** Outer width of the cell in cells. @type {number} */
const JAIL_WIDTH = 3;
/** Wall height before the roof. @type {number} */
const JAIL_HEIGHT = 3;

/**
 * Cells of the jail: a chalkrib ring three high and a chalkrib roof, no doorway.
 * @param {{x:number,y:number,z:number}} o Origin cell (the hearth).
 * @returns {Array<{x:number,y:number,z:number,id:number}>} Cells to place.
 */
export function jailPlan(o) {
  const cells = [];
  const x0 = o.x + JAIL_OFFSET.x;
  const z0 = o.z + JAIL_OFFSET.z;
  for (let dx = 0; dx < JAIL_WIDTH; dx += 1) {
    for (let dz = 0; dz < JAIL_WIDTH; dz += 1) {
      const edge = dx === 0 || dz === 0 || dx === JAIL_WIDTH - 1 || dz === JAIL_WIDTH - 1;
      if (edge) {
        for (let dy = 0; dy < JAIL_HEIGHT; dy += 1) cells.push({ x: x0 + dx, y: o.y + dy, z: z0 + dz, id: MAT.CHALKRIB });
      }
      cells.push({ x: x0 + dx, y: o.y + JAIL_HEIGHT, z: z0 + dz, id: MAT.CHALKRIB });
    }
  }
  return cells;
}

/**
 * The one cell inside the jail where a prisoner stands.
 * @param {{x:number,y:number,z:number}} o Origin cell (the hearth).
 * @returns {{x:number,y:number,z:number}} The interior cell.
 */
export function jailCell(o) {
  return { x: o.x + JAIL_OFFSET.x + 1, y: o.y, z: o.z + JAIL_OFFSET.z + 1 };
}

/**
 * The cell just outside the jail's south wall, where a released prisoner is let out.
 * @param {{x:number,y:number,z:number}} o Origin cell (the hearth).
 * @returns {{x:number,y:number,z:number}} The doorstep cell.
 */
export function jailDoorstep(o) {
  return { x: o.x + JAIL_OFFSET.x + 1, y: o.y, z: o.z + JAIL_OFFSET.z - 1 };
}

/**
 * The blueprint entry, for `BLUEPRINTS` to append.
 * @type {Readonly<{id: string, label: string, plan: Function, priority: number}>}
 */
export const JAIL_BLUEPRINT = Object.freeze({ id: 'jail', label: 'jail', plan: jailPlan, priority: 4.5 });
