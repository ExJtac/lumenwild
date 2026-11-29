/**
 * @file The next generation of structures: houses, a longhouse, a mill, walls,
 * bridges and watch posts.
 *
 * Every generator is pure: origin cell in, list of cells out, so the build
 * queue walks a town the way it walks a hut. Offsets are anchored to the hearth
 * and chosen to clear what `blueprints.js` already places — storehouse (-6,0),
 * well (-5,3), hall (0,-8), lodges (7,-2) and (7,4), tower (-8,7), plot (8,8),
 * workbench (-3,6), jail (-9,-6).
 *
 * @module agents/blueprintsTown
 */

import { MAT, SEA_LEVEL } from '../core/constants.js';
import { STAGES, BAR } from './rave.js';

/**
 * Walk a straight line of cells between two points, one axis at a time.
 * @param {{x:number,z:number}} from Start.
 * @param {{x:number,z:number}} to End.
 * @returns {Array<{x:number,z:number}>} Cells from start to end inclusive.
 */
function lineCells(from, to) {
  const cells = [];
  const dx = Math.sign(to.x - from.x);
  const dz = Math.sign(to.z - from.z);
  let x = from.x;
  let z = from.z;
  cells.push({ x, z });
  while (x !== to.x) { x += dx; cells.push({ x, z }); }
  while (z !== to.z) { z += dz; cells.push({ x, z }); }
  return cells;
}

/**
 * A house: walls on a chalkrib footing, a doorway, and a roof of two canopy layers.
 * @param {number} w Width along X.
 * @param {number} d Depth along Z.
 * @param {number} h Wall height.
 * @param {number} ox Offset X from the hearth.
 * @param {number} oz Offset Z from the hearth.
 * @returns {Function} Plan generator.
 */
export function housePlan(w, d, h, ox, oz) {
  return (o) => {
    const cells = [];
    const x0 = o.x + ox;
    const z0 = o.z + oz;
    for (let dx = 0; dx < w; dx += 1) {
      for (let dz = 0; dz < d; dz += 1) {
        const edge = dx === 0 || dz === 0 || dx === w - 1 || dz === d - 1;
        for (let dy = 0; dy < h && edge; dy += 1) {
          const doorway = dx === Math.floor(w / 2) && dz === 0 && dy < 2;
          if (!doorway) cells.push({ x: x0 + dx, y: o.y + dy, z: z0 + dz, id: dy === 0 ? MAT.CHALKRIB : MAT.EMBERWOOD });
        }
        cells.push({ x: x0 + dx, y: o.y + h, z: z0 + dz, id: MAT.CANOPY });
        const inset = dx > 0 && dz > 0 && dx < w - 1 && dz < d - 1;
        if (inset) cells.push({ x: x0 + dx, y: o.y + h + 1, z: z0 + dz, id: MAT.CANOPY });
      }
    }
    return cells;
  };
}

/**
 * A mill: a 3x3 tower of chalkrib, six high, with a lumen light at the top.
 * @param {number} ox Offset X from the hearth.
 * @param {number} oz Offset Z from the hearth.
 * @returns {Function} Plan generator.
 */
export function millPlan(ox, oz) {
  return (o) => {
    const cells = [];
    const x0 = o.x + ox;
    const z0 = o.z + oz;
    for (let dy = 0; dy < 6; dy += 1) {
      for (let dx = 0; dx < 3; dx += 1) {
        for (let dz = 0; dz < 3; dz += 1) {
          const edge = dx !== 1 || dz !== 1;
          const doorway = dx === 1 && dz === 0 && dy < 2;
          if (edge && !doorway) cells.push({ x: x0 + dx, y: o.y + dy, z: z0 + dz, id: MAT.CHALKRIB });
        }
      }
    }
    for (let dx = 0; dx < 3; dx += 1) for (let dz = 0; dz < 3; dz += 1) {
      cells.push({ x: x0 + dx, y: o.y + 6, z: z0 + dz, id: MAT.EMBERWOOD });
    }
    cells.push({ x: x0 + 1, y: o.y + 7, z: z0 + 1, id: MAT.LUMEN });
    return cells;
  };
}

/**
 * A wall segment: one chalkrib wide along a line, with a two-high post every four cells.
 * @param {{x:number,z:number}} from Start offset from the hearth.
 * @param {{x:number,z:number}} to End offset from the hearth.
 * @returns {Function} Plan generator.
 */
export function wallPlan(from, to) {
  return (o) => {
    const cells = [];
    lineCells(from, to).forEach((c, i) => {
      cells.push({ x: o.x + c.x, y: o.y, z: o.z + c.z, id: MAT.CHALKRIB });
      if (i % 4 === 0) cells.push({ x: o.x + c.x, y: o.y + 1, z: o.z + c.z, id: MAT.CHALKRIB });
    });
    return cells;
  };
}

/**
 * A bridge across tidewater: a two-wide emberwood plank just above sea level.
 * Takes absolute cells, since water is where it is, not where the hearth is.
 * @param {{x:number,z:number}} from One bank.
 * @param {{x:number,z:number}} to The other bank.
 * @returns {Array<{x:number,y:number,z:number,id:number}>} Plank cells.
 */
export function bridgePlan(from, to) {
  const cells = [];
  const seen = new Set();
  const across = Math.abs(to.x - from.x) >= Math.abs(to.z - from.z) ? { x: 0, z: 1 } : { x: 1, z: 0 };
  for (const c of lineCells(from, to)) {
    for (const side of [0, 1]) {
      const x = c.x + across.x * side;
      const z = c.z + across.z * side;
      const key = `${x},${z}`;
      if (seen.has(key)) continue;
      seen.add(key);
      cells.push({ x, y: SEA_LEVEL + 1, z, id: MAT.EMBERWOOD });
    }
  }
  return cells;
}

/**
 * A watch post: an emberwood pole with a lumen lamp on top.
 * @param {number} ox Offset X from the hearth.
 * @param {number} oz Offset Z from the hearth.
 * @returns {Function} Plan generator.
 */
export function watchPostPlan(ox, oz) {
  return (o) => {
    const cells = [];
    for (let dy = 0; dy < 4; dy += 1) cells.push({ x: o.x + ox, y: o.y + dy, z: o.z + oz, id: MAT.EMBERWOOD });
    cells.push({ x: o.x + ox, y: o.y + 4, z: o.z + oz, id: MAT.LUMEN });
    return cells;
  };
}

/**
 * Wrap a bridge as a blueprint so it can join the build queue.
 * @param {string} id Blueprint id.
 * @param {{x:number,z:number}} from One bank (absolute).
 * @param {{x:number,z:number}} to The other bank (absolute).
 * @param {number} [priority] Queue priority.
 * @returns {{id: string, label: string, plan: Function, priority: number}} Blueprint.
 */
export function bridgeBlueprint(id, from, to, priority = 9) {
  const cells = bridgePlan(from, to);
  return { id, label: 'bridge', plan: () => cells.map((c) => ({ ...c })), priority };
}

/**
 * A stage for the rave: a solid platform `size` square and `height` tall,
 * along its back edge (the far side from the floor) a wall one cell higher
 * — the wall the renderer lights up — and a staircase of ledges down its
 * east side, two wide, centred. Deepstone footing, chalkrib body, emberwood
 * wall. The stairs take the outer side (away from the hearth along X)
 * rather than the front, so each stage clears the farm between it and its
 * floor.
 * @param {{dx: number, dz: number, size: number, height: number, floor: {dx: number, dz: number}}} stage One of `STAGES`.
 * @returns {Function} Plan generator.
 */
export function stagePlan(stage) {
  return (o) => {
    const cells = [];
    const half = Math.floor(stage.size / 2);
    const x0 = o.x + stage.dx - half, z0 = o.z + stage.dz - half;
    // The back is the edge facing away from the floor along Z.
    const backDz = stage.floor.dz < stage.dz ? stage.size - 1 : 0;
    for (let dx = 0; dx < stage.size; dx += 1) {
      for (let dz = 0; dz < stage.size; dz += 1) {
        for (let dy = 0; dy < stage.height; dy += 1) cells.push({ x: x0 + dx, y: o.y + dy, z: z0 + dz, id: dy === 0 ? MAT.DEEPSTONE : MAT.CHALKRIB });
        if (dz === backDz) cells.push({ x: x0 + dx, y: o.y + stage.height, z: z0 + dz, id: MAT.EMBERWOOD });
      }
    }
    // The staircase: each ledge one cell lower and one cell further out, two wide, centred on the outer side.
    const side = stage.dx >= 0 ? 1 : -1;
    const edge = side > 0 ? x0 + stage.size - 1 : x0;
    for (let s = 1; s < stage.height; s += 1) {
      for (const dz of [half - 1, half]) for (let dy = 0; dy < stage.height - s; dy += 1) cells.push({ x: edge + side * s, y: o.y + dy, z: z0 + dz, id: MAT.CHALKRIB });
    }
    return cells;
  };
}

/**
 * The bar: a counter of emberwood, one high, `length` long along X.
 * @param {{dx: number, dz: number, length: number}} bar `BAR`.
 * @returns {Function} Plan generator.
 */
export function barPlan(bar) {
  return (o) => Array.from({ length: bar.length }, (_, i) => ({ x: o.x + bar.dx + i, y: o.y, z: o.z + bar.dz, id: MAT.EMBERWOOD }));
}

/**
 * The town the settlement builds after its first structures, in order.
 * @type {ReadonlyArray<{id: string, label: string, plan: Function, priority: number}>}
 */
export const TOWN_BLUEPRINTS = Object.freeze([
  { id: STAGES[0].id, label: STAGES[0].label, plan: stagePlan(STAGES[0]), priority: 4.05 },
  { id: STAGES[1].id, label: STAGES[1].label, plan: stagePlan(STAGES[1]), priority: 4.1 },
  { id: BAR.id, label: BAR.label, plan: barPlan(BAR), priority: 4.15 },
  { id: 'houseA', label: 'house', plan: housePlan(4, 4, 3, 2, 4), priority: 4.2 },
  { id: 'houseB', label: 'house', plan: housePlan(4, 4, 3, -12, 2), priority: 4.6 },
  { id: 'mill', label: 'mill', plan: millPlan(12, -8), priority: 5.5 },
  { id: 'longhouse', label: 'longhouse', plan: housePlan(8, 4, 3, -4, -16), priority: 6 },
  { id: 'houseC', label: 'house', plan: housePlan(4, 4, 3, -12, 8), priority: 6.5 },
  { id: 'wallNorth', label: 'north wall', plan: wallPlan({ x: -14, z: -20 }, { x: 16, z: -20 }), priority: 7 },
  { id: 'wallSouth', label: 'south wall', plan: wallPlan({ x: -14, z: 18 }, { x: 16, z: 18 }), priority: 7.5 },
  { id: 'watchNE', label: 'watch post', plan: watchPostPlan(18, -22), priority: 8 },
  { id: 'watchSW', label: 'watch post', plan: watchPostPlan(-16, 20), priority: 8.5 },
  { id: 'wallEast', label: 'east wall', plan: wallPlan({ x: 16, z: -19 }, { x: 16, z: 17 }), priority: 9 },
]);
