/**
 * @file Player entity for Lumenwild. Owns the Controls, integrates the shared
 * PHYSICS tuning (walk, sprint, swim, buoyancy, air control, gravity and
 * terminal velocity), resolves motion through the swept-AABB solver in
 * `physics.js`, and drives the camera at eye height.
 * @module player/player
 */

import * as THREE from 'three';
import { PHYSICS, PLAYER_AABB, SEA_LEVEL } from '../core/constants.js';
import { Controls } from './controls.js';
import { sweepMove } from './physics.js';

/** Largest integration step, in seconds. Longer frames are split. @type {number} */
const MAX_STEP = 1 / 45;
/** Most sub-steps one frame may spend, so a stalled tab cannot stall the loop. @type {number} */
const MAX_SUBSTEPS = 4;
/** Horizontal acceleration on solid ground, in cells per second squared. @type {number} */
const GROUND_ACCEL = 16.0;
/** Horizontal acceleration while submerged, in cells per second squared. @type {number} */
const SWIM_ACCEL = 9.0;
/** Grace window after leaving a ledge during which a jump still registers. @type {number} */
const COYOTE_TIME = 0.12;
/** Share of gravity that still pulls while submerged. @type {number} */
const LIQUID_GRAVITY = 0.28;
/** Exponent applied to `PHYSICS.liquidDrag` per second submerged. @type {number} */
const LIQUID_DRAG_RATE = 8.0;
/** Y below which the player counts as lost and is returned to spawn. @type {number} */
const VOID_FLOOR = -16;
/** Smallest step worth integrating, in seconds. @type {number} */
const EPSILON_STEP = 1e-5;
/** Fallback spawn used when the caller supplies none. @readonly */
const DEFAULT_SPAWN = Object.freeze({ x: 0.5, y: SEA_LEVEL + 12, z: 0.5 });
/** Neutral input used while the controls are disabled or not yet ready. @readonly */
const ZERO_INPUT = Object.freeze({
  forward: false,
  back: false,
  left: false,
  right: false,
  jump: false,
  sprint: false,
});

/**
 * The playable avatar: an axis-aligned box that walks, sprints, jumps, swims
 * and falls through the voxel world, with the camera pinned to its eye height.
 *
 * `position` is the centre of the bottom face of `PLAYER_AABB` — the feet — so
 * the camera sits at `position.y + PLAYER_AABB.eye`.
 */
export class Player {
  /**
   * @param {import('../world/world.js').World} world World queried for collision.
   * @param {THREE.PerspectiveCamera} camera Camera moved to the player's eye.
   * @param {HTMLElement} domElement Element the Controls bind their listeners to.
   * @param {{x: number, y: number, z: number}} [spawn] Initial feet position.
   */
  constructor(world, camera, domElement, spawn) {
    /** @type {import('../world/world.js').World} */
    this.world = world;
    /** @type {THREE.PerspectiveCamera} */
    this.camera = camera;
    /** Feet position in world cells. @type {THREE.Vector3} */
    this.position = new THREE.Vector3();
    /** Velocity in cells per second. @type {THREE.Vector3} */
    this.velocity = new THREE.Vector3();
    /** Whether the last sweep ended resting on a solid cell. @type {boolean} */
    this.onGround = false;
    /** Whether the body overlaps a liquid cell. @type {boolean} */
    this.inLiquid = false;
    /** Remembered respawn point. @type {THREE.Vector3} */
    this.spawn = new THREE.Vector3(DEFAULT_SPAWN.x, DEFAULT_SPAWN.y, DEFAULT_SPAWN.z);
    /** Look and movement input source. @type {Controls} */
    this.controls = new Controls(camera, domElement);
    /** Remaining coyote-time credit, in seconds. @type {number} @private */
    this._coyote = 0;

    if (camera && camera.rotation) camera.rotation.order = 'YXZ';
    this.respawn(spawn);
  }

  /**
   * Advances the player by `dt` seconds: reads the controls, applies PHYSICS,
   * sweeps the body against the world and writes the camera transform. Long
   * frames are split into fixed sub-steps so fast falls stay stable.
   * @param {number} dt Elapsed time in seconds.
   * @returns {void}
   */
  update(dt) {
    if (!this.controls || !this.world) return;
    if (!Number.isFinite(dt) || dt <= 0) return;

    let remaining = Math.min(dt, MAX_STEP * MAX_SUBSTEPS);
    while (remaining > EPSILON_STEP) {
      const step = remaining > MAX_STEP ? MAX_STEP : remaining;
      remaining -= step;
      this._integrate(step);
    }
    this._syncCamera();
  }

  /**
   * Teleports the player to a spawn point, clears momentum and remembers the
   * point so a later void-fall returns here.
   * @param {{x: number, y: number, z: number}} [spawn] Feet position to spawn at.
   * @returns {void}
   */
  respawn(spawn) {
    const target = spawn || this.spawn || DEFAULT_SPAWN;
    const x = Number.isFinite(target.x) ? target.x : DEFAULT_SPAWN.x;
    const y = Number.isFinite(target.y) ? target.y : DEFAULT_SPAWN.y;
    const z = Number.isFinite(target.z) ? target.z : DEFAULT_SPAWN.z;

    if (target !== this.spawn) this.spawn.set(x, y, z);
    this.position.set(x, y, z);
    this.velocity.set(0, 0, 0);
    this.onGround = false;
    this.inLiquid = false;
    this._coyote = 0;
    this._syncCamera();
  }

  /**
   * Releases the Controls and drops every reference the player holds. The
   * player owns no GPU resource of its own; the camera belongs to the caller.
   * @returns {void}
   */
  dispose() {
    if (this.controls) this.controls.dispose();
    this.controls = null;
    this.world = null;
    this.camera = null;
  }

  /**
   * Integrates exactly one fixed sub-step: intent, horizontal acceleration,
   * gravity or buoyancy, then the swept resolve. Allocation-free apart from
   * the vectors `sweepMove` returns, which are copied straight back into place.
   * @param {number} step Sub-step length in seconds.
   * @returns {void}
   * @private
   */
  _integrate(step) {
    const input = (this.controls.enabled && this.controls.input) || ZERO_INPUT;
    const v = this.velocity;

    // Movement intent in the camera's local frame: -Z forward, +X right.
    let localX = (input.right ? 1 : 0) - (input.left ? 1 : 0);
    let localZ = (input.back ? 1 : 0) - (input.forward ? 1 : 0);
    const length = Math.sqrt(localX * localX + localZ * localZ);
    const moving = length > 1e-6;
    if (moving) {
      localX /= length;
      localZ /= length;
    }

    // Rotate the intent into world space about the yaw axis.
    const yaw = this.controls.yaw || 0;
    const sinYaw = Math.sin(yaw);
    const cosYaw = Math.cos(yaw);
    const dirX = localX * cosYaw + localZ * sinYaw;
    const dirZ = localZ * cosYaw - localX * sinYaw;

    let speed;
    if (this.inLiquid) speed = PHYSICS.swimSpeed;
    else if (input.sprint && input.forward) speed = PHYSICS.sprintSpeed;
    else speed = PHYSICS.walkSpeed;

    // Ground turns on a dime, air control is a fraction of it, water is sludgy.
    let accel;
    if (this.inLiquid) accel = SWIM_ACCEL;
    else if (this.onGround) accel = GROUND_ACCEL;
    else accel = GROUND_ACCEL * PHYSICS.airControl;

    // Airborne with no input keeps its momentum rather than braking mid-leap.
    if (moving || this.onGround || this.inLiquid) {
      const blend = 1 - Math.exp(-accel * step);
      v.x += (dirX * speed - v.x) * blend;
      v.z += (dirZ * speed - v.z) * blend;
    }

    this._applyVertical(step, input);

    const result = sweepMove(this.world, this.position, this.velocity, step);
    this.position.copy(result.position);
    this.velocity.copy(result.velocity);
    this.onGround = result.onGround === true;
    this.inLiquid = result.inLiquid === true;

    if (this.position.y < VOID_FLOOR) this.respawn(this.spawn);
  }

  /**
   * Applies gravity, jumping, buoyancy and liquid drag to the vertical axis,
   * then clamps to terminal velocity. Holding jump while submerged swims up.
   * @param {number} step Sub-step length in seconds.
   * @param {{jump: boolean}} input Current control input.
   * @returns {void}
   * @private
   */
  _applyVertical(step, input) {
    const v = this.velocity;

    if (this.inLiquid) {
      this._coyote = 0;
      v.y -= PHYSICS.gravity * LIQUID_GRAVITY * step;
      if (input.jump) v.y += PHYSICS.swimBuoyancy * step;
      v.y *= Math.pow(PHYSICS.liquidDrag, step * LIQUID_DRAG_RATE);
    } else {
      this._coyote = this.onGround ? COYOTE_TIME : Math.max(0, this._coyote - step);
      if (input.jump && this._coyote > 0) {
        v.y = PHYSICS.jumpSpeed;
        this._coyote = 0;
        this.onGround = false;
      }
      v.y -= PHYSICS.gravity * step;
    }

    const terminal = PHYSICS.terminalVelocity;
    if (v.y < -terminal) v.y = -terminal;
    else if (v.y > terminal) v.y = terminal;
  }

  /**
   * Writes the camera transform: position at eye height above the feet,
   * rotation from the controls' yaw and pitch in YXZ euler order.
   * @returns {void}
   * @private
   */
  _syncCamera() {
    const camera = this.camera;
    if (!camera || !this.controls) return;
    camera.position.set(
      this.position.x,
      this.position.y + PLAYER_AABB.eye,
      this.position.z,
    );
    camera.rotation.set(this.controls.pitch || 0, this.controls.yaw || 0, 0, 'YXZ');
  }
}
