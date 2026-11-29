/**
 * @file Voxel ray casting for Lumenwild targeting.
 * Walks world cells with the Amanatides and Woo grid traversal (DDA), which
 * visits every cell a ray touches in order without ever sampling a cell twice.
 * Allocation-free apart from the returned record, so it is safe to call once
 * per frame on mobile.
 * @module interaction/raycast
 */

import { CHUNK_Y, FACE, FACE_NORMALS, REACH, isSolid } from '../core/constants.js';

/** Hard cap on traversal steps so a degenerate ray can never spin forever. */
const MAX_STEPS = 4096;

/** Shared miss result shape, rebuilt per call so callers may keep a reference. */
const MISS = () => ({ hit: false });

/**
 * Cast a ray through the voxel grid and return the first solid cell it enters.
 *
 * Non-solid cells (VOID, TIDEWATER) are transparent to the cast. Zero
 * components in `direction` are handled by giving that axis an infinite
 * crossing time, so no division ever yields `NaN`. A zero-length or
 * non-finite direction is treated as a miss.
 *
 * When `origin` already sits inside a solid cell the cast reports that cell at
 * distance 0, with the face turned back toward the ray source.
 *
 * @param {{ getBlock: function(number, number, number): number }} world World to sample.
 * @param {{ x: number, y: number, z: number }} origin Ray start, in world cell units.
 * @param {{ x: number, y: number, z: number }} direction Ray direction; need not be unit length.
 * @param {number} [maxDistance=REACH] Maximum distance to travel, in cells.
 * @returns {{ hit: boolean, x?: number, y?: number, z?: number, face?: number,
 *   normal?: ReadonlyArray<number>, distance?: number }} Hit record, or `{ hit: false }`.
 */
export function castVoxel(world, origin, direction, maxDistance = REACH) {
  if (!world || !origin || !direction || !(maxDistance > 0)) return MISS();

  const ox = origin.x;
  const oy = origin.y;
  const oz = origin.z;
  if (!Number.isFinite(ox) || !Number.isFinite(oy) || !Number.isFinite(oz)) return MISS();

  let dx = direction.x;
  let dy = direction.y;
  let dz = direction.z;
  if (!Number.isFinite(dx) || !Number.isFinite(dy) || !Number.isFinite(dz)) return MISS();

  const length = Math.sqrt(dx * dx + dy * dy + dz * dz);
  if (length < 1e-9) return MISS();
  dx /= length;
  dy /= length;
  dz /= length;

  let x = Math.floor(ox);
  let y = Math.floor(oy);
  let z = Math.floor(oz);

  // Already buried: report the containing cell, facing back down the ray.
  if (isSolid(world.getBlock(x, y, z))) {
    const face = dominantBackFace(dx, dy, dz);
    return { hit: true, x, y, z, face, normal: FACE_NORMALS[face], distance: 0 };
  }

  const stepX = dx > 0 ? 1 : dx < 0 ? -1 : 0;
  const stepY = dy > 0 ? 1 : dy < 0 ? -1 : 0;
  const stepZ = dz > 0 ? 1 : dz < 0 ? -1 : 0;

  // Distance along the ray between successive boundary crossings per axis.
  const tDeltaX = stepX === 0 ? Infinity : Math.abs(1 / dx);
  const tDeltaY = stepY === 0 ? Infinity : Math.abs(1 / dy);
  const tDeltaZ = stepZ === 0 ? Infinity : Math.abs(1 / dz);

  // Distance along the ray to the first boundary crossing per axis.
  let tMaxX = boundaryT(ox, x, dx, stepX);
  let tMaxY = boundaryT(oy, y, dy, stepY);
  let tMaxZ = boundaryT(oz, z, dz, stepZ);

  let distance = 0;
  let face = -1;

  for (let step = 0; step < MAX_STEPS; step += 1) {
    if (tMaxX <= tMaxY && tMaxX <= tMaxZ) {
      distance = tMaxX;
      if (distance > maxDistance) break;
      x += stepX;
      tMaxX += tDeltaX;
      face = stepX > 0 ? FACE.NX : FACE.PX;
    } else if (tMaxY <= tMaxZ) {
      distance = tMaxY;
      if (distance > maxDistance) break;
      y += stepY;
      tMaxY += tDeltaY;
      face = stepY > 0 ? FACE.NY : FACE.PY;
      // Leaving the vertical slab and never coming back: nothing left to hit.
      if ((y < 0 && stepY < 0) || (y >= CHUNK_Y && stepY > 0)) break;
    } else {
      distance = tMaxZ;
      if (distance > maxDistance) break;
      z += stepZ;
      tMaxZ += tDeltaZ;
      face = stepZ > 0 ? FACE.NZ : FACE.PZ;
    }

    if (y < 0 || y >= CHUNK_Y) continue;
    if (isSolid(world.getBlock(x, y, z))) {
      return { hit: true, x, y, z, face, normal: FACE_NORMALS[face], distance };
    }
  }

  return MISS();
}

/**
 * Distance along a unit ray from `o` to the first cell boundary on one axis.
 * Returns `Infinity` when the ray does not move along that axis, which keeps
 * the traversal comparisons finite and free of `NaN`.
 * @param {number} o Ray origin component.
 * @param {number} cell Floored cell coordinate containing `o`.
 * @param {number} d Unit direction component.
 * @param {number} stepSign -1, 0 or 1 travel direction along the axis.
 * @returns {number} Distance to the next boundary, or `Infinity`.
 */
function boundaryT(o, cell, d, stepSign) {
  if (stepSign === 0) return Infinity;
  const bound = stepSign > 0 ? cell + 1 : cell;
  return (bound - o) / d;
}

/**
 * Face whose normal most opposes the ray, used when the origin starts solid.
 * @param {number} dx Unit direction X.
 * @param {number} dy Unit direction Y.
 * @param {number} dz Unit direction Z.
 * @returns {number} A {@link FACE} value.
 */
function dominantBackFace(dx, dy, dz) {
  const ax = Math.abs(dx);
  const ay = Math.abs(dy);
  const az = Math.abs(dz);
  if (ax >= ay && ax >= az) return dx > 0 ? FACE.NX : FACE.PX;
  if (ay >= az) return dy > 0 ? FACE.NY : FACE.PY;
  return dz > 0 ? FACE.NZ : FACE.PZ;
}
