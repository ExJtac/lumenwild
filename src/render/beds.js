/**
 * @file Where they sleep, and that they are sleeping.
 *
 * Two things the stream was missing. First, beds: every interior cell of a
 * standing home that `bedFor` can hand out gets a pallet, instanced three
 * ways so a dozen of them cost three draw calls. They are furniture, so
 * they stand all day. Second, the z's: a slow stream of pale glyphs rising
 * over anyone actually asleep, from one pooled `Points` cloud, so a valley
 * full of sleepers costs a single draw call and no allocation per frame.
 *
 * Ground comes from `solidTop`, never from `topOf` — a water surface, a
 * tree crown and an unstreamed column all read as solid there, which is how
 * furniture ends up under the map.
 *
 * @module render/beds
 */

import * as THREE from 'three';
import { HOMES, interiorOf, asleep } from '../agents/rest.js';
import { BLUEPRINTS } from '../agents/blueprints.js';
import { solidTop } from '../world/places.js';
import { SEA_LEVEL, isSolid } from '../core/constants.js';
import { makeBedParts, zTexture, BED_CAP, FRAME, BLANKET, PILLOW } from './bedShapes.js';

/** Z glyphs alive at once across the whole valley. @type {number} */
export const Z_POOL = 40;
/** Seconds between one sleeper's z's, and how long each one lives. */
export const Z_EVERY_MIN = 1.2, Z_EVERY_MAX = 2, Z_LIFE = 3;
/** How far a z rises over its life, and how far it may drift sideways. */
export const Z_RISE = 1.2, Z_DRIFT = 0.16;
/** Cells beyond which a sleeper's z's are not drawn. @type {number} */
export const Z_REACH = 40;
/** Cells a bed may sit from the hearth's own ground before it is refused. @type {number} */
export const SANE_DROP = 6;
/** Real seconds between attempts to re-place beds whose ground was a guess. @type {number} */
export const REPLACE_EVERY = 2;

const _obj = new THREE.Object3D();

/** A steady 0..1 from an id, so two sleepers never breathe in unison. @returns {number} */
function hashUnit(id) {
  let h = 2166136261;
  const s = String(id);
  for (let i = 0; i < s.length; i += 1) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  return (h >>> 0) / 4294967296;
}

/** A fixed ring of additive glyphs that fade by darkening. */
class ZPool {
  /** @param {THREE.Group} parent Where the cloud lives. @param {THREE.Texture} map The glyph. */
  constructor(parent, map) {
    this.positions = new Float32Array(Z_POOL * 3);
    this.colours = new Float32Array(Z_POOL * 3);
    this.drift = new Float32Array(Z_POOL * 2);
    this.age = new Float32Array(Z_POOL).fill(Z_LIFE);
    for (let i = 0; i < Z_POOL; i += 1) this.positions[i * 3 + 1] = -999;
    this.geometry = new THREE.BufferGeometry();
    this.geometry.setAttribute('position', new THREE.BufferAttribute(this.positions, 3));
    this.geometry.setAttribute('color', new THREE.BufferAttribute(this.colours, 3));
    this.material = new THREE.PointsMaterial({
      size: 0.6, map, vertexColors: true, transparent: true, depthTest: true, depthWrite: false,
      blending: THREE.AdditiveBlending, sizeAttenuation: true,
    });
    this.points = new THREE.Points(this.geometry, this.material);
    this.points.frustumCulled = false;
    this.points.name = 'sleep:z';
    parent.add(this.points);
    this.next = 0;
    this.alive = 0;
    this.spawned = 0;
  }

  /**
   * Let one z go.
   * @param {number} x @param {number} y @param {number} z Where it starts.
   * @param {number} seed A steady 0..1 for its drift.
   * @returns {void}
   */
  spawn(x, y, z, seed) {
    const i = this.next;
    this.next = (this.next + 1) % Z_POOL;
    this.positions[i * 3] = x; this.positions[i * 3 + 1] = y; this.positions[i * 3 + 2] = z;
    this.drift[i * 2] = (seed - 0.5) * Z_DRIFT;
    this.drift[i * 2 + 1] = (hashUnit(seed + 7) - 0.5) * Z_DRIFT;
    this.age[i] = 0;
    this.spawned += 1;
  }

  /**
   * Rise and fade.
   * @param {number} dt Frame seconds.
   * @returns {void}
   */
  update(dt) {
    let alive = 0;
    for (let i = 0; i < Z_POOL; i += 1) {
      if (this.age[i] >= Z_LIFE) {
        if (this.positions[i * 3 + 1] !== -999) {
          this.positions[i * 3 + 1] = -999;
          this.colours[i * 3] = 0; this.colours[i * 3 + 1] = 0; this.colours[i * 3 + 2] = 0;
        }
        continue;
      }
      this.age[i] += dt;
      const t = Math.min(1, this.age[i] / Z_LIFE);
      this.positions[i * 3] += this.drift[i * 2] * dt;
      this.positions[i * 3 + 1] += (Z_RISE / Z_LIFE) * dt;
      this.positions[i * 3 + 2] += this.drift[i * 2 + 1] * dt;
      // In for a quarter of its life, out for the rest.
      const fade = t < 0.25 ? t / 0.25 : 1 - (t - 0.25) / 0.75;
      this.colours[i * 3] = fade * 0.92; this.colours[i * 3 + 1] = fade * 0.96; this.colours[i * 3 + 2] = fade;
      alive += 1;
    }
    this.alive = alive;
    this.geometry.attributes.position.needsUpdate = true;
    this.geometry.attributes.color.needsUpdate = true;
  }

  /** Free the cloud. @returns {void} */
  dispose() {
    if (this.points.parent) this.points.parent.remove(this.points);
    this.geometry.dispose();
    if (this.material.map) this.material.map.dispose();
    this.material.dispose();
  }
}

/**
 * Stand the beds up and watch for sleepers.
 * @param {Object} deps Live objects.
 * @param {import('three').Scene} deps.scene The scene.
 * @param {import('../world/world.js').World} deps.world The world.
 * @param {import('../agents/society.js').Society} deps.society The people.
 * @returns {Object} Handle: `update`, `dispose`, `beds`, `sleepers`, `parts`, `pool`, `cells`, `guessed`.
 */
export function installBeds({ scene, world, society }) {
  const group = new THREE.Group();
  group.name = 'beds';
  scene.add(group);
  const parts = makeBedParts(BED_CAP);
  for (const mesh of parts.all) group.add(mesh);
  const pool = new ZPool(group, zTexture());

  /** Cells a bed stands on, in the order `bedFor` hands them out. @type {Array<Object>} */
  let cells = [];
  let signature = null, guessed = false, replaceAt = -Infinity, clock = 0, sleepers = 0;
  /** When each sleeper's next z is due. @type {Map<string, number>} */
  const due = new Map();

  /** @returns {string} A cheap fingerprint of which homes stand. */
  const builtSignature = () => HOMES.filter((id) => society.settlement.built.has(id)).join(',');

  /**
   * The cell a bed rests on, and whether the world really said so.
   * @param {number} x World X. @param {number} z World Z.
   * @returns {{y: number, real: boolean}} The floor the bed sits on.
   */
  function groundOf(x, z) {
    const hearth = society.settlement.hearth;
    const y = solidTop(world, x, z, hearth.y + 8, hearth.y - 1);
    const real = isSolid(world.getBlock(Math.floor(x), y, Math.floor(z)));
    return { y, real };
  }

  /** Lay out a bed on every interior cell of every standing home. @returns {void} */
  function place() {
    const settlement = society.settlement;
    const hearth = settlement.hearth;
    cells = [];
    guessed = false;
    for (const id of HOMES) {
      if (!settlement.built.has(id)) continue;
      const bp = BLUEPRINTS.find((b) => b.id === id);
      if (!bp) continue;
      const interior = interiorOf(bp, hearth);
      if (!interior.length) continue;
      // A bed lies along the room's longer axis.
      const xs = interior.map((c) => c.x), zs = interior.map((c) => c.z);
      const wide = Math.max(...xs) - Math.min(...xs) >= Math.max(...zs) - Math.min(...zs);
      for (const cell of interior) {
        if (cells.length >= BED_CAP) break;
        const { y, real } = groundOf(cell.x, cell.z);
        const floor = y + 1;
        if (floor < SEA_LEVEL || Math.abs(floor - hearth.y) > SANE_DROP) continue;
        if (!real) guessed = true;
        cells.push({ x: cell.x + 0.5, y: floor, z: cell.z + 0.5, yaw: wide ? 0 : Math.PI / 2, home: id });
      }
    }
    write();
  }

  /** Push the laid-out beds into the instanced meshes. @returns {void} */
  function write() {
    const n = cells.length;
    for (const [k, mesh] of parts.all.entries()) {
      const box = k === 0 ? FRAME : k === 1 ? BLANKET : PILLOW;
      for (let i = 0; i < n; i += 1) {
        const c = cells[i];
        _obj.position.set(c.x + (k === 2 ? Math.cos(c.yaw) * PILLOW.x : 0), c.y + box.y, c.z - (k === 2 ? Math.sin(c.yaw) * PILLOW.x : 0));
        _obj.rotation.set(0, c.yaw, 0);
        _obj.scale.set(1, 1, 1);
        _obj.updateMatrix();
        mesh.setMatrixAt(i, _obj.matrix);
      }
      mesh.count = n;
      mesh.visible = n > 0;
      mesh.instanceMatrix.needsUpdate = true;
    }
  }

  return {
    parts, pool, group,
    /** @returns {number} Beds standing. */
    get beds() { return cells.length; },
    /** @returns {number} How many are asleep right now. */
    get sleepers() { return sleepers; },
    /** @returns {boolean} Whether any bed's ground was a guess. */
    get guessed() { return guessed; },
    /** @returns {Array<Object>} The cells beds stand on. */
    get cells() { return cells; },
    /**
     * One frame: keep the beds right, and let the sleepers breathe.
     * @param {number} dt Frame seconds.
     * @param {import('three').Camera} [camera] The lens, for earshot.
     * @param {number} [phase] Sky phase; beds stand whatever it says.
     * @returns {void}
     */
    update(dt, camera, phase) {
      clock += dt;
      const sig = builtSignature();
      if (sig !== signature) { signature = sig; place(); replaceAt = clock + REPLACE_EVERY; }
      else if (guessed && clock >= replaceAt) { place(); replaceAt = clock + REPLACE_EVERY; }

      sleepers = 0;
      for (const agent of society.agents) {
        if (!asleep(agent)) { due.delete(agent.id); continue; }
        sleepers += 1;
        const body = society.bodies.get(agent.id);
        if (body && body.group && body.group.visible === false) continue;
        if (camera && camera.position && agent.position.distanceTo(camera.position) > Z_REACH) continue;
        const seed = hashUnit(agent.id);
        const at = due.get(agent.id);
        if (at === undefined) { due.set(agent.id, clock + seed * Z_EVERY_MAX); continue; }
        if (clock < at) continue;
        due.set(agent.id, clock + Z_EVERY_MIN + seed * (Z_EVERY_MAX - Z_EVERY_MIN));
        pool.spawn(agent.position.x + (seed - 0.5) * 0.3, agent.position.y + 0.9, agent.position.z + (seed - 0.5) * 0.3, seed);
      }
      pool.update(dt);
    },
    /** Take the furniture and the glyphs away. @returns {void} */
    dispose() {
      pool.dispose();
      for (const mesh of parts.all) if (mesh.parent) mesh.parent.remove(mesh);
      for (const geometry of parts.geometries) geometry.dispose();
      for (const material of parts.materials) material.dispose();
      if (group.parent) group.parent.remove(group);
      cells = [];
      due.clear();
    },
  };
}
