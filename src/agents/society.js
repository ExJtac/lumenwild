/**
 * @file The population: eighteen inhabitants, their bodies, and the tick that runs them.
 *
 * Brains run on a fixed 4 Hz accumulator rather than per frame. Decisions at 60 Hz
 * would cost fifteen times as much for behaviour nobody can perceive changing that
 * fast, and a fixed step keeps the simulation stable when the frame rate is not.
 * Bodies still pose every frame so movement stays smooth between brain ticks.
 *
 * @module agents/society
 */

import * as THREE from 'three';
import { PERSONAS, POPULATION_CAP } from './personas.js';
import { Agent } from './agent.js';
import { Body, disposeShared } from './body.js';
import { Settlement } from './settlement.js';
import { floorAt } from './pathfind.js';
import { EventLog } from '../systems/log.js';
import { DAY_SECONDS, TIME_SCALE } from '../core/constants.js';
import { trackAway } from './actionsSeek.js';

/** The pace of their life, re-exported so every rate in one place. @see constants.TIME_SCALE */
export { TIME_SCALE };

/** Brain ticks per second. @type {number} */
const TICK_HZ = 4;

export class Society {
  /**
   * @param {import('../world/world.js').World} world The world they live in.
   * @param {THREE.Scene} scene Scene to add bodies to.
   * @param {{x:number,y:number,z:number}} centre Settlement centre cell.
   */
  constructor(world, scene, centre) {
    this.world = world;
    this.scene = scene;
    this.settlement = new Settlement(world, centre);

    /** @type {Agent[]} */
    this.agents = [];
    /** @type {Map<string, Body>} */
    this.bodies = new Map();
    this.accumulator = 0;
    this.night = false;
    this.phase = 0;
    /** Wall-clock in-game seconds since the settlement was founded. @type {number} */
    this.elapsed = 0;
    /** @type {Array<{time:number,text:string}>} */
    this.chronicle = [];
    /** Everything that happens, structured. */
    this.log = new EventLog(() => this.elapsed, DAY_SECONDS);

    for (const persona of PERSONAS.slice(0, POPULATION_CAP)) {
      const spawn = this.spawnCell(persona);
      const agent = new Agent(persona, world, spawn);
      this.agents.push(agent);
      // No scene means a headless host: the people live without bodies.
      if (!scene) continue;
      const body = new Body(persona);
      body.group.position.copy(agent.position);
      scene.add(body.group);
      this.bodies.set(persona.id, body);
    }
  }

  /**
   * Scatter a spawn cell around the settlement centre, deterministic per persona.
   * @param {import('./personas.js').Persona} persona Who is spawning.
   * @returns {{x:number,y:number,z:number}} A standable cell.
   */
  spawnCell(persona) {
    const index = PERSONAS.indexOf(persona);
    const angle = (index / POPULATION_CAP) * Math.PI * 2;
    const dist = 5 + (index % 4) * 2.5;
    const x = Math.round(this.settlement.hearth.x + Math.cos(angle) * dist);
    const z = Math.round(this.settlement.hearth.z + Math.sin(angle) * dist);
    const y = floorAt(this.world, x, z, this.settlement.hearth.y);
    return y >= 0 ? { x, y, z } : { ...this.settlement.hearth };
  }

  /** @returns {Agent[]} The six council members. */
  get council() {
    return this.agents.filter((a) => a.council);
  }

  /**
   * Find an agent by id.
   * @param {string} id Agent id.
   * @returns {Agent|undefined} The agent.
   */
  byId(id) {
    return this.agents.find((a) => a.id === id);
  }

  /**
   * Count inhabitants within a radius of one agent.
   * @param {Agent} agent Centre of the query.
   * @param {number} radius Distance in cells.
   * @returns {number} How many others are close.
   */
  countNear(agent, radius) {
    let count = 0;
    const r2 = radius * radius;
    for (const other of this.agents) {
      if (other === agent) continue;
      if (other.position.distanceToSquared(agent.position) < r2) count += 1;
    }
    return count;
  }

  /**
   * Nearest other inhabitant within a radius.
   * @param {Agent} agent Centre of the query.
   * @param {number} radius Distance in cells.
   * @returns {Agent|null} The nearest other, or null.
   */
  nearestTo(agent, radius) {
    let best = null;
    let bestD = radius * radius;
    for (const other of this.agents) {
      if (other === agent) continue;
      const d = other.position.distanceToSquared(agent.position);
      if (d < bestD) { bestD = d; best = other; }
    }
    return best;
  }

  /**
   * Add a line to the settlement chronicle, which the UI shows as a feed.
   * @param {string} text What happened.
   * @returns {void}
   */
  record(text, kind = 'event', who = null) {
    this.chronicle.push({ time: this.elapsed, text });
    if (this.chronicle.length > 60) this.chronicle.shift();
    this.log.record(kind, who, text);
  }

  /**
   * Advance the simulation.
   * @param {number} dt Real frame delta in seconds.
   * @param {number} phase Sky phase, 0..1, where the convention comes from Sky.
   * @param {THREE.Vector3} [cameraPosition] For name-tag billboarding.
   * @returns {void}
   */
  update(dt, phase, cameraPosition) {
    const scaled = dt * TIME_SCALE;
    this.elapsed += scaled;
    this.phase = phase;
    // Sky phase 0 is midnight, 0.5 is noon — night is the half around 0.
    this.night = phase < 0.25 || phase > 0.75;

    this.settlement.now = this.elapsed;
    const ctx = { night: this.night, settlement: this.settlement, society: this };
    this.accumulator += scaled;
    // Brains tick TICK_HZ times per REAL second, whatever the time scale, so
    // movement stays smooth and decisions stay responsive.
    const step = TIME_SCALE / TICK_HZ;
    let guard = 0;
    while (this.accumulator >= step && guard < 8) {
      for (const agent of this.agents) agent.update(step, ctx);
      this.accumulator -= step;
      guard += 1;
    }
    // A long stall must not leave the accumulator holding hours of debt.
    if (guard >= 8) this.accumulator = 0;
    // Who has been away too long, and who is back.
    trackAway(this);

    for (const agent of this.agents) {
      const body = this.bodies.get(agent.id);
      if (body) body.update(agent, dt, cameraPosition);
    }
  }

  /**
   * Pose the bodies without simulating: for a viewer of a world that lives on
   * the host, where positions and states arrive over the wire.
   * @param {number} dt Real frame delta in seconds.
   * @param {THREE.Vector3} [cameraPosition] For name-tag billboarding.
   * @returns {void}
   */
  pose(dt, cameraPosition) {
    for (const agent of this.agents) {
      const body = this.bodies.get(agent.id);
      if (body) body.update(agent, dt, cameraPosition);
    }
  }

  /**
   * Mark one agent as the camera subject.
   * @param {string|null} id Agent id, or null to clear.
   * @returns {void}
   */
  setSubject(id) {
    for (const [key, body] of this.bodies) body.setSelected(key === id);
  }

  /**
   * Hand a body over to the Leader, or give it back to its own brain.
   * @param {string|null} id Agent id to possess, or null to release all.
   * @returns {void}
   */
  possess(id) {
    for (const agent of this.agents) {
      const wasPossessed = agent.possessed;
      agent.possessed = agent.id === id;
      if (agent.possessed && !wasPossessed) {
        agent.remember('The Leader took the reins.');
        this.record(`${agent.name} yields to the Leader.`);
      }
      if (!agent.possessed && wasPossessed) {
        agent.plan = null;
        agent.state = 'deciding';
        agent.remember('I have myself back.');
      }
    }
  }

  /**
   * Aggregate need pressure across the settlement, used to raise proposals.
   * @returns {Object<string, number>} Mean need values, 0..1.
   */
  pressure() {
    const totals = {};
    for (const agent of this.agents) {
      for (const [key, value] of Object.entries(agent.needs)) {
        if (typeof value !== 'number') continue;
        totals[key] = (totals[key] || 0) + value;
      }
    }
    for (const key of Object.keys(totals)) totals[key] /= this.agents.length;
    return totals;
  }

  /** @returns {Object} Serialisable state. */
  serialize() {
    return {
      elapsed: this.elapsed,
      settlement: this.settlement.serialize(),
      agents: this.agents.map((a) => a.serialize()),
      chronicle: this.chronicle.slice(-30),
      log: this.log.serialize(),
    };
  }

  /**
   * Restore saved society state.
   * @param {Object} raw Previously serialised state.
   * @returns {void}
   */
  restore(raw) {
    if (!raw || typeof raw !== 'object') return;
    if (typeof raw.elapsed === 'number') this.elapsed = raw.elapsed;
    if (raw.settlement) this.settlement.restore(raw.settlement);
    if (Array.isArray(raw.agents)) {
      for (const saved of raw.agents) {
        const agent = this.byId(saved && saved.id);
        if (agent) agent.restore(saved);
      }
    }
    if (Array.isArray(raw.chronicle)) this.chronicle = raw.chronicle.slice(-60);
    if (raw.log) this.log.restore(raw.log);
  }

  /**
   * Release every body and shared resource.
   * @returns {void}
   */
  dispose() {
    for (const body of this.bodies.values()) body.dispose();
    this.bodies.clear();
    this.agents.length = 0;
    disposeShared();
  }
}
