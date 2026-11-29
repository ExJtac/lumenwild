/**
 * @file The shapes behind `render/props`: a faceted canopy blob, a lobed root
 * flare, a crossed grass tuft and an atlas-tiled roof box; the material that
 * sways them from one shared clock; and the placement of crowns, flares and
 * tufts. Geometries are built once per `Props` and shared by every chunk's
 * instanced meshes; only instance matrices and colours differ.
 * @module render/propShapes
 */

import * as THREE from 'three';
import { MAT, MATERIALS } from '../core/constants.js';
import { hash3 } from '../core/rng.js';

/** Directional shade per FACE index, the mesher's values, so roof boxes sit with the walls. */
const FACE_SHADE = Object.freeze([0.78, 0.72, 1.0, 0.52, 0.9, 0.84]);
/** Sway reach in object cells at unit weight; the instance scale multiplies it. @type {number} */
const SWAY_AMPLITUDE = 0.045;
/** Seconds after which every sway wave has completed whole cycles, so the clock wraps without a pop. */
export const SWAY_PERIOD = Math.PI * 8;
/** Blobs drawn per crown. @type {number} */
export const BLOBS_PER_TREE = 3;
/** How far, in cells, a crown blob reaches past its outermost canopy cells. */
const CROWN_PAD_XZ = 0.3, CROWN_PAD_Y = 0.25;
const TAU = Math.PI * 2;
/** The three lobes of a crown: offset as a fraction of the radius, its direction, lift, scale, squash, spin, brightness. */
const LOBES = Object.freeze([
  { off: 0, turn: 0, lift: 0, scale: 1, squash: 1, spin: 0, light: 1 },
  { off: 0.34, turn: 0, lift: 0.1, scale: 0.78, squash: 0.92, spin: 0.7, light: 1.07 },
  { off: 0.36, turn: 2.3, lift: -0.12, scale: 0.72, squash: 1, spin: 1.5, light: 0.93 },
]);
/** Vertex shader head: the shared clock and the per-vertex sway weight. */
const SWAY_HEAD = '#include <common>\nuniform float uTime;\nattribute float sway;';
/** After `begin_vertex`: a slow gust over two crossed waves, phased by world position. */
const SWAY_BODY = [
  '#include <begin_vertex>',
  '#ifdef USE_INSTANCING',
  'vec2 swayAt = modelMatrix[3].xz + instanceMatrix[3].xz;',
  '#else',
  'vec2 swayAt = modelMatrix[3].xz;',
  '#endif',
  'float swayPhase = swayAt.x * 0.37 + swayAt.y * 0.53;',
  `float swayGust = (0.55 + 0.45 * sin(uTime * 0.25 + swayAt.x * 0.04 + swayAt.y * 0.03)) * sway * ${SWAY_AMPLITUDE};`,
  'transformed.x += sin(uTime * 1.25 + swayPhase) * swayGust;',
  'transformed.z += sin(uTime + swayPhase * 1.7 + 1.3) * swayGust;',
].join('\n');

/** Hash salts, one per decision, so no two draws share a random stream. */
const SALT = Object.freeze([0x3a7f11, 0x5c21b9, 0x71e4d3, 0x9b06a5]);
/** Four hashes of the cell being placed. */
const ROLL = [0, 0, 0, 0];

const _obj = new THREE.Object3D(), _tint = new THREE.Color(), _lobe = new THREE.Color();

/**
 * Four seeded hashes of one world cell, one per salt.
 * @param {number} seed World seed. @param {number} x World X. @param {number} y Y. @param {number} z World Z.
 * @returns {number[]} The shared `ROLL` scratch, valid until the next call.
 */
export function roll(seed, x, y, z) {
  for (let k = 0; k < 4; k++) ROLL[k] = hash3((seed ^ SALT[k]) | 0, x, y, z);
  return ROLL;
}

/**
 * An instanced mesh of `count` slots, or null for none.
 * @param {THREE.BufferGeometry} geometry Shared shape. @param {THREE.Material} material Shared material. @param {number} count Instances. @param {string} name Mesh name.
 * @returns {THREE.InstancedMesh|null} The mesh, or null when `count` is 0.
 */
export function instanced(geometry, material, count, name) {
  return count > 0 ? Object.assign(new THREE.InstancedMesh(geometry, material, count), { name }) : null;
}

/** Triangle soup for flat-shaded shapes; every vertex carries a brightness and a sway weight from its height. */
class Soup {
  /** @param {function(number): number} shade Brightness from height. @param {function(number): number} weight Sway weight from height. */
  constructor(shade, weight) {
    this.pos = []; this.col = []; this.sway = []; this.shade = shade; this.weight = weight;
  }

  /**
   * Append one triangle; with `ref` the winding is fixed so the face looks away from that point.
   * @param {number[]} a Corner. @param {number[]} b Corner. @param {number[]} c Corner.
   * @param {number[]|null} ref Interior point the face must face away from, or null to keep the winding.
   * @returns {void}
   */
  tri(a, b, c, ref) {
    if (ref) {
      const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2], vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
      const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
      const mx = (a[0] + b[0] + c[0]) / 3 - ref[0], my = (a[1] + b[1] + c[1]) / 3 - ref[1], mz = (a[2] + b[2] + c[2]) / 3 - ref[2];
      if (nx * mx + ny * my + nz * mz < 0) { const t = b; b = c; c = t; }
    }
    for (const v of [a, b, c]) {
      const s = this.shade(v[1]);
      this.pos.push(v[0], v[1], v[2]); this.col.push(s, s, s); this.sway.push(this.weight(v[1]));
    }
  }

  /**
   * Finish the geometry with flat face normals, or straight-up normals for cards.
   * @param {boolean} up True to give every vertex the +Y normal.
   * @returns {THREE.BufferGeometry} Non-indexed geometry with position, normal, color and sway.
   */
  build(up) {
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    geometry.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 3));
    geometry.setAttribute('sway', new THREE.Float32BufferAttribute(this.sway, 1));
    if (up) geometry.setAttribute('normal', new THREE.Float32BufferAttribute(this.pos.map((v, i) => (i % 3 === 1 ? 1 : 0)), 3));
    else geometry.computeVertexNormals();
    geometry.computeBoundingSphere();
    return geometry;
  }
}

/**
 * Points evenly around a horizontal circle.
 * @param {number} n Count. @param {number} r Radius. @param {number} y Height. @param {number} phase Start angle.
 * @returns {number[][]} `[x, y, z]` triples.
 */
function ring(n, r, y, phase) {
  const out = [];
  for (let i = 0; i < n; i++) out.push([Math.cos(phase + (TAU * i) / n) * r, y, Math.sin(phase + (TAU * i) / n) * r]);
  return out;
}

/**
 * A crown blob: a capped square antiprism, 16 flat triangles in a unit sphere, brighter and swaying more toward the top.
 * @returns {THREE.BufferGeometry} The blob.
 */
export function canopyGeometry() {
  const s = new Soup((y) => 0.55 + 0.225 * (y + 1), (y) => 0.35 + 0.325 * (y + 1));
  const o = [0, 0, 0], top = [0, 1, 0], bottom = [0, -0.95, 0];
  const upper = ring(4, 0.92, 0.42, 0), lower = ring(4, 0.9, -0.4, Math.PI / 4);
  for (let i = 0; i < 4; i++) {
    const j = (i + 1) % 4;
    s.tri(top, upper[i], upper[j], o); s.tri(upper[i], lower[i], upper[j], o);
    s.tri(upper[j], lower[i], lower[j], o); s.tri(bottom, lower[i], lower[j], o);
  }
  return s.build(false);
}

/**
 * A root flare: a short open cone from a lobed foot up to the trunk's girth, darkest at the ground. It never sways.
 * @returns {THREE.BufferGeometry} The flare, its foot on y = 0.
 */
export function flareGeometry() {
  const h = 0.55, s = new Soup((y) => 0.72 + 0.28 * (y / h), () => 0);
  const o = [0, 0, 0], top = ring(6, 0.56, h, 0), foot = ring(6, 1, 0, 0);
  for (let i = 1; i < 6; i += 2) { foot[i][0] *= 0.72; foot[i][2] *= 0.72; }
  for (let i = 0; i < 6; i++) {
    const j = (i + 1) % 6;
    s.tri(top[i], foot[i], top[j], o); s.tri(top[j], foot[i], foot[j], o);
  }
  return s.build(false);
}

/**
 * A grass tuft: two crossed tapered cards, each drawn front and back so it is lit like the ground from either
 * side, dark at the root and bright at the tip, swaying most at the tip. One unit tall; the instance sets the height.
 * @returns {THREE.BufferGeometry} The tuft, rooted at y = 0.
 */
export function grassGeometry() {
  const s = new Soup((y) => 0.5 + 0.6 * y, (y) => 2.2 * y);
  for (let k = 0; k < 2; k++) {
    const p = (w, y) => (k === 0 ? [w, y, 0] : [0, y, w]);
    const bl = p(-0.28, 0), br = p(0.28, 0), tr = p(0.18, 1), tl = p(0.04, 1);
    s.tri(bl, br, tr, null); s.tri(bl, tr, tl, null); s.tri(bl, tr, br, null); s.tri(bl, tl, tr, null);
  }
  return s.build(true);
}

/**
 * A unit box wearing the atlas canopy tiles with the mesher's per-face shade, for canopy cells that belong to
 * no tree. Without an atlas the tiles span the whole texture.
 * @param {Object|null} atlas Atlas exposing `uvFor(matId, face)`, or null.
 * @returns {THREE.BufferGeometry} Indexed box centred on the origin.
 */
export function roofGeometry(atlas) {
  const geometry = new THREE.BoxGeometry(1, 1, 1), uv = geometry.getAttribute('uv');
  const color = new Float32Array(uv.count * 3);
  for (let f = 0; f < 6; f++) {
    const rect = atlas && typeof atlas.uvFor === 'function' ? atlas.uvFor(MAT.CANOPY, f) : [0, 0, 1, 1];
    for (let v = f * 4; v < f * 4 + 4; v++) {
      uv.setXY(v, rect[0] + uv.getX(v) * (rect[2] - rect[0]), rect[1] + uv.getY(v) * (rect[3] - rect[1]));
      color[v * 3] = color[v * 3 + 1] = color[v * 3 + 2] = FACE_SHADE[f];
    }
  }
  geometry.setAttribute('color', new THREE.BufferAttribute(color, 3));
  return geometry;
}

/**
 * Build the whole shared shape set.
 * @param {Object|null} atlas Atlas handle for the roof tiles, or null.
 * @returns {{canopy: THREE.BufferGeometry, flare: THREE.BufferGeometry, grass: THREE.BufferGeometry, roof: THREE.BufferGeometry}} Shapes.
 */
export function buildShapes(atlas) {
  return { canopy: canopyGeometry(), flare: flareGeometry(), grass: grassGeometry(), roof: roofGeometry(atlas) };
}

/**
 * The Lambert material that sways: one uniform clock, a per-vertex weight, vertex colours times the instance colour.
 * @param {{value: number}} time Shared clock uniform, advanced by `Props#update`.
 * @returns {THREE.MeshLambertMaterial} The material.
 */
export function makeSwayMaterial(time) {
  const material = new THREE.MeshLambertMaterial({ vertexColors: true });
  material.name = 'props-sway';
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uTime = time;
    shader.vertexShader = shader.vertexShader.replace('#include <common>', SWAY_HEAD).replace('#include <begin_vertex>', SWAY_BODY);
  };
  return material;
}

/**
 * The still material for loose canopy boxes: the atlas when there is one, else the canopy tint.
 * @param {THREE.Texture|null} texture Atlas texture, or null.
 * @returns {THREE.MeshLambertMaterial} The material.
 */
export function makeRoofMaterial(texture) {
  const material = new THREE.MeshLambertMaterial({ map: texture || null, vertexColors: true });
  if (!texture) material.color.setHex(MATERIALS[MAT.CANOPY].tint);
  material.name = 'props-roof';
  return material;
}

/**
 * Lay one instance: position, spin about Y, width and height scale and, when given, a colour.
 * @param {THREE.InstancedMesh} mesh Mesh. @param {number} slot Instance index. @param {number} x X. @param {number} y Y. @param {number} z Z.
 * @param {number} spin Rotation about Y. @param {number} w Horizontal scale. @param {number} h Vertical scale.
 * @param {THREE.Color|null} tint Instance colour, or null to leave it white.
 * @returns {void}
 */
export function place(mesh, slot, x, y, z, spin, w, h, tint) {
  _obj.position.set(x, y, z); _obj.rotation.set(0, spin, 0); _obj.scale.set(w, h, w); _obj.updateMatrix();
  mesh.setMatrixAt(slot, _obj.matrix);
  if (tint) mesh.setColorAt(slot, tint);
}

/**
 * Ellipsoid that wraps a crown's canopy cells with a little padding.
 * @param {{minX: number, maxX: number, minY: number, maxY: number, minZ: number, maxZ: number}} b Cell bounds, mesh-local.
 * @returns {{x: number, y: number, z: number, rx: number, ry: number, rz: number}} Centre and radii in cells.
 */
export function crownOf(b) {
  return {
    x: (b.minX + b.maxX + 1) / 2, y: (b.minY + b.maxY + 1) / 2, z: (b.minZ + b.maxZ + 1) / 2,
    rx: (b.maxX - b.minX + 1) / 2 + CROWN_PAD_XZ, ry: (b.maxY - b.minY + 1) / 2 + CROWN_PAD_Y, rz: (b.maxZ - b.minZ + 1) / 2 + CROWN_PAD_XZ,
  };
}

/**
 * Lay the three blobs of one crown into a canopy mesh, tinted a little off the canopy colour per tree.
 * @param {THREE.InstancedMesh} mesh Canopy mesh. @param {number} slot First index; {@link BLOBS_PER_TREE} slots are written.
 * @param {{x: number, y: number, z: number, rx: number, ry: number, rz: number}} crown Ellipsoid from {@link crownOf}.
 * @param {number[]} r Four hashes in [0,1) seeded from the trunk cell.
 * @returns {void}
 */
export function placeCrown(mesh, slot, crown, r) {
  const a0 = r[0] * TAU, a1 = r[1] * TAU;
  _tint.setHex(MATERIALS[MAT.CANOPY].tint).offsetHSL((r[2] - 0.5) * 0.07, (r[3] - 0.5) * 0.14, (r[2] - 0.5) * 0.1);
  for (let k = 0; k < BLOBS_PER_TREE; k++) {
    const l = LOBES[k];
    _obj.position.set(crown.x + Math.cos(a1 + l.turn) * l.off * crown.rx, crown.y + l.lift * crown.ry, crown.z + Math.sin(a1 + l.turn) * l.off * crown.rz);
    _obj.rotation.set(0, a0 + l.spin, 0);
    _obj.scale.set(crown.rx * l.scale, crown.ry * l.scale * l.squash, crown.rz * l.scale);
    _obj.updateMatrix();
    mesh.setMatrixAt(slot + k, _obj.matrix);
    mesh.setColorAt(slot + k, _lobe.copy(_tint).multiplyScalar(l.light));
  }
}

/**
 * Lay one root flare at a trunk base, turned and sized by its hashes, darker than the bark.
 * @param {THREE.InstancedMesh} mesh Flare mesh. @param {number} slot Index. @param {number} x Centre X. @param {number} y Ground Y. @param {number} z Centre Z.
 * @param {number[]} r Four hashes in [0,1).
 * @returns {void}
 */
export function placeFlare(mesh, slot, x, y, z, r) {
  _tint.setHex(MATERIALS[MAT.EMBERWOOD].tint).multiplyScalar(0.62 + r[3] * 0.16);
  place(mesh, slot, x, y, z, r[0] * TAU, 0.9 + r[1] * 0.25, 0.9 + r[2] * 0.3, _tint);
}

/**
 * Lay one grass tuft on a moss top: jittered inside the cell, turned and sized by its hashes, tinted a little off the moss.
 * @param {THREE.InstancedMesh} mesh Grass mesh. @param {number} slot Index. @param {number} x Cell centre X. @param {number} y Top of the moss. @param {number} z Cell centre Z.
 * @param {number[]} r Four hashes in [0,1).
 * @returns {void}
 */
export function placeTuft(mesh, slot, x, y, z, r) {
  _tint.setHex(MATERIALS[MAT.MOSS].tint).offsetHSL((r[1] - 0.5) * 0.08, 0.05, 0.02 + (r[3] - 0.5) * 0.12);
  place(mesh, slot, x + (r[0] - 0.5) * 0.6, y, z + (r[1] - 0.5) * 0.6, r[2] * Math.PI, 0.75 + r[3] * 0.5, 0.42 + r[0] * 0.36, _tint);
}
