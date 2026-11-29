/**
 * @file Shared rounded geometries for the valley's animals.
 *
 * Three unit shapes serve every herd: a capsule lying along Z for bodies, a
 * capsule standing on Y for legs, and a head that is a ball for the small
 * round-faced species and a rounded box for the muzzled ones. All are unit
 * sized, so a species' part dimensions scale straight into them, and all are
 * generated with smooth normals so the herds shade softly under the sky.
 *
 * @module fauna/herdShapes
 */

import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';

/** Species whose head is a ball; every other species gets a rounded box muzzle. */
const ROUND_HEADS = new Set(['chicken', 'cat']);

/**
 * A capsule turned to lie along Z and squashed to unit length, so a body
 * `[w, h, l]` scales directly into it with blunt rounded ends.
 * @returns {THREE.CapsuleGeometry} Unit body capsule.
 */
function bodyCapsule() {
  const g = new THREE.CapsuleGeometry(0.5, 1, 2, 8);
  g.rotateX(Math.PI / 2);
  g.scale(1, 1, 0.5);
  g.name = 'herdBody';
  return g;
}

/**
 * A slender capsule standing on Y, squashed to unit height, so a leg
 * `[w, h, d]` scales directly into it with near-round ends.
 * @returns {THREE.CapsuleGeometry} Unit leg capsule.
 */
function legCapsule() {
  const g = new THREE.CapsuleGeometry(0.5, 3, 1, 6);
  g.scale(1, 0.25, 1);
  g.name = 'herdLeg';
  return g;
}

/**
 * The shared herd shapes, all unit sized and centred on the origin.
 * @type {Readonly<{body: THREE.BufferGeometry, leg: THREE.BufferGeometry, ball: THREE.BufferGeometry, muzzle: THREE.BufferGeometry}>}
 */
export const HERD_SHAPES = Object.freeze({
  body: bodyCapsule(),
  leg: legCapsule(),
  ball: Object.assign(new THREE.SphereGeometry(0.5, 8, 6), { name: 'herdBall' }),
  muzzle: Object.assign(new RoundedBoxGeometry(1, 1, 1, 1, 0.25), { name: 'herdMuzzle' }),
});

/**
 * The head shape for a species.
 * @param {string} speciesId Species id.
 * @returns {THREE.BufferGeometry} A ball or a rounded box.
 */
export function headShapeFor(speciesId) {
  return ROUND_HEADS.has(speciesId) ? HERD_SHAPES.ball : HERD_SHAPES.muzzle;
}

/**
 * Release the shared herd shapes. Call only on teardown of the whole simulation.
 * @returns {void}
 */
export function disposeHerdShapes() {
  for (const geometry of Object.values(HERD_SHAPES)) geometry.dispose();
}
