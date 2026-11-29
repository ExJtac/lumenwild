/**
 * @file Where the settlement drinks: the nearest tidewater to the hearth.
 *
 * Searched outward once and cached on the settlement, so a well built later is
 * found on the next look after `forgetWater`. Split from `settlement.js` to keep
 * it under its line budget.
 *
 * @module agents/waterSpot
 */

import { MAT, SEA_LEVEL } from '../core/constants.js';
import { standable } from './pathfind.js';

/**
 * Somewhere to stand and drink, or null when no water is within reach.
 * @param {import('./settlement.js').Settlement} s The settlement.
 * @returns {{x:number,y:number,z:number}|null} A standable cell beside water.
 */
export function findWater(s) {
  const h = s.hearth;
  for (let ring = 2; ring <= 72; ring += 3) {
    for (let step = 0; step < 12; step += 1) {
      const angle = (step / 12) * Math.PI * 2;
      const x = h.x + Math.round(Math.cos(angle) * ring);
      const z = h.z + Math.round(Math.sin(angle) * ring);
      for (const y of [h.y, h.y - 1, SEA_LEVEL]) {
        if (s.world.getBlock(x, y, z) !== MAT.TIDEWATER) continue;
        const stand = s.standNear({ x, y, z });
        if (standable(s.world, stand.x, stand.y, stand.z)) return stand;
      }
    }
  }
  return null;
}
