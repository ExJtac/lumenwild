/**
 * @file Chips and sparks at the cell someone is working.
 *
 * One `Points` object for the whole settlement, a fixed pool, no allocation per
 * frame: dead particles are parked far below the world. Colour comes from the
 * material being struck, so quarry dust reads pale and lumen sparks read blue.
 *
 * @module render/workFx
 */

import * as THREE from 'three';
import { MATERIALS } from '../core/constants.js';

/** Particles in the pool. @type {number} */
const POOL = 240;
/** Seconds a particle lives. @type {number} */
const LIFE = 0.7;
/** Seconds between bursts per working agent. @type {number} */
const BURST_EVERY = 0.45;
/** Particles per burst. @type {number} */
const BURST = 5;

const _colour = new THREE.Color();

export class WorkFx {
  /**
   * @param {THREE.Scene} scene Scene to draw into.
   */
  constructor(scene) {
    this.positions = new Float32Array(POOL * 3);
    this.colours = new Float32Array(POOL * 3);
    this.velocity = new Float32Array(POOL * 3);
    this.age = new Float32Array(POOL).fill(LIFE);
    for (let i = 0; i < POOL; i += 1) this.positions[i * 3 + 1] = -999;

    this.geometry = new THREE.BufferGeometry();
    this.geometry.setAttribute('position', new THREE.BufferAttribute(this.positions, 3));
    this.geometry.setAttribute('color', new THREE.BufferAttribute(this.colours, 3));
    this.material = new THREE.PointsMaterial({ size: 0.16, vertexColors: true, transparent: true, opacity: 0.9, depthWrite: false });
    this.points = new THREE.Points(this.geometry, this.material);
    this.points.frustumCulled = false;
    scene.add(this.points);

    this.next = 0;
    /** @type {Map<string, number>} */
    this.timers = new Map();
  }

  /**
   * Emit a burst at a cell.
   * @param {{x:number,y:number,z:number}} cell The cell being struck.
   * @param {number} materialId What it is made of.
   * @returns {void}
   */
  burst(cell, materialId) {
    const spec = MATERIALS[materialId];
    _colour.set(spec && spec.tint !== undefined ? spec.tint : 0xd8d2c4);
    for (let n = 0; n < BURST; n += 1) {
      const i = this.next;
      this.next = (this.next + 1) % POOL;
      const p = i * 3;
      this.positions[p] = cell.x + 0.5 + (Math.random() - 0.5) * 0.6;
      this.positions[p + 1] = cell.y + 0.6 + Math.random() * 0.4;
      this.positions[p + 2] = cell.z + 0.5 + (Math.random() - 0.5) * 0.6;
      this.velocity[p] = (Math.random() - 0.5) * 1.6;
      this.velocity[p + 1] = 1.2 + Math.random() * 1.4;
      this.velocity[p + 2] = (Math.random() - 0.5) * 1.6;
      this.colours[p] = _colour.r;
      this.colours[p + 1] = _colour.g;
      this.colours[p + 2] = _colour.b;
      this.age[i] = 0;
    }
  }

  /**
   * Advance particles and burst for every agent mid-task at a real cell.
   * @param {number} dt Frame delta in seconds.
   * @param {import('../agents/society.js').Society} society The population.
   * @returns {void}
   */
  update(dt, society) {
    for (const agent of society.agents) {
      const plan = agent.plan;
      const working = agent.state === 'acting' && plan && plan.working && plan.cell;
      if (!working) { this.timers.delete(agent.id); continue; }
      const t = (this.timers.get(agent.id) || 0) - dt;
      if (t > 0) { this.timers.set(agent.id, t); continue; }
      this.timers.set(agent.id, BURST_EVERY);
      this.burst(plan.cell, plan.cellMaterial !== undefined ? plan.cellMaterial : society.world.getBlock(plan.cell.x, plan.cell.y, plan.cell.z));
    }

    for (let i = 0; i < POOL; i += 1) {
      if (this.age[i] >= LIFE) continue;
      this.age[i] += dt;
      const p = i * 3;
      if (this.age[i] >= LIFE) { this.positions[p + 1] = -999; continue; }
      this.velocity[p + 1] -= 6 * dt;
      this.positions[p] += this.velocity[p] * dt;
      this.positions[p + 1] += this.velocity[p + 1] * dt;
      this.positions[p + 2] += this.velocity[p + 2] * dt;
    }
    this.geometry.attributes.position.needsUpdate = true;
    this.geometry.attributes.color.needsUpdate = true;
  }

  /** Release GPU resources. @returns {void} */
  dispose() {
    if (this.points.parent) this.points.parent.remove(this.points);
    this.geometry.dispose();
    this.material.dispose();
  }
}
