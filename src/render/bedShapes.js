/**
 * @file The furniture and the glyph the sleep renderer draws with: one bed
 * built from three instanced parts, and the little "z" that rises over a
 * sleeper. Geometry and materials only — nothing here reads the world or
 * the clock.
 *
 * @module render/bedShapes
 */

import * as THREE from 'three';

/** Beds an interior may hold at once; the instanced meshes are sized to it. @type {number} */
export const BED_CAP = 64;

/** A bed is a floor pallet, kept inside its own cell so two never intersect. */
export const FRAME = Object.freeze({ w: 0.95, h: 0.18, d: 0.7, y: 0.09 });
export const BLANKET = Object.freeze({ w: 0.86, h: 0.14, d: 0.62, y: 0.25 });
export const PILLOW = Object.freeze({ w: 0.3, h: 0.13, d: 0.46, y: 0.26, x: -0.3 });

/** Wood, cloth and linen. */
export const COLOURS = Object.freeze({ frame: 0x6b4a2f, blanket: 0x7d3f4a, pillow: 0xd8d2c4 });

/**
 * The three instanced parts of a bed, empty and hidden until they are placed.
 * @param {number} [capacity] Beds to make room for.
 * @returns {{frame: THREE.InstancedMesh, blanket: THREE.InstancedMesh, pillow: THREE.InstancedMesh, all: THREE.InstancedMesh[], geometries: THREE.BufferGeometry[], materials: THREE.Material[]}} The parts.
 */
export function makeBedParts(capacity = BED_CAP) {
  const n = Math.max(1, capacity);
  const geometries = [];
  const materials = [];
  /**
   * One instanced part.
   * @param {Object} box The box measures. @param {number} colour Its tint. @param {string} name A label.
   * @returns {THREE.InstancedMesh} The part.
   */
  const part = (box, colour, name) => {
    const geometry = new THREE.BoxGeometry(box.w, box.h, box.d);
    const material = new THREE.MeshLambertMaterial({ color: colour });
    geometries.push(geometry);
    materials.push(material);
    const mesh = new THREE.InstancedMesh(geometry, material, n);
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    mesh.name = `bed:${name}`;
    mesh.count = 0;
    mesh.visible = false;
    mesh.frustumCulled = false;
    return mesh;
  };
  const frame = part(FRAME, COLOURS.frame, 'frame');
  const blanket = part(BLANKET, COLOURS.blanket, 'blanket');
  const pillow = part(PILLOW, COLOURS.pillow, 'pillow');
  return { frame, blanket, pillow, all: [frame, blanket, pillow], geometries, materials };
}

/**
 * A single pale "z" on a transparent square, for the sleep particles. Blank
 * where there is no canvas API, which keeps the headless suites happy.
 * @returns {THREE.Texture} The map.
 */
export function zTexture() {
  const canvas = typeof document !== 'undefined' ? document.createElement('canvas') : { width: 64, height: 64 };
  canvas.width = 64; canvas.height = 64;
  const ctx = typeof canvas.getContext === 'function' ? canvas.getContext('2d') : null;
  if (ctx) {
    ctx.clearRect(0, 0, 64, 64);
    ctx.font = 'bold 52px "Segoe UI", system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    // A dark edge first, so the glyph still reads against a pale dawn sky.
    ctx.strokeStyle = 'rgba(10, 16, 28, 0.85)';
    ctx.lineWidth = 6;
    if (typeof ctx.strokeText === 'function') ctx.strokeText('z', 32, 34);
    ctx.fillStyle = '#eaf4ff';
    ctx.fillText('z', 32, 34);
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.needsUpdate = true;
  return texture;
}
