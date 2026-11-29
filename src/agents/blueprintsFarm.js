/**
 * @file What the farmyard builds: a tilled plot, a livestock pen, a hen coop
 * and a barn. Pure generators from the hearth cell to lists of cells, like
 * `blueprints.js`, and merged into `BLUEPRINTS` from there.
 *
 * Offsets are chosen around the structures that already stand: the storehouse
 * at -6,0, the well at -5,3, the hall at 0,-8, the lodges at 7,-2 and 7,4 and
 * the tower at -8,7. The farmyard gathers on the south side of the hearth.
 *
 * @module agents/blueprintsFarm
 */

import { MAT } from '../core/constants.js';

/** Where the first tilled plot lies, from the hearth. */
export const PLOT_OFFSET = Object.freeze({ x: 8, z: 8 });
/** Where the pen lies, from the hearth. */
export const PEN_OFFSET = Object.freeze({ x: 0, z: 9 });
/** Where the coop lies, from the hearth. */
export const COOP_OFFSET = Object.freeze({ x: -4, z: 9 });
/** Where the barn lies, from the hearth. */
export const BARN_OFFSET = Object.freeze({ x: -12, z: -2 });
/** Cells along one side of a plot. @type {number} */
export const PLOT_SIZE = 4;
/** Cells along one side of the pen ring. @type {number} */
export const PEN_SIZE = 6;

/**
 * A tilled plot: the 4x4 surface turned to loam, with an emberwood post at
 * three corners so the field reads as a field (the fourth corner is the
 * lodge's). The posts always need placing, which keeps the build queue from
 * stalling on ground that is loam already.
 * @param {{x:number,y:number,z:number}} o Hearth cell.
 * @returns {Array<{x:number,y:number,z:number,id:number}>} Cells to place.
 */
export function plotPlan(o) {
  const cells = [];
  const x0 = o.x + PLOT_OFFSET.x;
  const z0 = o.z + PLOT_OFFSET.z;
  for (let dx = 0; dx < PLOT_SIZE; dx += 1) {
    for (let dz = 0; dz < PLOT_SIZE; dz += 1) {
      cells.push({ x: x0 + dx, y: o.y - 1, z: z0 + dz, id: MAT.LOAM });
    }
  }
  for (const [dx, dz] of [[PLOT_SIZE, -1], [-1, PLOT_SIZE], [PLOT_SIZE, PLOT_SIZE]]) {
    cells.push({ x: x0 + dx, y: o.y, z: z0 + dz, id: MAT.EMBERWOOD });
  }
  return cells;
}

/**
 * A pen: a 6x6 ring of emberwood posts one cell high, with a gap in the
 * middle of the near side for the animals and their keeper.
 * @param {{x:number,y:number,z:number}} o Hearth cell.
 * @returns {Array<{x:number,y:number,z:number,id:number}>} Cells to place.
 */
export function penPlan(o) {
  const cells = [];
  const x0 = o.x + PEN_OFFSET.x;
  const z0 = o.z + PEN_OFFSET.z;
  for (let dx = 0; dx < PEN_SIZE; dx += 1) {
    for (let dz = 0; dz < PEN_SIZE; dz += 1) {
      const edge = dx === 0 || dz === 0 || dx === PEN_SIZE - 1 || dz === PEN_SIZE - 1;
      const gap = dz === 0 && dx === Math.floor(PEN_SIZE / 2);
      if (edge && !gap) cells.push({ x: x0 + dx, y: o.y, z: z0 + dz, id: MAT.EMBERWOOD });
    }
  }
  return cells;
}

/**
 * A rectangular hut: walls with a doorway in the near side and a flat roof.
 * @param {number} w Width along X.
 * @param {number} d Depth along Z.
 * @param {number} h Wall height.
 * @param {number} ox Offset X from the hearth.
 * @param {number} oz Offset Z from the hearth.
 * @param {number} wallLow Material of the ground course.
 * @param {number} wallHigh Material of the upper courses.
 * @returns {function({x:number,y:number,z:number}): Array<Object>} Plan generator.
 */
function boxPlan(w, d, h, ox, oz, wallLow, wallHigh) {
  return (o) => {
    const cells = [];
    const x0 = o.x + ox;
    const z0 = o.z + oz;
    for (let dx = 0; dx < w; dx += 1) {
      for (let dz = 0; dz < d; dz += 1) {
        const edge = dx === 0 || dz === 0 || dx === w - 1 || dz === d - 1;
        for (let dy = 0; dy < h; dy += 1) {
          const doorway = dx === Math.floor(w / 2) && dz === 0 && dy < 2;
          if (edge && !doorway) cells.push({ x: x0 + dx, y: o.y + dy, z: z0 + dz, id: dy === 0 ? wallLow : wallHigh });
        }
        cells.push({ x: x0 + dx, y: o.y + h, z: z0 + dz, id: MAT.CANOPY });
      }
    }
    return cells;
  };
}

/**
 * A hen coop: a 3x3 chalkrib hut two cells high under a canopy roof.
 * @param {{x:number,y:number,z:number}} o Hearth cell.
 * @returns {Array<{x:number,y:number,z:number,id:number}>} Cells to place.
 */
export const coopPlan = boxPlan(3, 3, 2, COOP_OFFSET.x, COOP_OFFSET.z, MAT.CHALKRIB, MAT.CHALKRIB);

/**
 * A barn: a 6x4 hut, chalkrib footing and emberwood walls, three cells high.
 * @param {{x:number,y:number,z:number}} o Hearth cell.
 * @returns {Array<{x:number,y:number,z:number,id:number}>} Cells to place.
 */
export const barnPlan = boxPlan(6, 4, 3, BARN_OFFSET.x, BARN_OFFSET.z, MAT.CHALKRIB, MAT.EMBERWOOD);

/**
 * The farmyard's entries for `BLUEPRINTS`, in build order.
 * @type {ReadonlyArray<{id: string, label: string, plan: Function, priority: number}>}
 */
export const FARM_BLUEPRINTS = Object.freeze([
  { id: 'plot', label: 'tilled plot', plan: plotPlan, priority: 1.6 },
  { id: 'pen', label: 'pen', plan: penPlan, priority: 2.5 },
  { id: 'coop', label: 'coop', plan: coopPlan, priority: 2.6 },
  { id: 'barn', label: 'barn', plan: barnPlan, priority: 3.5 },
]);
