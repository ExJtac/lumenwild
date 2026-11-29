/**
 * @file Sky dome and star shell for the Lumenwild sky. The dome is one
 * camera-centred sphere shaded by a small fragment program: a zenith-to-horizon
 * gradient, a soft sun disc and glow, and a moon disc. The stars are a
 * deterministic spiral shell of points that the sky fades in at night. Neither
 * is fogged or tone mapped, so the palette colours arrive on screen exactly and
 * the horizon always matches the fog. Pure builders plus one uniform writer;
 * `sky.js` owns the objects and their lifetime.
 * @module render/skyDome
 */

import * as THREE from 'three';

/* Star field: point count kept low for mobile fill rate, spread over a shell. */
const STAR_COUNT = 900;
const STAR_RADIUS = 160;
const GOLDEN_ANGLE = Math.PI * (3 - Math.sqrt(5));
/* Dome radius sits inside the camera far plane; the segment counts keep it under 600 triangles. */
const DOME_RADIUS = 300;
const DOME_SEGMENTS = 24;
const DOME_RINGS = 12;

/** Passes the direction from the dome centre, which is the camera, to the fragment stage. */
const DOME_VERTEX = /* glsl */ `
varying vec3 vDir;
void main() {
  vDir = position;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

/**
 * Gradient, sun and moon. Colours are linear and converted to the output
 * colour space at the end, matching how three writes the fog colour.
 */
const DOME_FRAGMENT = /* glsl */ `
uniform vec3 zenith;
uniform vec3 horizon;
uniform vec3 sunColor;
uniform vec3 sunDir;
uniform vec3 moonDir;
uniform float sunGlow;
uniform float moonGlow;
varying vec3 vDir;
void main() {
  vec3 d = normalize(vDir);
  float up = clamp(d.y, 0.0, 1.0);
  vec3 col = mix(zenith, horizon, pow(1.0 - up, 3.0));
  col *= 1.0 - 0.3 * clamp(-d.y * 2.5, 0.0, 1.0);
  float s = max(dot(d, sunDir), 0.0);
  col += sunColor * sunGlow * (0.3 * pow(s, 6.0) + 1.0 * pow(s, 200.0));
  float m = max(dot(d, moonDir), 0.0);
  col += vec3(0.85, 0.9, 1.0) * moonGlow * (0.04 * pow(m, 6.0) + 0.9 * pow(m, 700.0));
  gl_FragColor = vec4(col, 1.0);
  #include <colorspace_fragment>
}
`;

/**
 * Deterministic integer hash in 0..1, used to jitter stars.
 * @param {number} n Integer seed.
 * @returns {number} Value in [0, 1).
 */
const hashUnit = (n) => {
  let x = Math.imul(n | 0, 374761393) + 668265263;
  x = Math.imul(x ^ (x >>> 13), 1274126177);
  return ((x ^ (x >>> 16)) >>> 0) / 4294967296;
};

/**
 * Builds the star field: a deterministic spiral shell of points with a faint
 * blue and warm tint spread, drawn over the dome and never fogged or tone
 * mapped, so the night exposure does not dim it.
 * @returns {THREE.Points} Star shell centred on the origin, opacity 0.
 */
export function buildStars() {
  const positions = new Float32Array(STAR_COUNT * 3);
  const colors = new Float32Array(STAR_COUNT * 3);
  const tint = new THREE.Color();
  for (let i = 0; i < STAR_COUNT; i++) {
    const jitterY = (hashUnit(i * 3 + 1) - 0.5) * 0.02;
    const y = Math.min(1, Math.max(-0.18, -0.18 + (i / (STAR_COUNT - 1)) * 1.18 + jitterY));
    const ring = Math.sqrt(Math.max(0, 1 - y * y));
    const theta = i * GOLDEN_ANGLE + hashUnit(i * 3 + 2) * 0.12;
    const o = i * 3;
    positions[o] = Math.cos(theta) * ring * STAR_RADIUS;
    positions[o + 1] = y * STAR_RADIUS;
    positions[o + 2] = Math.sin(theta) * ring * STAR_RADIUS;
    const warm = hashUnit(i * 3 + 3);
    tint.setHex(warm > 0.86 ? 0xffcbb0 : warm > 0.55 ? 0xdbe8ff : 0xffffff);
    const brightness = 0.5 + hashUnit(i * 7 + 5) * 0.5;
    colors[o] = tint.r * brightness;
    colors[o + 1] = tint.g * brightness;
    colors[o + 2] = tint.b * brightness;
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  const material = new THREE.PointsMaterial({
    size: 1.7,
    sizeAttenuation: false,
    vertexColors: true,
    transparent: true,
    opacity: 0,
    depthWrite: false,
    // Depth-tested so hills hide the stars behind them; the dome writes no depth, so they still show against it.
    depthTest: true,
    fog: false,
    toneMapped: false,
  });
  const points = new THREE.Points(geometry, material);
  points.frustumCulled = false;
  points.renderOrder = -1;
  return points;
}

/**
 * Builds the gradient dome: a back-faced sphere drawn first, behind everything,
 * with no depth test so terrain always overdraws it.
 * @returns {THREE.Mesh} Dome centred on the origin with its uniforms zeroed.
 */
export function buildDome() {
  const geometry = new THREE.SphereGeometry(DOME_RADIUS, DOME_SEGMENTS, DOME_RINGS);
  const material = new THREE.ShaderMaterial({
    uniforms: {
      zenith: { value: new THREE.Color(0x000000) },
      horizon: { value: new THREE.Color(0x000000) },
      sunColor: { value: new THREE.Color(0x000000) },
      sunDir: { value: new THREE.Vector3(0, 1, 0) },
      moonDir: { value: new THREE.Vector3(0, -1, 0) },
      sunGlow: { value: 0 },
      moonGlow: { value: 0 },
    },
    vertexShader: DOME_VERTEX,
    fragmentShader: DOME_FRAGMENT,
    side: THREE.BackSide,
    depthWrite: false,
    depthTest: false,
    fog: false,
    toneMapped: false,
  });
  const dome = new THREE.Mesh(geometry, material);
  dome.frustumCulled = false;
  dome.renderOrder = -2;
  dome.name = 'skyDome';
  return dome;
}

/**
 * Writes one sampled palette state and the sun and moon placement onto the
 * dome's uniforms. Copies into existing uniform values; nothing allocates.
 * @param {THREE.Mesh} dome Dome from {@link buildDome}.
 * @param {Object} sample Record filled by `skyPalette.sampleInto`.
 * @param {THREE.Vector3} sunDir Unit vector toward the true sun, even below the horizon.
 * @param {THREE.Vector3} moonDir Unit vector toward the moon.
 * @param {number} sunGlow Strength of the sun disc and glow, 0..1.
 * @param {number} moonGlow Strength of the moon disc, 0..1.
 * @returns {void}
 */
export function updateDome(dome, sample, sunDir, moonDir, sunGlow, moonGlow) {
  const u = dome.material.uniforms;
  u.zenith.value.copy(sample.zenith);
  u.horizon.value.copy(sample.horizon);
  u.sunColor.value.copy(sample.sun);
  u.sunDir.value.copy(sunDir);
  u.moonDir.value.copy(moonDir);
  u.sunGlow.value = sunGlow;
  u.moonGlow.value = moonGlow;
}
