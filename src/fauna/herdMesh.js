/**
 * @file Writes a herd's state into its instanced parts.
 *
 * Three rounded shapes (`herdShapes.js`) are shared by every animal in the
 * valley. Each herd owns three `InstancedMesh` objects — capsule bodies,
 * rounded heads, and capsule legs at four per animal — and this module poses
 * them from the herd's arrays with a single scratch `Object3D`. Young animals
 * are scaled down, legs swing with the gait, and a sleeping animal lies low
 * with its legs tucked.
 *
 * @module fauna/herdMesh
 */

import * as THREE from 'three';
import { ADULT_AGE } from './species.js';
import { STATE } from './steer.js';
import { HERD_SHAPES, headShapeFor } from './herdShapes.js';

/**
 * The body capsule every animal is scaled from. Kept under its old name for
 * older imports; the heads and legs have shapes of their own now.
 * @type {THREE.BufferGeometry}
 */
export const UNIT = HERD_SHAPES.body;

/** Legs per animal. @type {number} */
export const LEGS = 4;

const _obj = new THREE.Object3D();
const _off = new THREE.Vector3();
const _zero = new THREE.Matrix4().makeScale(0, 0, 0);

/**
 * Create the three instanced parts for a herd and add them to the scene.
 * @param {import('./species.js').Species} species Species record.
 * @param {number} capacity Maximum animals.
 * @param {THREE.Scene} scene Scene to draw into.
 * @returns {{materials: THREE.Material[], body: THREE.InstancedMesh, head: THREE.InstancedMesh, legs: THREE.InstancedMesh}} The parts.
 */
export function buildParts(species, capacity, scene) {
  const materials = [
    new THREE.MeshLambertMaterial({ color: species.colours[0] }),
    new THREE.MeshLambertMaterial({ color: species.colours[1] }),
  ];
  const make = (geometry, material, n) => {
    const mesh = new THREE.InstancedMesh(geometry, material, n);
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    mesh.frustumCulled = false;
    mesh.castShadow = true;
    mesh.count = 0;
    mesh.name = `fauna-${species.id}`;
    if (scene) scene.add(mesh);
    return mesh;
  };
  return {
    materials,
    body: make(HERD_SHAPES.body, materials[0], capacity),
    head: make(headShapeFor(species.id), materials[1], capacity),
    legs: make(HERD_SHAPES.leg, materials[1], capacity * LEGS),
  };
}

/**
 * Pose every live animal's parts from the herd arrays.
 * @param {import('./herd.js').Herd} herd The herd.
 * @returns {void}
 */
export function writeInstances(herd) {
  const sp = herd.species;
  const n = herd.count;
  for (let i = 0; i < n; i += 1) {
    const grow = 0.45 + 0.55 * Math.min(1, herd.age[i] / ADULT_AGE);
    const legH = sp.leg[1] * grow;
    const bodyH = sp.body[1] * grow;
    const moving = herd.speed[i] > 0.01;
    const sleeping = herd.state[i] === STATE.SLEEP;
    const lift = sleeping ? legH * 0.35 : legH;
    const h = herd.heading[i];
    const fx = Math.sin(h);
    const fz = Math.cos(h);
    const x = herd.x[i];
    const z = herd.z[i];
    const cy = herd.y[i] + lift + bodyH / 2 + (moving ? Math.sin(herd.gait[i] * 2) * 0.025 : 0);

    _obj.position.set(x, cy, z);
    _obj.rotation.set(0, h, 0);
    _obj.scale.set(sp.body[0] * grow, bodyH, sp.body[2] * grow);
    _obj.updateMatrix();
    herd.body.setMatrixAt(i, _obj.matrix);

    const ahead = (sp.body[2] / 2 + sp.head[2] * 0.4) * grow;
    const dip = sleeping || herd.state[i] === STATE.GRAZE ? -bodyH * 0.35 : sp.headLift * grow;
    _obj.position.set(x + fx * ahead, cy + dip, z + fz * ahead);
    _obj.scale.set(sp.head[0] * grow, sp.head[1] * grow, sp.head[2] * grow);
    _obj.updateMatrix();
    herd.head.setMatrixAt(i, _obj.matrix);

    for (let k = 0; k < LEGS; k += 1) {
      const lx = (k & 1 ? 1 : -1) * sp.body[0] * 0.32 * grow;
      const lz = (k & 2 ? 1 : -1) * sp.body[2] * 0.34 * grow;
      const wx = lx * fz + lz * fx;
      const wz = -lx * fx + lz * fz;
      let swing = 0;
      if (sleeping) swing = 1.25;
      else if (moving) swing = Math.sin(herd.gait[i] + (k === 0 || k === 3 ? 0 : Math.PI)) * 0.6;
      _obj.position.set(x + wx, herd.y[i] + lift, z + wz);
      _obj.rotation.set(swing, h, 0, 'YXZ');
      _off.set(0, -legH / 2, 0).applyEuler(_obj.rotation);
      _obj.position.add(_off);
      _obj.scale.set(sp.leg[0] * grow, legH, sp.leg[2] * grow);
      _obj.updateMatrix();
      herd.legs.setMatrixAt(i * LEGS + k, _obj.matrix);
    }
  }
  herd.body.count = n;
  herd.head.count = n;
  herd.legs.count = n * LEGS;
  herd.body.instanceMatrix.needsUpdate = true;
  herd.head.instanceMatrix.needsUpdate = true;
  herd.legs.instanceMatrix.needsUpdate = true;
}

/**
 * Blank an instance slot so a removed animal leaves nothing behind.
 * @param {import('./herd.js').Herd} herd The herd.
 * @param {number} i Slot index.
 * @returns {void}
 */
export function clearInstance(herd, i) {
  herd.body.setMatrixAt(i, _zero);
  herd.head.setMatrixAt(i, _zero);
  for (let k = 0; k < LEGS; k += 1) herd.legs.setMatrixAt(i * LEGS + k, _zero);
}
