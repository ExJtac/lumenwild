/**
 * @file Light, shadow and air for the Lumenwild renderer. Turns on soft shadow
 * maps from the sky's directional light, keeps its orthographic shadow camera
 * centred on the point of interest and snapped to texel steps so edges never
 * shimmer, and drives ACES tone mapping with an exposure that follows the time
 * of day: a touch brighter at noon, dimmer but readable at night. The quality
 * tier comes from `quality.js`, chosen once; "low" turns shadows off entirely.
 * Nothing here touches `window`, at import time or later.
 * @module render/lighting
 */

import * as THREE from 'three';
import { QUALITY_PRESETS, chooseQuality, detectProfile } from './quality.js';
import { smoothstep, sunElevation } from './skyPalette.js';

/** Edge of the shadowed square around the focus, in cells. @type {number} */
export const SHADOW_EXTENT = 70;
/** Distance from the focus to the shadow camera along the light, in cells. @type {number} */
export const LIGHT_DISTANCE = 130;
/** Half the shadow camera's depth range around the focus, in cells. @type {number} */
export const SHADOW_DEPTH = 120;
/** How far the square is pushed from the focus toward where the camera looks, in cells. @type {number} */
export const FORWARD_BIAS = 12;
/** Tone-mapping exposure in the dead of night. @type {number} */
export const NIGHT_EXPOSURE = 0.75;
/** Tone-mapping exposure through an ordinary daytime hour. @type {number} */
export const DAY_EXPOSURE = 1.0;
/** Extra exposure at high noon, fading with the fourth power of the sun's elevation. @type {number} */
export const NOON_BUMP = 0.08;
/* Exposure eases toward its target at this rate per second, like eyes adjusting. */
const EXPOSURE_RATE = 2.5;
/* Sun elevation sine below which the night exposure holds, and the span of the climb to day. */
const TWILIGHT_FLOOR = -0.25;
const TWILIGHT_SPAN = 1.25;

const UP = new THREE.Vector3(0, 1, 0);
const AXIS_X = new THREE.Vector3();
const AXIS_Y = new THREE.Vector3();
const AXIS_Z = new THREE.Vector3();

/**
 * Exposure for a day phase. Monotonic from midnight up to noon and back down,
 * never below {@link NIGHT_EXPOSURE} nor above `DAY_EXPOSURE + NOON_BUMP`.
 * @param {number} phase Day phase, 0 midnight and 0.5 noon; other values wrap.
 * @returns {number} Tone-mapping exposure.
 */
export function exposureFor(phase) {
  const e = sunElevation(phase);
  const day = smoothstep((e - TWILIGHT_FLOOR) / TWILIGHT_SPAN);
  const noon = Math.max(0, e) ** 4;
  return NIGHT_EXPOSURE + (DAY_EXPOSURE - NIGHT_EXPOSURE) * day + NOON_BUMP * noon;
}

/**
 * Moves a point to the nearest shadow-map texel corner in the light's view
 * plane, using the same basis three's camera `lookAt` builds from the light
 * direction, so the shadow texel grid stays fixed in the world as the focus
 * drifts. The point's distance along the light is untouched.
 * @param {THREE.Vector3} centre Point to snap, in world cells.
 * @param {THREE.Vector3} lightDir Unit vector toward the light.
 * @param {number} texel World size of one shadow texel.
 * @param {THREE.Vector3} out Receives the snapped point.
 * @returns {THREE.Vector3} `out`.
 */
export function snapToTexels(centre, lightDir, texel, out) {
  AXIS_Z.copy(lightDir).normalize();
  AXIS_X.crossVectors(UP, AXIS_Z);
  if (AXIS_X.lengthSq() < 1e-8) AXIS_X.set(1, 0, 0);
  else AXIS_X.normalize();
  AXIS_Y.crossVectors(AXIS_Z, AXIS_X);
  const px = centre.dot(AXIS_X);
  const py = centre.dot(AXIS_Y);
  const sx = Math.round(px / texel) * texel;
  const sy = Math.round(py / texel) * texel;
  return out.copy(centre).addScaledVector(AXIS_X, sx - px).addScaledVector(AXIS_Y, sy - py);
}

/**
 * Sizes a directional light's shadow for one tier: map size, biases and the
 * orthographic box. Any old map is released so it re-allocates at the new size.
 * @param {THREE.DirectionalLight} light The sky's sun light.
 * @param {{mapSize: number, bias: number, normalBias: number}} preset Tier preset.
 * @returns {void}
 */
function configureShadow(light, preset) {
  const shadow = light.shadow;
  shadow.mapSize.set(preset.mapSize, preset.mapSize);
  if (shadow.map) {
    shadow.map.dispose();
    shadow.map = null;
  }
  shadow.bias = preset.bias;
  shadow.normalBias = preset.normalBias;
  const cam = shadow.camera;
  const half = SHADOW_EXTENT / 2;
  cam.left = -half;
  cam.right = half;
  cam.top = half;
  cam.bottom = -half;
  cam.near = LIGHT_DISTANCE - SHADOW_DEPTH;
  cam.far = LIGHT_DISTANCE + SHADOW_DEPTH;
  cam.updateProjectionMatrix();
}

/**
 * Installs shadows, tone mapping and exposure on a renderer for a sky.
 * @param {Object} deps Dependencies.
 * @param {THREE.WebGLRenderer} deps.renderer Renderer to configure.
 * @param {THREE.Scene} deps.scene Scene the sky lives in; the light target is kept in it.
 * @param {import('./sky.js').Sky} deps.sky Sky whose `sunLight`, `lightDirection` and `phase` are read.
 * @param {THREE.Camera} [deps.camera] Viewer camera; the shadow square leans toward where it looks.
 * @param {string} [deps.quality] Force a tier instead of detecting one.
 * @param {Object} [deps.profile] Device facts for `chooseQuality`, instead of `detectProfile()`.
 * @returns {{update: function(THREE.Vector3, number): void, quality: string, dispose: function(): void}} Handle.
 */
export function installLighting({ renderer, scene, sky, camera, quality, profile } = {}) {
  const tier = quality && QUALITY_PRESETS[quality] ? quality : chooseQuality(profile || detectProfile());
  const preset = QUALITY_PRESETS[tier];
  const light = sky.sunLight;
  const shadowMap = renderer.shadowMap || (renderer.shadowMap = {});
  const previous = {
    toneMapping: renderer.toneMapping,
    exposure: renderer.toneMappingExposure,
    colorSpace: renderer.outputColorSpace,
    shadows: shadowMap.enabled,
    type: shadowMap.type,
    castShadow: light.castShadow,
  };
  const texel = SHADOW_EXTENT / preset.mapSize;
  const centre = new THREE.Vector3();
  const snapped = new THREE.Vector3();
  const forward = new THREE.Vector3();
  let exposure = exposureFor(sky.phase);

  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = exposure;
  shadowMap.enabled = preset.shadows;
  shadowMap.type = THREE.PCFSoftShadowMap;
  light.castShadow = preset.shadows;
  if (preset.shadows) configureShadow(light, preset);
  if (scene && light.target.parent !== scene && typeof scene.add === 'function') scene.add(light.target);

  /**
   * Per-frame: ease the exposure toward the sky's phase and re-aim the shadow
   * camera at the focus. Call after `sky.update(dt)` and after the camera moved.
   * @param {THREE.Vector3} focus Point the shadows should surround, in world cells.
   * @param {number} dt Seconds since the last frame.
   * @returns {void}
   */
  function update(focus, dt) {
    const target = exposureFor(sky.phase);
    const k = dt > 0 ? Math.min(1, dt * EXPOSURE_RATE) : 1;
    exposure += (target - exposure) * k;
    renderer.toneMappingExposure = exposure;
    if (!preset.shadows || !focus) return;
    centre.copy(focus);
    if (camera && typeof camera.getWorldDirection === 'function') {
      camera.getWorldDirection(forward);
      forward.y = 0;
      if (forward.lengthSq() > 1e-6) centre.addScaledVector(forward.normalize(), FORWARD_BIAS);
    }
    const dir = sky.lightDirection || forward.copy(light.position).sub(light.target.position).normalize();
    snapToTexels(centre, dir, texel, snapped);
    light.target.position.copy(snapped);
    light.position.copy(snapped).addScaledVector(dir, LIGHT_DISTANCE);
  }

  /** Releases the shadow map and puts the renderer and light back as found. @returns {void} */
  function dispose() {
    renderer.toneMapping = previous.toneMapping;
    renderer.toneMappingExposure = previous.exposure;
    renderer.outputColorSpace = previous.colorSpace;
    shadowMap.enabled = previous.shadows;
    shadowMap.type = previous.type;
    light.castShadow = previous.castShadow;
    if (light.shadow && light.shadow.map) {
      light.shadow.map.dispose();
      light.shadow.map = null;
    }
    light.target.position.set(0, 0, 0);
  }

  return { update, quality: tier, dispose };
}
