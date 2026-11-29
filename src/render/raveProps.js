/**
 * @file The rave's furniture and fire: DJ decks and speaker stacks on the
 * main stage, bottles along the bar, braziers that gout on the beat, smoke
 * machines at the stage front, puffs from the smokers by the hearth, and
 * the flame trails of the fire dancers. One additive `Points` pool carries
 * every particle; dead ones park far below the world. Nothing allocates
 * per frame.
 *
 * @module render/raveProps
 */

import * as THREE from 'three';
import { PALETTE } from './raveLights.js';
import { VERBS } from '../agents/rave.js';

/** Particles in the pool and bottles on the bar. */
export const POOL = 320, BOTTLES = 8;
/** Seconds between smoke-machine puffs, smoker puffs, fire-dancer flames; beats between brazier plumes. */
const MACHINE_EVERY = 0.25, SMOKER_EVERY = 0.6, FLAME_EVERY = 0.05, PLUME_BEATS = 4;

/**
 * A soft round sprite for the particles, blank where there is no canvas API.
 * @returns {THREE.Texture} The map.
 */
function puffTexture() {
  const canvas = typeof document !== 'undefined' ? document.createElement('canvas') : { width: 32, height: 32 };
  canvas.width = 32; canvas.height = 32;
  const ctx = typeof canvas.getContext === 'function' ? canvas.getContext('2d') : null;
  if (ctx && typeof ctx.createRadialGradient === 'function') {
    const g = ctx.createRadialGradient(16, 16, 0, 16, 16, 16);
    g.addColorStop(0, 'rgba(255,255,255,1)'); g.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = g; ctx.fillRect(0, 0, 32, 32);
  }
  return new THREE.CanvasTexture(canvas);
}

/** A fixed pool of additive particles that fade by darkening. */
class Pool {
  /** @param {THREE.Group} parent Where the points live. @param {THREE.Texture} map The sprite. */
  constructor(parent, map) {
    this.positions = new Float32Array(POOL * 3); this.colours = new Float32Array(POOL * 3); this.velocity = new Float32Array(POOL * 3);
    this.age = new Float32Array(POOL).fill(1); this.life = new Float32Array(POOL).fill(1); this.tint = new Float32Array(POOL * 3);
    for (let i = 0; i < POOL; i += 1) this.positions[i * 3 + 1] = -999;
    this.geometry = new THREE.BufferGeometry();
    this.geometry.setAttribute('position', new THREE.BufferAttribute(this.positions, 3));
    this.geometry.setAttribute('color', new THREE.BufferAttribute(this.colours, 3));
    this.material = new THREE.PointsMaterial({ size: 0.5, map, vertexColors: true, transparent: true, opacity: 1, depthWrite: false, blending: THREE.AdditiveBlending });
    this.points = new THREE.Points(this.geometry, this.material);
    this.points.frustumCulled = false;
    parent.add(this.points);
    this.next = 0; this.alive = 0;
  }

  /**
   * Light one particle.
   * @param {number} x @param {number} y @param {number} z Where. @param {number} vx @param {number} vy @param {number} vz Velocity.
   * @param {number} r @param {number} g @param {number} b Colour. @param {number} life Seconds.
   * @returns {void}
   */
  spawn(x, y, z, vx, vy, vz, r, g, b, life) {
    const i = this.next; this.next = (this.next + 1) % POOL;
    const p = i * 3;
    this.positions[p] = x; this.positions[p + 1] = y; this.positions[p + 2] = z;
    this.velocity[p] = vx; this.velocity[p + 1] = vy; this.velocity[p + 2] = vz;
    this.tint[p] = r; this.tint[p + 1] = g; this.tint[p + 2] = b;
    this.age[i] = 0; this.life[i] = life;
  }

  /** Advance every live particle. @param {number} dt Frame seconds. @param {number} alpha Fade. @returns {void} */
  update(dt, alpha) {
    this.alive = 0;
    for (let i = 0; i < POOL; i += 1) {
      if (this.age[i] >= this.life[i]) continue;
      this.age[i] += dt;
      const p = i * 3;
      if (this.age[i] >= this.life[i]) { this.positions[p + 1] = -999; continue; }
      this.alive += 1;
      const k = (1 - this.age[i] / this.life[i]) * alpha;
      this.positions[p] += this.velocity[p] * dt; this.positions[p + 1] += this.velocity[p + 1] * dt; this.positions[p + 2] += this.velocity[p + 2] * dt;
      this.colours[p] = this.tint[p] * k; this.colours[p + 1] = this.tint[p + 1] * k; this.colours[p + 2] = this.tint[p + 2] * k;
    }
    this.geometry.attributes.position.needsUpdate = true;
    this.geometry.attributes.color.needsUpdate = true;
  }

  /** Release GPU resources. @returns {void} */
  dispose() { this.geometry.dispose(); this.material.dispose(); }
}

export class RaveProps {
  /** @param {THREE.Scene} scene Where the furniture stands. */
  constructor(scene) {
    this.group = new THREE.Group();
    this.group.name = 'rave-props';
    this.group.visible = false;
    scene.add(this.group);
    this.map = puffTexture();
    this.pool = new Pool(this.group, this.map);
    this.dark = new THREE.MeshLambertMaterial({ color: 0x1a1a22 });
    this.discMats = [new THREE.MeshBasicMaterial({ color: PALETTE[1] }), new THREE.MeshBasicMaterial({ color: PALETTE[0] })];
    this.coneMat = new THREE.MeshBasicMaterial({ color: 0xff7a1a });
    this.bottleMat = new THREE.MeshBasicMaterial({ color: 0xffffff });
    this.geometries = [];
    this.discs = []; this.cones = []; this.braziers = []; this.machines = [];
    this.bottles = null; this.hearth = null; this.main = null;
    this.timers = { machine: 0, smoker: 0, flame: 0 }; this.beatsSeen = 0; this.armed = true;
    this.flames = 0; this.puffs = 0; this.confettiBursts = 0;
  }

  /** A geometry that will be disposed with the rest. @param {THREE.BufferGeometry} g The geometry. @returns {THREE.BufferGeometry} The same. */
  keep(g) { this.geometries.push(g); return g; }

  /**
   * Build the furniture for the placed stages, the bar and the hearth.
   * @param {Array<Object>} stages Placed stages (see RaveLights.place).
   * @param {{x: number, y: number, z: number, length: number}} bar The bar counter's centre and length.
   * @param {{x: number, y: number, z: number}} hearth The hearth.
   * @returns {void}
   */
  place(stages, bar, hearth) {
    this.clear();
    this.hearth = hearth;
    const main = stages.find((s) => s.main) || stages[0];
    this.main = main;
    if (main) {
      const t = main.top, toFloor = Math.sign(main.floor.z - t.z) || -1;
      const decks = new THREE.Mesh(this.keep(new THREE.BoxGeometry(1.3, 0.3, 0.6)), this.dark);
      decks.position.set(t.x, t.y + 0.15, t.z);
      this.group.add(decks);
      for (let i = 0; i < 2; i += 1) {
        const disc = new THREE.Mesh(this.keep(new THREE.CylinderGeometry(0.22, 0.22, 0.04, 12)), this.discMats[i]);
        disc.position.set(t.x + (i ? 0.35 : -0.35), t.y + 0.32, t.z);
        this.group.add(disc); this.discs.push(disc);
      }
      const half = main.size / 2 - 0.4;
      for (const [sx, sz] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) {
        const stack = new THREE.Mesh(this.keep(new THREE.BoxGeometry(0.7, 1.6, 0.6)), this.dark);
        stack.position.set(t.x + sx * half, t.y + 0.8, t.z + sz * half);
        this.group.add(stack);
        const cone = new THREE.Mesh(this.keep(new THREE.CircleGeometry(0.22, 10)), this.coneMat);
        cone.position.set(t.x + sx * half, t.y + 0.9, t.z + sz * half + toFloor * 0.31);
        cone.rotation.y = toFloor > 0 ? 0 : Math.PI;
        this.group.add(cone); this.cones.push(cone);
      }
      const front = t.z + toFloor * (main.size / 2 + 1);
      for (const sx of [-1, 1]) {
        const x = t.x + sx * (main.size / 2 + 0.5), y = main.floor.y;
        const brazier = new THREE.Mesh(this.keep(new THREE.CylinderGeometry(0.3, 0.22, 0.8, 8)), this.dark);
        brazier.position.set(x, y + 0.4, front);
        this.group.add(brazier); this.braziers.push({ x, y: y + 0.9, z: front });
        this.machines.push({ x: t.x + sx * (main.size / 2 - 0.6), y: main.floor.y + 0.2, z: front });
      }
    }
    if (bar) {
      this.bottles = new THREE.InstancedMesh(this.keep(new THREE.CylinderGeometry(0.06, 0.06, 0.3, 6)), this.bottleMat, BOTTLES);
      const m = new THREE.Matrix4(), c = new THREE.Color();
      for (let i = 0; i < BOTTLES; i += 1) {
        m.makeTranslation(bar.x - bar.length / 2 + 0.2 + (i / (BOTTLES - 1)) * (bar.length - 0.4), bar.y + 1.15, bar.z + (i % 2 ? 0.15 : -0.15));
        this.bottles.setMatrixAt(i, m); this.bottles.setColorAt(i, c.set(PALETTE[i % PALETTE.length]));
      }
      this.group.add(this.bottles);
    }
  }

  /**
   * One frame: spin, pulse, gout and smoke.
   * @param {number} dt Frame seconds. @param {number} beat Pulse 0..1. @param {number} t Seconds. @param {number} alpha Fade 0..1.
   * @param {Array<Object>} agents The people, for smokers and fire dancers.
   * @returns {void}
   */
  update(dt, beat, t, alpha, agents) {
    this.group.visible = alpha > 0.001;
    if (!this.group.visible) return;
    for (const d of this.discs) d.rotation.y += dt * 4;
    for (const c of this.cones) c.scale.setScalar(1 + beat * 0.35);
    this.pool.material.opacity = alpha;
    for (const k in this.timers) this.timers[k] -= dt;
    if (this.timers.machine <= 0) {
      this.timers.machine = MACHINE_EVERY;
      for (const m of this.machines) { this.pool.spawn(m.x, m.y, m.z, (Math.random() - 0.5) * 0.6, 0.5, (Math.random() - 0.5) * 0.6, 0.28, 0.28, 0.32, 2.5); this.puffs += 1; }
    }
    if (beat > 0.92 && this.armed) { this.armed = false; this.beatsSeen += 1; if (this.beatsSeen % PLUME_BEATS === 0) this.plume(); }
    if (beat < 0.5) this.armed = true;
    const smoke = this.timers.smoker <= 0, flame = this.timers.flame <= 0;
    if (smoke) this.timers.smoker = SMOKER_EVERY;
    if (flame) this.timers.flame = FLAME_EVERY;
    for (const a of agents) {
      if (a.verb === VERBS.SMOKE && smoke) { this.pool.spawn(a.position.x, a.position.y + 1.6, a.position.z, (Math.random() - 0.5) * 0.2, 0.35, (Math.random() - 0.5) * 0.2, 0.22, 0.22, 0.25, 1.8); this.puffs += 1; }
      else if (a.verb === VERBS.FIRE && flame) {
        for (let h = 0; h < 2; h += 1) {
          const ang = t * 7 + h * Math.PI, f = a.facing;
          const ox = Math.cos(ang) * 0.9, oy = 1.2 + Math.sin(ang) * 0.55;
          this.pool.spawn(a.position.x + ox * Math.cos(f), a.position.y + oy, a.position.z - ox * Math.sin(f), (Math.random() - 0.5) * 0.4, 0.8, (Math.random() - 0.5) * 0.4, 1, 0.45 + Math.random() * 0.3, 0.05, 0.35);
          this.flames += 1;
        }
      }
    }
    this.pool.update(dt, alpha);
  }

  /**
   * Confetti from above a floor: a bright burst that drifts down and fades.
   * @param {{x: number, y: number, z: number, radius?: number}} floor Where it falls.
   * @returns {void}
   */
  confetti(floor) {
    if (!floor) return;
    this.confettiBursts += 1;
    const r = floor.radius || 3;
    for (let i = 0; i < 60; i += 1) {
      const c = new THREE.Color(PALETTE[i % PALETTE.length]);
      this.pool.spawn(floor.x + (Math.random() - 0.5) * r * 1.6, floor.y + 5 + Math.random() * 1.5, floor.z + (Math.random() - 0.5) * r * 1.6, (Math.random() - 0.5) * 1.2, -0.9 - Math.random() * 0.8, (Math.random() - 0.5) * 1.2, c.r, c.g, c.b, 2.5 + Math.random());
    }
  }

  /** The braziers gout. @returns {void} */
  plume() {
    for (const b of this.braziers) for (let i = 0; i < 14; i += 1) { this.pool.spawn(b.x + (Math.random() - 0.5) * 0.3, b.y, b.z + (Math.random() - 0.5) * 0.3, (Math.random() - 0.5) * 0.8, 3 + Math.random() * 2.5, (Math.random() - 0.5) * 0.8, 1, 0.4 + Math.random() * 0.4, 0.05, 0.6); this.flames += 1; }
  }

  /** Take the furniture down; the pool and shared materials stay. @returns {void} */
  clear() {
    for (const g of this.geometries) g.dispose();
    this.geometries = [];
    for (const child of [...this.group.children]) if (child !== this.pool.points) this.group.remove(child);
    this.discs = []; this.cones = []; this.braziers = []; this.machines = []; this.bottles = null; this.main = null;
  }

  /** Release everything. @returns {void} */
  dispose() {
    this.clear();
    this.pool.dispose();
    if (this.group.parent) this.group.parent.remove(this.group);
    this.map.dispose(); this.dark.dispose(); this.coneMat.dispose(); this.bottleMat.dispose();
    for (const m of this.discMats) m.dispose();
  }
}
