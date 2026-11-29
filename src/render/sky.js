/**
 * @file Day and night sky for Lumenwild. Owns the scene background, fog, the
 * hemisphere and directional lights, the gradient dome and the star shell.
 * Colours and intensities come from `skyPalette.js`, keyframed across dawn,
 * day, dusk and night and smoothly interpolated; discrete jumps are tweened
 * with GSAP so nothing snaps. Phase convention: 0 midnight, 0.5 noon.
 * @module render/sky
 */

import * as THREE from 'three';
import gsap from 'gsap';
import { DAY_LENGTH, VIEW_RADIUS, CHUNK_X } from '../core/constants.js';
import { wallPhase } from '../systems/clock.js';
import { makeSample, sampleInto, smoothstep, wrap01 } from './skyPalette.js';
import { buildDome, buildStars, updateDome } from './skyDome.js';

/* Lighting and fog distances, in cells, derived from the resident view radius. */
const SUN_DISTANCE = VIEW_RADIUS * CHUNK_X * 2;
const FOG_NEAR = VIEW_RADIUS * CHUNK_X * 0.35;
const FOG_FAR = VIEW_RADIUS * CHUNK_X * 1.75;
/* Default seconds for a discrete phase transition. */
const TRANSITION_SECONDS = 1.6;
/* Lowest elevation reported by `sunDirection`, so night never lights from below. */
const MIN_ELEVATION = 0.045;
/* Sideways lean of the sun's arc, so noon shadows still fall somewhere. */
const ARC_TILT = 0.28;
/* Lowest elevation of the shading light: below this the arc is held level, and
   that held stretch, west to east through the night, reads as the moon. */
const LAMP_FLOOR = 0.5;

/* Reusable sample record and scratch vectors: nothing here allocates per frame. */
const SAMPLE = makeSample();
const SCRATCH_SUN = new THREE.Vector3();
const SCRATCH_ANCHOR = new THREE.Vector3();

/**
 * Drives the day and night cycle for a scene: background, fog, hemisphere and
 * directional lights, the dome and the star field.
 */
export class Sky {
  /** @param {THREE.Scene} scene Scene to attach lights, fog, dome and stars to. */
  constructor(scene) {
    this.scene = scene;
    this._phase = 0.3;
    this._tween = null;
    this._proxy = { p: this._phase };
    this._follow = null;
    this._prevFog = scene.fog;
    this._prevBackground = scene.background;
    this._sunDirection = new THREE.Vector3(0, 1, 0);
    this._lightDirection = new THREE.Vector3(0, 1, 0);
    /** When true, `update` follows the wall clock instead of advancing by `dt`. @type {boolean} */
    this.realTime = false;

    this.background = new THREE.Color(0x000000);
    this.fog = new THREE.Fog(0x000000, FOG_NEAR, FOG_FAR);
    scene.background = this.background;
    scene.fog = this.fog;

    this.hemiLight = new THREE.HemisphereLight(0xffffff, 0x404040, 1);
    this.sunLight = new THREE.DirectionalLight(0xffffff, 1);
    this.sunLight.position.set(0, SUN_DISTANCE, 0);
    this.stars = buildStars();
    this.dome = buildDome();
    scene.add(this.hemiLight, this.sunLight, this.sunLight.target, this.stars, this.dome);

    this._apply();
  }

  /** The time of day right now as a cycle phase: local midnight 0, noon 0.5. @returns {number} Phase 0..1. */
  static wallPhase() { return wallPhase(); }

  /** @returns {number} Position in the cycle, 0..1: 0 midnight, 0.5 noon. */
  get phase() {
    return this._phase;
  }

  /** @returns {THREE.Vector3} Unit vector toward the sun, floored just above the horizon, reused each frame. */
  get sunDirection() {
    return this._sunDirection;
  }

  /**
   * Unit vector toward whatever lights the world: the sun by day and, once the
   * sun dips under `LAMP_FLOOR`, the same arc held at that elevation through
   * the night, which is where the moon is drawn. Continuous all day, never
   * raking flat. `render/lighting.js` aims the shadow camera along it.
   * @returns {THREE.Vector3} Reused vector; do not mutate.
   */
  get lightDirection() {
    return this._lightDirection;
  }

  /**
   * Advances the cycle and refreshes lighting. A running GSAP transition owns
   * the phase for its duration.
   * @param {number} dt Seconds since the last update.
   */
  update(dt) {
    if (!(this._tween && this._tween.isActive())) {
      // Real-time mode follows the wall clock, so a backgrounded tab wakes to the right hour.
      this._phase = this.realTime ? Sky.wallPhase() : wrap01(this._phase + dt / DAY_LENGTH);
    }
    this._apply();
  }

  /**
   * Jumps straight to a phase, cancelling any running transition.
   * @param {number} phase Target phase; values outside 0..1 wrap.
   */
  setTime(phase) {
    this._killTween();
    this._phase = wrap01(phase);
    this._apply();
  }

  /**
   * Eases to a phase along the shortest path around the cycle.
   * @param {number} phase Target phase; values outside 0..1 wrap.
   * @param {number} [duration=TRANSITION_SECONDS] Tween length in seconds.
   */
  transitionTo(phase, duration = TRANSITION_SECONDS) {
    this._killTween();
    let delta = wrap01(phase) - this._phase;
    if (delta > 0.5) delta -= 1;
    if (delta < -0.5) delta += 1;
    this._proxy.p = this._phase;
    this._tween = gsap.to(this._proxy, {
      p: this._phase + delta,
      duration: Math.max(0.01, duration),
      ease: 'power2.inOut',
      onUpdate: () => {
        this._phase = wrap01(this._proxy.p);
        this._apply();
      },
      onComplete: () => {
        this._tween = null;
      },
    });
  }

  /**
   * Keeps the dome and star shell centred on an object so the viewer never
   * walks out of them; pass null to leave them at the world origin.
   * @param {THREE.Object3D|null} object Object to track, usually the camera.
   */
  follow(object) {
    this._follow = object || null;
  }

  /** Removes lights, dome and stars, frees GPU resources, restores the previous fog. */
  dispose() {
    this._killTween();
    this.scene.remove(this.stars);
    this.stars.geometry.dispose();
    this.stars.material.dispose();
    this.scene.remove(this.dome);
    this.dome.geometry.dispose();
    this.dome.material.dispose();
    this.scene.remove(this.sunLight.target);
    this.scene.remove(this.sunLight);
    this.scene.remove(this.hemiLight);
    this.sunLight.dispose();
    this.hemiLight.dispose();
    this.scene.fog = this._prevFog;
    this.scene.background = this._prevBackground;
    this._follow = null;
  }

  /** Stops any running transition tween. @private */
  _killTween() {
    if (this._tween) {
      this._tween.kill();
      this._tween = null;
    }
  }

  /** Writes the sampled cycle state onto lights, fog, dome and stars. @private */
  _apply() {
    sampleInto(this._phase, SAMPLE);
    // The fog is the horizon: far terrain fades into exactly the colour behind it.
    this.background.copy(SAMPLE.horizon);
    this.fog.color.copy(SAMPLE.horizon);
    this.hemiLight.color.copy(SAMPLE.hemiSky);
    this.hemiLight.groundColor.copy(SAMPLE.hemiGround);
    this.hemiLight.intensity = SAMPLE.hemiIntensity;
    this.sunLight.color.copy(SAMPLE.sun);
    this.sunLight.intensity = SAMPLE.sunIntensity;

    const angle = (this._phase - 0.25) * Math.PI * 2;
    const east = Math.cos(angle);
    const elevation = Math.sin(angle);
    this._sunDirection.set(east, Math.max(elevation, MIN_ELEVATION), ARC_TILT).normalize();
    // Shading light: the sun's arc with its elevation held at the floor, so the
    // night is lit from the same slow sweep and shadows never jump or rake flat.
    this._lightDirection.set(east, Math.max(elevation, LAMP_FLOOR), ARC_TILT).normalize();
    this.sunLight.position.copy(this._lightDirection).multiplyScalar(SUN_DISTANCE);

    // The dome draws the true sun, so its disc sets behind the hills, and a
    // moon riding the held arc, so night shadows point away from what is seen.
    SCRATCH_SUN.set(east, elevation, ARC_TILT).normalize();
    const sunGlow = smoothstep((elevation + 0.08) / 0.2);
    const moonGlow = smoothstep((0.02 - elevation) / 0.2);
    updateDome(this.dome, SAMPLE, SCRATCH_SUN, this._lightDirection, sunGlow, moonGlow);

    const opacity = SAMPLE.stars;
    this.stars.material.opacity = opacity;
    this.stars.visible = opacity > 0.01;
    if (this._follow) {
      this._follow.getWorldPosition(SCRATCH_ANCHOR);
      this.stars.position.copy(SCRATCH_ANCHOR);
      this.dome.position.copy(SCRATCH_ANCHOR);
    }
  }
}
