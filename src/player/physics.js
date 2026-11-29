/**
 * @file Swept-AABB voxel collision and liquid probing for the Lumenwild player.
 * Pure, allocation-light movement resolution against the voxel world: the move
 * is substepped so a terminal-velocity fall cannot tunnel through a floor, and
 * each substep resolves X, then Y, then Z independently.
 * @module player/physics
 */

import * as THREE from 'three';
import { PLAYER_AABB, isSolid, isLiquid } from '../core/constants.js';

/** Skin width kept between the player box and any solid face, in cells. @type {number} */
const EPS = 1e-3;

/** Largest displacement allowed in a single substep, in cells. @type {number} */
const MAX_STEP = 0.4;

/** Hard cap on substeps so a pathological `dt` cannot stall the frame. @type {number} */
const MAX_SUBSTEPS = 64;

/** Vertical slack, in cells, used by the standing-on-ground probe. @type {number} */
const GROUND_PROBE = EPS * 2;

/**
 * Scratch player box as `[minX, minY, minZ, maxX, maxY, maxZ]`.
 * Module scope so the sweep allocates nothing per frame.
 * @type {Float64Array}
 */
const box = new Float64Array(6);

/** Scratch cell coordinate triple reused by every world lookup. @type {Int32Array} */
const cell = new Int32Array(3);

/** Set by {@link moveAxis} when the last sweep hit a solid cell. @type {boolean} */
let axisBlocked = false;

/**
 * Read a world cell addressed by one fixed axis plus the two cross-section axes.
 * @param {{ getBlock: function(number, number, number): number }} world Voxel source.
 * @param {number} axis Fixed axis, 0 for X, 1 for Y, 2 for Z.
 * @param {number} c Cell index along the fixed axis.
 * @param {number} a First cross-section axis.
 * @param {number} i Cell index along `a`.
 * @param {number} b Second cross-section axis.
 * @param {number} j Cell index along `b`.
 * @returns {number} Material id at that cell.
 */
function readCell(world, axis, c, a, i, b, j) {
  cell[axis] = c;
  cell[a] = i;
  cell[b] = j;
  return world.getBlock(cell[0], cell[1], cell[2]);
}

/**
 * Test whether the cell layer at `c` along `axis` contains a solid cell inside
 * the current cross-section of the scratch box.
 * @param {{ getBlock: function(number, number, number): number }} world Voxel source.
 * @param {number} axis Layer axis, 0 for X, 1 for Y, 2 for Z.
 * @param {number} c Cell index of the layer.
 * @returns {boolean} True when the layer blocks movement.
 */
function layerBlocked(world, axis, c) {
  const a = (axis + 1) % 3;
  const b = (axis + 2) % 3;
  const a0 = Math.floor(box[a] + EPS);
  const a1 = Math.floor(box[a + 3] - EPS);
  const b0 = Math.floor(box[b] + EPS);
  const b1 = Math.floor(box[b + 3] - EPS);
  for (let i = a0; i <= a1; i += 1) {
    for (let j = b0; j <= b1; j += 1) {
      if (isSolid(readCell(world, axis, c, a, i, b, j))) return true;
    }
  }
  return false;
}

/**
 * Sweep the scratch box along one axis, clamping it flush to the first solid
 * cell plane it meets. Sets {@link axisBlocked} as a side effect.
 * @param {{ getBlock: function(number, number, number): number }} world Voxel source.
 * @param {number} axis Axis to move along, 0 for X, 1 for Y, 2 for Z.
 * @param {number} delta Desired displacement along `axis`, in cells.
 * @returns {number} Displacement actually applied.
 */
function moveAxis(world, axis, delta) {
  axisBlocked = false;
  if (delta === 0 || !Number.isFinite(delta)) return 0;
  const lo = axis;
  const hi = axis + 3;
  let applied = delta;
  if (delta > 0) {
    const leading = box[hi];
    const last = Math.floor(leading + delta);
    for (let c = Math.floor(leading); c <= last; c += 1) {
      if (c < leading) continue;
      if (!layerBlocked(world, axis, c)) continue;
      applied = c - EPS - leading;
      axisBlocked = true;
      break;
    }
  } else {
    const leading = box[lo];
    const last = Math.floor(leading + delta);
    for (let c = Math.floor(leading); c >= last; c -= 1) {
      const plane = c + 1;
      if (plane > leading) continue;
      if (!layerBlocked(world, axis, c)) continue;
      applied = plane + EPS - leading;
      axisBlocked = true;
      break;
    }
  }
  box[lo] += applied;
  box[hi] += applied;
  return applied;
}

/**
 * Probe the thin slab directly beneath the feet so a resting player still
 * reports `onGround` on frames where no vertical motion was resolved.
 * @param {{ getBlock: function(number, number, number): number }} world Voxel source.
 * @returns {boolean} True when solid ground sits within {@link GROUND_PROBE}.
 */
function probeGround(world) {
  return layerBlocked(world, 1, Math.floor(box[1] - GROUND_PROBE));
}

/**
 * Sample every cell overlapping the scratch box for liquid.
 * @param {{ getBlock: function(number, number, number): number }} world Voxel source.
 * @returns {boolean} True when any overlapped cell is a liquid volume.
 */
function probeLiquid(world) {
  const x0 = Math.floor(box[0] + EPS);
  const x1 = Math.floor(box[3] - EPS);
  const y0 = Math.floor(box[1] + EPS);
  const y1 = Math.floor(box[4] - EPS);
  const z0 = Math.floor(box[2] + EPS);
  const z1 = Math.floor(box[5] - EPS);
  for (let y = y0; y <= y1; y += 1) {
    for (let z = z0; z <= z1; z += 1) {
      for (let x = x0; x <= x1; x += 1) {
        if (isLiquid(world.getBlock(x, y, z))) return true;
      }
    }
  }
  return false;
}

/**
 * Load the scratch box from a feet-centred player position.
 * @param {THREE.Vector3} position Feet-centre position, in cells.
 * @returns {void}
 */
function loadBox(position) {
  const halfW = PLAYER_AABB.width * 0.5;
  const halfD = PLAYER_AABB.depth * 0.5;
  box[0] = position.x - halfW;
  box[1] = position.y;
  box[2] = position.z - halfD;
  box[3] = position.x + halfW;
  box[4] = position.y + PLAYER_AABB.height;
  box[5] = position.z + halfD;
}

/**
 * Move the player through the voxel world with a per-axis swept AABB.
 *
 * The displacement is split into substeps so no single step travels further
 * than {@link MAX_STEP} cells, which keeps a terminal-velocity fall from
 * tunnelling through thin floors. Each substep resolves X, then Y, then Z,
 * zeroing the velocity component of any axis that collides.
 *
 * Pure: neither `position` nor `velocity` is mutated, and both members of the
 * result are freshly allocated vectors.
 *
 * @param {{ getBlock: function(number, number, number): number }} world World to collide against.
 * @param {THREE.Vector3} position Current feet-centre position, in cells.
 * @param {THREE.Vector3} velocity Current velocity, in cells per second.
 * @param {number} dt Frame delta, in seconds.
 * @returns {{ position: THREE.Vector3, velocity: THREE.Vector3, onGround: boolean, inLiquid: boolean }}
 *   The resolved transform plus contact state.
 */
export function sweepMove(world, position, velocity, dt) {
  const outPosition = new THREE.Vector3(position.x, position.y, position.z);
  const outVelocity = new THREE.Vector3(velocity.x, velocity.y, velocity.z);
  if (!world || typeof world.getBlock !== 'function') {
    return { position: outPosition, velocity: outVelocity, onGround: false, inLiquid: false };
  }

  loadBox(outPosition);
  if (!(dt > 0) || !Number.isFinite(dt)) {
    return {
      position: outPosition,
      velocity: outVelocity,
      onGround: outVelocity.y <= 0 && probeGround(world),
      inLiquid: probeLiquid(world),
    };
  }

  const span = Math.max(
    Math.abs(outVelocity.x * dt),
    Math.abs(outVelocity.y * dt),
    Math.abs(outVelocity.z * dt),
  );
  let steps = Number.isFinite(span) ? Math.ceil(span / MAX_STEP) : 1;
  if (!(steps >= 1)) steps = 1;
  if (steps > MAX_SUBSTEPS) steps = MAX_SUBSTEPS;
  const stepDt = dt / steps;

  let onGround = false;
  for (let s = 0; s < steps; s += 1) {
    moveAxis(world, 0, outVelocity.x * stepDt);
    if (axisBlocked) outVelocity.x = 0;

    const dy = outVelocity.y * stepDt;
    moveAxis(world, 1, dy);
    if (axisBlocked) {
      if (dy < 0) onGround = true;
      outVelocity.y = 0;
    }

    moveAxis(world, 2, outVelocity.z * stepDt);
    if (axisBlocked) outVelocity.z = 0;

    if (outVelocity.x === 0 && outVelocity.y === 0 && outVelocity.z === 0) break;
  }

  if (!onGround && outVelocity.y <= 0) onGround = probeGround(world);

  outPosition.set(
    box[0] + PLAYER_AABB.width * 0.5,
    box[1],
    box[2] + PLAYER_AABB.depth * 0.5,
  );
  return { position: outPosition, velocity: outVelocity, onGround, inLiquid: probeLiquid(world) };
}
