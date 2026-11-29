/**
 * @file Shared low-poly rounded geometries for every person in the settlement.
 *
 * Each shape is built once at unit size and scaled into parts, so the whole
 * cast shares fourteen geometries however many bodies stand in the valley.
 * Segment counts are the lowest that still read as round on a phone: a
 * six-sided capsule for a limb, an eight-sided one for the torso, a rounded
 * box for the head, a four-row ball for hands and a three-row knob for the
 * things nobody looks at twice. Every generated shape already carries smooth vertex
 * normals, so Lambert shading rolls over the curves instead of stepping
 * across faces; nothing here needs `computeVertexNormals`, and calling it on
 * the non-indexed rounded boxes would flatten them. `part` is the one factory
 * every body and gear module builds with: name, scale, position and the
 * shadow flag in a single call.
 *
 * @module agents/bodyShapes
 */

import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';

/** Total height of the unit torso capsule; a torso `h` tall scales Y by `h / TORSO_HEIGHT`. @type {number} */
export const TORSO_HEIGHT = 2;

/** Total height of the unit limb capsule; a limb `len` long scales Y by `len / LIMB_HEIGHT`. @type {number} */
export const LIMB_HEIGHT = 4;

/**
 * Tag a geometry with a name so parts can be told apart in tests and scene dumps.
 * @param {THREE.BufferGeometry} geometry Geometry to tag.
 * @param {string} name Shape name.
 * @returns {THREE.BufferGeometry} The same geometry.
 */
function named(geometry, name) {
  geometry.name = name;
  return geometry;
}

/**
 * The torso capsule, its UVs rewritten so the garment texture is centred on
 * the front seam and repeated once round the back: the coat patterns are
 * drawn to be read from the front. Needs `RepeatWrapping` on the texture.
 * @returns {THREE.CapsuleGeometry} Unit-diameter capsule, {@link TORSO_HEIGHT} tall.
 */
function torsoCapsule() {
  const g = new THREE.CapsuleGeometry(0.5, TORSO_HEIGHT - 1, 1, 8);
  const uv = g.attributes.uv;
  for (let i = 0; i < uv.count; i += 1) uv.setX(i, uv.getX(i) * 2 + 0.5);
  return g;
}

/**
 * Every shared shape, all unit-sized and centred on the origin unless noted.
 * @type {Readonly<Object<string, THREE.BufferGeometry>>}
 */
export const SHAPES = Object.freeze({
  /** Rounded cube for heads; six material groups, the face goes on group 4 (+Z). */
  head: named(new RoundedBoxGeometry(1, 1, 1, 2, 0.2), 'roundedBox'),
  /** Cheaper rounded box for books, maps and other slabs. */
  slab: named(new RoundedBoxGeometry(1, 1, 1, 1, 0.2), 'roundedSlab'),
  /** Torso pill, {@link TORSO_HEIGHT} tall, garment UVs wrapped to the front. */
  torso: named(torsoCapsule(), 'torsoCapsule'),
  /** Limb pill, {@link LIMB_HEIGHT} tall, so scaled caps stay nearly round. */
  limb: named(new THREE.CapsuleGeometry(0.5, LIMB_HEIGHT - 1, 1, 6), 'limbCapsule'),
  /** Open tapered tube for forearms and shins; a cap or sphere closes each end. */
  shin: named(new THREE.CylinderGeometry(0.5, 0.4, 1, 6, 1, true), 'taper'),
  /** Low-poly ball for hands and other rounded things seen up close. */
  sphere: named(new THREE.SphereGeometry(0.5, 6, 4), 'sphere'),
  /** Cheaper ball for feet, pauldrons, buckles, tool heads and hair knots. */
  knob: named(new THREE.SphereGeometry(0.5, 6, 3), 'knob'),
  /** Upper hemisphere, rim on the origin plane: hair, helms and caps. */
  dome: named(new THREE.SphereGeometry(0.5, 8, 4, 0, Math.PI * 2, 0, Math.PI / 2), 'dome'),
  /** Closed six-sided rod for shafts, handles and necks. */
  rod: named(new THREE.CylinderGeometry(0.5, 0.5, 1, 6, 1, false), 'rod'),
  /** Closed eight-sided disc for brims and lantern plates. */
  disc: named(new THREE.CylinderGeometry(0.5, 0.5, 1, 8, 1, false), 'disc'),
  /** Open band for belts, rims and straps. */
  ring: named(new THREE.CylinderGeometry(0.5, 0.5, 1, 8, 1, true), 'ring'),
  /** Open flared cone for coat tails. */
  skirt: named(new THREE.CylinderGeometry(0.4, 0.5, 1, 8, 1, true), 'skirt'),
  /** Open half-shell over the back (-Z) for cloaks, hoods and long hair. */
  shell: named(new THREE.CylinderGeometry(0.46, 0.5, 1, 8, 1, true, Math.PI / 2, Math.PI), 'shell'),
  /** Six-sided cone, point up, for spear heads. */
  cone: named(new THREE.ConeGeometry(0.5, 1, 6, 1, false), 'cone'),
});

/**
 * A scaled, placed, named, shadow-casting part.
 * @param {THREE.BufferGeometry} geometry One of {@link SHAPES}.
 * @param {THREE.Material|THREE.Material[]} material Material or per-group array.
 * @param {string} name Part name.
 * @param {number} sx X scale. @param {number} sy Y scale. @param {number} sz Z scale.
 * @param {number} x X. @param {number} y Y. @param {number} z Z.
 * @returns {THREE.Mesh} The part.
 */
export function part(geometry, material, name, sx, sy, sz, x, y, z) {
  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = name;
  mesh.castShadow = true;
  mesh.scale.set(sx, sy, sz);
  mesh.position.set(x, y, z);
  return mesh;
}

/**
 * A part laid on its side, long axis along X: hammer heads, scrolls, pick heads.
 * @param {THREE.BufferGeometry} geometry One of {@link SHAPES}, long along Y at unit scale.
 * @param {THREE.Material} material Material.
 * @param {string} name Part name.
 * @param {number} len Length along X. @param {number} h Height. @param {number} d Depth.
 * @param {number} x X. @param {number} y Y. @param {number} z Z.
 * @param {number} [unitHeight=1] The geometry's own height, e.g. {@link LIMB_HEIGHT} for a capsule.
 * @returns {THREE.Mesh} The part.
 */
export function across(geometry, material, name, len, h, d, x, y, z, unitHeight = 1) {
  const mesh = part(geometry, material, name, h, len / unitHeight, d, x, y, z);
  mesh.rotation.z = Math.PI / 2;
  return mesh;
}

/**
 * Triangles drawn for an object tree, instanced meshes counted per live instance.
 * Used to hold bodies to their budget; cheap enough to call in tests only.
 * @param {THREE.Object3D} root Tree to count.
 * @returns {number} Triangle count.
 */
export function countTriangles(root) {
  let n = 0;
  root.traverse((o) => {
    if (!o.isMesh) return;
    const g = o.geometry;
    const tris = g.index ? g.index.count / 3 : g.attributes.position.count / 3;
    n += o.isInstancedMesh ? tris * o.count : tris;
  });
  return n;
}

/**
 * Release every shared shape. Call only on teardown of the whole simulation;
 * bodies built afterwards would upload the geometry again.
 * @returns {void}
 */
export function disposeShapes() {
  for (const geometry of Object.values(SHAPES)) geometry.dispose();
}
