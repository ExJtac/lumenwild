/**
 * @file The shot vocabulary and the rig that flies them.
 *
 * A shot is a small plain record: what kind, whom or where, how far, how
 * steep, how fast it turns and for how long. The rig owns one *pose* —
 * focus point, yaw, pitch, distance, field of view — and every frame blends
 * the pose it had toward the pose the shot wants, with a GSAP-eased blend so
 * a cut is never a snap. Camera orientation comes from yaw and pitch alone,
 * so an orbit can shrink into a pair of eyes (distance 0) without a
 * degenerate look-at.
 *
 * @module broadcast/shots
 */

import * as THREE from 'three';
import gsap from 'gsap';
import { solidTop } from '../world/places.js';
import { isSolid, SEA_LEVEL } from '../core/constants.js';

/** Most points sampled between the lens and its focus for line of sight (about one a cell), and the most it may rise for one. */
const LOS_SAMPLES = 30, MAX_LIFT = 24;
/** Where the lens is put when every other guard has failed: this high over the focus, this far back. */
const RESCUE_HEIGHT = 14, RESCUE_BACK = 16;
const _look = new THREE.Vector3();

/** Shot kinds. @readonly @enum {string} */
export const SHOT = Object.freeze({
  ESTABLISH: 'establish', ORBIT: 'orbit', DOLLY: 'dolly', CROWD: 'crowd',
  FOLLOW: 'follow', CIRCLE: 'circle', POV: 'pov', TWO: 'two', BEDSIDE: 'bedside',
});

/** Kinds that read as wide, and kinds that read as close. */
export const WIDE = Object.freeze([SHOT.ESTABLISH, SHOT.ORBIT, SHOT.DOLLY, SHOT.CROWD]);
export const CLOSE = Object.freeze([SHOT.FOLLOW, SHOT.CIRCLE, SHOT.POV, SHOT.TWO, SHOT.BEDSIDE]);

/**
 * Defaults per kind: seconds on screen, distance in cells, pitch in radians
 * (negative looks down), radians of yaw per second, field of view in degrees.
 */
export const PRESET = Object.freeze({
  establish: { duration: 25, dist: 46, pitch: -0.62, yawRate: Math.PI * 2 / 50, fov: 70 },
  orbit: { duration: 25, dist: 20, pitch: -0.42, yawRate: Math.PI * 2 / 50, fov: 62 },
  dolly: { duration: 25, dist: 30, pitch: -0.5, yawRate: Math.PI * 2 / 240, fov: 66 },
  crowd: { duration: 25, dist: 15, pitch: -0.36, yawRate: Math.PI * 2 / 80, fov: 60 },
  follow: { duration: 25, dist: 5.4, pitch: -0.2, yawRate: 0, fov: 58 },
  circle: { duration: 25, dist: 8.5, pitch: -0.26, yawRate: Math.PI * 2 / 50, fov: 54 },
  pov: { duration: 8, dist: 0, pitch: -0.06, yawRate: 0, fov: 76 },
  two: { duration: 25, dist: 10, pitch: -0.3, yawRate: Math.PI * 2 / 70, fov: 56 },
  // At the bedside: close, low and inside the room, drifting very slowly.
  bedside: { duration: 22, dist: 2.8, pitch: -0.42, yawRate: Math.PI * 2 / 150, fov: 62, interior: true },
});

/** Eye height and where a third-person focus sits, in cells. */
const EYE = 1.58, CHEST = 1.3;
/** Seconds a normal transition and a hard cut take. */
export const BLEND = 1.7, CUT = 0.6;
/** Least height the lens keeps above the ground under it. @type {number} */
const CLEARANCE = 1.4;

/**
 * Make a shot from a preset plus overrides.
 * @param {string} kind One of {@link SHOT}.
 * @param {Object} [over] Fields to override: subject, other, focus, to, why, label, duration…
 * @returns {Object} The shot record.
 */
export function makeShot(kind, over = {}) {
  const p = PRESET[kind];
  return { kind, subject: null, other: null, focus: null, to: null, why: '', label: kind, ids: [], ...p, ...over };
}

/** Shortest signed angle from a to b. @returns {number} Radians in (-π, π]. */
const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));

export class Rig {
  /**
   * @param {import('three').PerspectiveCamera} camera The shared camera.
   * @param {import('../agents/society.js').Society} society The people.
   * @param {import('../world/world.js').World} world For ground clearance.
   */
  constructor(camera, society, world) {
    this.camera = camera;
    this.society = society;
    this.world = world;
    /** The pose on screen. */
    this.pose = { fx: 0, fy: 0, fz: 0, yaw: 0.6, pitch: -0.45, dist: 34, fov: 70 };
    /** Where the pose was when the current shot began, for the blend. */
    this.from = { ...this.pose };
    /** What the current shot wants this frame. */
    this.want = { ...this.pose };
    this.blend = 1;
    this.shot = null;
    this.elapsed = 0;
    this.yaw = 0.6;
    this.facing = 0;
    this.hiddenId = null;
    /** How often the lens has had to be rescued from inside the world. @type {number} */
    this.rescues = 0;
  }

  /** @returns {boolean} Whether the current shot has run its length. */
  get done() { return !this.shot || this.elapsed >= this.shot.duration; }

  /**
   * Begin a shot, blending in from wherever the lens is.
   * @param {Object} shot From {@link makeShot}.
   * @param {boolean} [cut] Fast transition for breaking moments.
   * @returns {void}
   */
  start(shot, cut = false) {
    this.release();
    this.shot = shot;
    this.elapsed = 0;
    Object.assign(this.from, this.pose);
    this.yaw = this.pose.yaw;
    const subject = shot.subject ? this.society.byId(shot.subject) : null;
    if (subject) this.facing = subject.facing;
    if (shot.kind === SHOT.POV && subject) {
      const body = this.society.bodies.get(subject.id);
      if (body) { body.setVisible(false); this.hiddenId = subject.id; }
    }
    this.blend = 0;
    gsap.killTweensOf(this);
    gsap.to(this, { blend: 1, duration: cut ? CUT : BLEND, ease: 'power2.inOut' });
  }

  /** Show a body hidden for a first-person shot. @returns {void} */
  release() {
    if (!this.hiddenId) return;
    const body = this.society.bodies.get(this.hiddenId);
    if (body) body.setVisible(true);
    this.hiddenId = null;
  }

  /**
   * Compute what the shot wants this frame into `this.want`.
   * @param {number} dt Frame seconds.
   * @returns {void}
   */
  desire(dt) {
    const s = this.shot, w = this.want;
    const subject = s.subject ? this.society.byId(s.subject) : null;
    const other = s.other ? this.society.byId(s.other) : null;
    w.dist = s.dist; w.pitch = s.pitch; w.fov = s.fov;
    if (subject) {
      // Follow the body's heading softly so a turn reads as a pan, not a whip.
      this.facing += wrap(subject.facing - this.facing) * Math.min(1, dt * 2.2);
    }
    if (s.kind === SHOT.POV && subject) {
      w.fx = subject.position.x + Math.sin(this.facing) * 0.3;
      w.fy = subject.position.y + EYE;
      w.fz = subject.position.z + Math.cos(this.facing) * 0.3;
      w.yaw = this.facing + Math.PI;
      return;
    }
    if (s.kind === SHOT.FOLLOW && subject) {
      const sway = Math.sin(this.elapsed * 0.35) * 0.4;
      w.fx = subject.position.x; w.fy = subject.position.y + CHEST; w.fz = subject.position.z;
      w.yaw = this.facing + Math.PI + sway;
      return;
    }
    this.yaw += s.yawRate * dt;
    w.yaw = this.yaw;
    if (s.kind === SHOT.TWO && subject && other) {
      w.fx = (subject.position.x + other.position.x) / 2;
      w.fy = (subject.position.y + other.position.y) / 2 + CHEST;
      w.fz = (subject.position.z + other.position.z) / 2;
      const apart = subject.position.distanceTo(other.position);
      w.dist = Math.max(7, Math.min(18, apart * 1.4 + 5));
      return;
    }
    if (s.kind === SHOT.BEDSIDE && subject) {
      // They are lying down: look at where they actually are, not overhead.
      w.fx = subject.position.x; w.fy = subject.position.y + 0.55; w.fz = subject.position.z;
      return;
    }
    if (s.kind === SHOT.CIRCLE && subject) {
      w.fx = subject.position.x; w.fy = subject.position.y + CHEST; w.fz = subject.position.z;
      return;
    }
    const f = s.focus || { x: 0, y: 0, z: 0 };
    if (s.kind === SHOT.DOLLY && s.to) {
      const t = Math.min(1, this.elapsed / Math.max(1, s.duration));
      const e = t * t * (3 - 2 * t);
      w.fx = f.x + (s.to.x - f.x) * e; w.fy = f.y + (s.to.y - f.y) * e; w.fz = f.z + (s.to.z - f.z) * e;
      return;
    }
    w.fx = f.x; w.fy = f.y; w.fz = f.z;
  }

  /**
   * Advance the shot and place the camera.
   * @param {number} dt Frame seconds.
   * @returns {void}
   */
  update(dt) {
    if (!this.shot) return;
    this.elapsed += dt;
    this.desire(dt);
    const p = this.pose, a = this.from, w = this.want, k = this.blend;
    p.fx = a.fx + (w.fx - a.fx) * k; p.fy = a.fy + (w.fy - a.fy) * k; p.fz = a.fz + (w.fz - a.fz) * k;
    p.yaw = a.yaw + wrap(w.yaw - a.yaw) * k;
    p.pitch = a.pitch + (w.pitch - a.pitch) * k;
    p.dist = a.dist + (w.dist - a.dist) * k;
    p.fov = a.fov + (w.fov - a.fov) * k;
    this.apply();
  }

  /**
   * The ground under a column: the topmost cell if the chunk is there, else
   * the terrain function's height, so an unloaded chunk never reads as void.
   * @param {number} x World X. @param {number} z World Z. @param {number} from Y to scan down from.
   * @returns {number} Ground height.
   */
  groundAt(x, z, from) {
    if (!this.world) return -1;
    return solidTop(this.world, x, z, Math.floor(from), this.floorY);
  }

  /** @returns {number} The settlement's own ground, the height everything falls back to. */
  get floorY() { return this.society && this.society.settlement ? this.society.settlement.hearth.y - 1 : SEA_LEVEL; }

  /**
   * Pull the focus back to somewhere there is something to see. A subject
   * glitched under the map, or a spot in the sea, would otherwise drag the
   * lens down with it; the focus is lifted to that column's own ground
   * instead, so the shot looks at the surface rather than at the dark.
   * @returns {void}
   */
  aim() {
    const p = this.pose;
    if (!this.world) return;
    // Inside a room the floor is the ground and the roof is not a hill: the
    // focus is already where it belongs, so leave it alone.
    if (this.shot && this.shot.interior) { if (p.fy < SEA_LEVEL + 1) p.fy = SEA_LEVEL + 1; return; }
    const ground = this.groundAt(p.fx, p.fz, Math.max(p.fy, this.floorY) + 40);
    if (p.fy < ground + 0.5) p.fy = ground + 1.2;
    if (p.fy < SEA_LEVEL + 1) p.fy = SEA_LEVEL + 1;
  }

  /**
   * Keep the lens where it can see: above the ground under it, out of any
   * solid cell, and above any ridge or roof between it and its focus.
   * @returns {void}
   */
  clear() {
    const p = this.pose, cam = this.camera, w = this.world;
    if (!w) return;
    // Eyes see from inside a head, but never from inside the ground.
    if (p.dist <= 0.5) {
      const under = this.groundAt(cam.position.x, cam.position.z, p.fy + 40);
      if (cam.position.y < under + 1) cam.position.y = under + 1;
      if (cam.position.y < SEA_LEVEL + 1) cam.position.y = SEA_LEVEL + 1;
      return;
    }
    if (this.shot && this.shot.interior) {
      // Four walls and a roof: rising would put the lens on the tiles, so
      // close in on the subject until there is clear air, and stop there.
      _look.set(p.fx, p.fy, p.fz);
      for (let i = 0; i < 10 && isSolid(w.getBlock(Math.floor(cam.position.x), Math.floor(cam.position.y), Math.floor(cam.position.z))); i += 1) cam.position.lerp(_look, 0.22);
      if (cam.position.y < SEA_LEVEL + 1) cam.position.y = SEA_LEVEL + 1;
      return;
    }
    const ground = this.groundAt(cam.position.x, cam.position.z, p.fy + 40);
    if (cam.position.y < ground + CLEARANCE) cam.position.y = ground + CLEARANCE;
    if (cam.position.y < SEA_LEVEL + CLEARANCE) cam.position.y = SEA_LEVEL + CLEARANCE;
    for (let i = 0; i < 24 && isSolid(w.getBlock(Math.floor(cam.position.x), Math.floor(cam.position.y), Math.floor(cam.position.z))); i += 1) cam.position.y += 1;
    // Line of sight: sample the segment to the focus; rise over anything that cuts it.
    let lift = 0;
    const span = Math.hypot(p.fx - cam.position.x, p.fz - cam.position.z);
    const samples = Math.max(2, Math.min(LOS_SAMPLES, Math.ceil(span)));
    for (let i = 1; i <= samples; i += 1) {
      const t = i / (samples + 1);
      const sx = cam.position.x + (p.fx - cam.position.x) * t, sz = cam.position.z + (p.fz - cam.position.z) * t;
      const sy = cam.position.y + (p.fy + 1 - cam.position.y) * t;
      const top = this.groundAt(sx, sz, p.fy + 40);
      if (top >= 0 && top + 0.6 > sy) lift = Math.max(lift, (top + 0.6 - sy) / (1 - t));
    }
    if (lift > 0) cam.position.y += Math.min(lift, MAX_LIFT);
    // Last resort: if the lens is still buried after every guard, abandon
    // the pose and take the one vantage that always works — high, back and
    // looking down at the focus. A stream never sits in the dark.
    if (isSolid(w.getBlock(Math.floor(cam.position.x), Math.floor(cam.position.y), Math.floor(cam.position.z)))) {
      const safe = Math.max(this.groundAt(p.fx, p.fz, p.fy + 40), SEA_LEVEL) + RESCUE_HEIGHT;
      cam.position.set(p.fx + Math.sin(p.yaw) * RESCUE_BACK, safe, p.fz + Math.cos(p.yaw) * RESCUE_BACK);
      this.rescues += 1;
    }
  }

  /** Write the pose to the camera. @returns {void} */
  apply() {
    this.aim();
    const p = this.pose, cam = this.camera;
    const cp = Math.cos(p.pitch);
    cam.position.set(p.fx + Math.sin(p.yaw) * cp * p.dist, p.fy - Math.sin(p.pitch) * p.dist, p.fz + Math.cos(p.yaw) * cp * p.dist);
    this.clear();
    cam.rotation.order = 'YXZ';
    if (p.dist > 0.5) { _look.set(p.fx, p.fy, p.fz); cam.lookAt(_look); } else cam.rotation.set(p.pitch, p.yaw, 0);
    if (Math.abs(cam.fov - p.fov) > 0.05) { cam.fov = p.fov; cam.updateProjectionMatrix(); }
  }

  /**
   * The lens as director fields, for handing control to a person.
   * @returns {{focus: {x: number, y: number, z: number}, yaw: number, pitch: number, distance: number}} Pose.
   */
  snapshot() {
    const p = this.pose;
    return { focus: { x: p.fx, y: p.fy, z: p.fz }, yaw: p.yaw, pitch: p.pitch, distance: Math.max(8, p.dist) };
  }

  /**
   * Take the lens back from wherever a person left it.
   * @param {{focus: import('three').Vector3, yaw: number, pitch: number, distance: number}} d Director fields.
   * @returns {void}
   */
  adopt(d) {
    Object.assign(this.pose, { fx: d.focus.x, fy: d.focus.y, fz: d.focus.z, yaw: d.yaw, pitch: d.pitch, dist: d.distance });
  }

  /** Stop every tween and show any hidden body. @returns {void} */
  dispose() {
    gsap.killTweensOf(this);
    this.release();
    this.shot = null;
  }
}
