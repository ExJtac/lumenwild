/**
 * @file One autonomous inhabitant of the Lumenwild.
 *
 * An agent owns its needs, its opinions, a short memory of what happened to it,
 * and a plan it is currently executing. It re-decides only when its plan ends or
 * a need turns urgent, which keeps eighteen of them affordable: the expensive
 * part (pathfinding) happens once per plan, not once per frame.
 *
 * Movement deliberately does not use the player's swept-AABB physics. Agents
 * follow a surface path and snap to the walkable floor, which is both far cheaper
 * and immune to the tunnelling and wedging cases a full physics body hits when
 * nobody is watching it.
 *
 * @module agents/agent
 */

import * as THREE from 'three';
import { makeNeeds, decayProfile, decayNeeds, dominantNeed, moodLabel, needsAsAxes, URGENT, CRITICAL } from './needs.js';
import { restStep } from './rest.js';
import { chooseAction, FIXES } from './actions.js';
import { findPath } from './pathfind.js';
import { makeAffect, updateAffect, spark, feeling } from './affect.js';
import { duringThought, recordDecision, muse, recordFinish } from './thoughts.js';
import { serializeAgent, restoreAgent, MEMORY_LIMIT } from './agentState.js';
import { travelStep, stepBody } from './locomotion.js';
import { makeGear, gearedProfile, wearGear } from './gear.js';

/** In-game seconds a fresh decision holds against an urgent need. @type {number} */
const INTERRUPT_GRACE = 12;

export class Agent {
  /**
   * @param {import('./personas.js').Persona} persona Who they are.
   * @param {import('../world/world.js').World} world World they inhabit.
   * @param {{x:number,y:number,z:number}} spawn Starting cell.
   */
  constructor(persona, world, spawn) {
    this.persona = persona;
    this.id = persona.id;
    this.name = persona.name;
    this.role = persona.role;
    this.traits = persona.traits;
    this.council = persona.council;
    this.world = world;

    this.needs = makeNeeds(persona.traits);
    this.profile = decayProfile(persona.traits);
    this.position = new THREE.Vector3(spawn.x + 0.5, spawn.y, spawn.z + 0.5);
    this.facing = 0;
    this.velocityY = 0;

    /** @type {Array<{x:number,y:number,z:number}>} */
    this.path = [];
    /** @type {import('./actions.js').Plan|null} */
    this.plan = null;
    this.lastAction = null;
    this.dwellLeft = 0;
    this.state = 'deciding';
    this.verb = 'arriving';

    /** Opinions of other agents, -1..1, lazily populated. @type {Object<string, number>} */
    this.opinions = {};
    /** Opinion of the Leader, 0..1. Starts respectful but unearned. @type {number} */
    this.opinionOfLeader = 0.5 + (persona.traits.deference - 0.5) * 0.3;
    /** What they have contributed, by resource. @type {Object<string, number>} */
    this.contribution = {};
    /** @type {string[]} */
    this.journal = [];
    /** Set when the Leader is currently possessing this body. @type {boolean} */
    this.possessed = false;
    /** How they feel. @type {Object<string, number>} */
    this.affect = makeAffect();
    /** The reasoning behind the current plan, for the UI. @type {string} */
    this.think = '';
    this.midThought = false;
    this.museTimer = 20 + (persona.id.charCodeAt(0) % 40);
    /** In-game time of the last decision, so an urgent need cannot re-decide every tick. */
    this.decidedAt = -1e9;
    /** What they are carrying back to the store, if anything. @type {{key:string,amount:number}|null} */
    this.carrying = null;
    /** Written by the mind: what they lean toward next, and until when. @type {{action:string,until:number}|null} */
    this.intent = null;
    /** Notes they have written about others. @type {Array<{about:string,text:string,t:number}>} */
    this.notes = [];
    /** The last thing the Leader said to them, and when. */
    this.leaderSaid = '';
    this.lastLeaderContact = -1e9;
    this.mindThought = '';
    /** Tools held and garments worn; see gear.js. */ this.gear = makeGear();
    /** Bodily health, 0.05..1; see health.js. @type {number} */ this.health = 1;
  }

  /** @returns {string} A word for how they feel right now. */
  get feeling() { return feeling(this); }

  /** @returns {string} A short mood word for the roster. */
  get mood() { return moodLabel(this.needs); }

  /** @returns {Object<string, number>} Needs projected onto council voting axes. */
  get axes() { return needsAsAxes(this.needs); }

  /** @returns {{key:string,value:number,urgency:number}} The need pressing hardest. */
  get pressing() { return dominantNeed(this.needs); }

  /**
   * A lightweight view of this agent for the voting model, which must not reach
   * into simulation state directly.
   * @returns {Object} Voter view.
   */
  voterView() {
    return {
      id: this.id, name: this.name, role: this.role, traits: this.traits,
      needs: this.axes, opinionOfLeader: this.opinionOfLeader,
    };
  }

  /**
   * Record a resource contribution.
   * @param {string} key Resource key.
   * @param {number} amount How much.
   * @returns {void}
   */
  credit(key, amount) {
    this.contribution[key] = (this.contribution[key] || 0) + amount;
  }

  /**
   * Warm or cool this agent's opinion of another.
   * @param {Agent} other The other inhabitant.
   * @param {number} delta Signed change.
   * @returns {void}
   */
  bond(other, delta) {
    if (!other || other === this) return;
    const current = this.opinions[other.id] === undefined ? 0 : this.opinions[other.id];
    this.opinions[other.id] = Math.max(-1, Math.min(1, current + delta));
  }

  /**
   * Shift how this agent regards the Leader.
   * @param {number} delta Signed change.
   * @returns {void}
   */
  regardLeader(delta) {
    this.opinionOfLeader = Math.max(0, Math.min(1, this.opinionOfLeader + delta));
  }

  /**
   * Append to the agent's short memory.
   * @param {string} line What happened, from their point of view.
   * @returns {void}
   */
  remember(line) {
    this.journal.push(line);
    if (this.journal.length > MEMORY_LIMIT) this.journal.shift();
  }

  /**
   * Advance the agent. Called at the society tick rate, not per frame.
   * @param {number} dt Elapsed in-game seconds.
   * @param {Object} ctx Sim context: { night, settlement, society }.
   * @returns {void}
   */
  update(dt, ctx) {
    const sheltered = ctx.settlement.shelters(this.position);
    const nearOthers = ctx.society.countNear(this, 6);
    const resting = Boolean(this.plan && this.state === 'acting' && (this.plan.action === 'rest' || this.plan.action === 'relax'));
    decayNeeds(this.needs, gearedProfile(this, ctx.night), dt, {
      night: ctx.night,
      sheltered,
      nearOthers: this.plan && (this.plan.action === 'socialise' || this.plan.action === 'relax') ? nearOthers : 0,
      working: Boolean(this.plan && this.plan.working && this.state === 'acting'),
      resting,
    });
    if (resting) restStep(this, dt, ctx);
    wearGear(this, dt, ctx);
    updateAffect(this, dt, ctx);

    // The Leader is driving this body; the brain stands down but needs still run.
    if (this.possessed) {
      this.state = 'possessed';
      this.verb = 'under the Leader’s hand';
      return;
    }

    this.museTimer -= dt;
    if (this.museTimer <= 0) {
      this.museTimer = 60 + (this.traits.curiosity + this.traits.volatility) * 40;
      muse(this, ctx);
    }
    if (!this.plan || this.interrupted(ctx.society.elapsed)) this.decide(ctx);
    if (!this.plan) return;

    if (this.state === 'travelling') this.travel(dt);
    else if (this.state === 'acting') {
      this.dwellLeft -= dt;
      if (!this.midThought && this.plan && this.dwellLeft < this.plan.dwell * 0.5) {
        this.midThought = true;
        ctx.society.log.thought(this, duringThought(this), 'during');
      }
      if (this.dwellLeft <= 0) this.finish(ctx);
    }
  }

  /**
   * True when a need has become urgent enough to abandon the current plan.
   * @param {number} now In-game seconds.
   * @returns {boolean} Whether to re-decide now.
   */
  interrupted(now) {
    if (!this.plan) return true;
    // Having just decided with the need already urgent, stand by it a while.
    if (now - this.decidedAt < INTERRUPT_GRACE) return false;
    const { value } = this.pressing;
    if (value > URGENT) return false;
    // Already addressing it; sleep breaks only for hunger or thirst past the critical line.
    const serving = this.plan.action;
    const fix = FIXES[this.pressing.key];
    if (serving === 'rest') return this.pressing.key !== 'energy' && value < CRITICAL;
    return serving !== fix;
  }

  /**
   * Choose a new action and path to it.
   * @param {Object} ctx Sim context.
   * @returns {void}
   */
  decide(ctx) {
    const { action, ranked } = chooseAction(this, ctx);
    this.decidedAt = ctx.society.elapsed;
    const plan = action.begin(this, ctx);
    this.plan = plan;
    this.lastAction = plan.action;
    this.verb = plan.verb;
    this.midThought = false;
    recordDecision(this, ranked, plan, ctx);

    const cell = { x: Math.floor(this.position.x), y: Math.round(this.position.y), z: Math.floor(this.position.z) };
    if (plan.destination) {
      this.path = findPath(this.world, cell, plan.destination, { maxNodes: 900, tolerance: 1 });
      this.state = this.path.length ? 'travelling' : 'acting';
    } else {
      this.path = [];
      this.state = 'acting';
    }
    if (this.state === 'acting') this.dwellLeft = plan.dwell;
  }

  /**
   * Walk one step along the current path.
   * @param {number} dt Elapsed in-game seconds.
   * @returns {void}
   */
  travel(dt) {
    travelStep(this, dt);
  }

  /**
   * Move this body directly, used when the Leader is possessing it. Refuses a
   * step into a solid cell rather than resolving a collision (see locomotion.js).
   * @param {number} dx Step along X in cells.
   * @param {number} dz Step along Z in cells.
   * @returns {void}
   */
  stepBy(dx, dz) {
    stepBody(this, dx, dz);
  }

  /**
   * Complete the current plan and apply its effect.
   * @param {Object} ctx Sim context.
   * @returns {void}
   */
  finish(ctx) {
    const plan = this.plan;
    this.plan = null;
    this.state = 'deciding';
    if (plan && typeof plan.complete === 'function') {
      try {
        plan.complete(this, ctx, plan);
      } catch {
        // A completion hook must never take the settlement down with it.
      }
    }
    if (plan) {
      if (plan.working) spark(this, plan.action === 'build' ? 0.18 : 0.08);
      recordFinish(this, plan, ctx);
    }
  }

  /** @returns {Object} Serialisable state. */
  serialize() { return serializeAgent(this); }

  /**
   * Restore saved state onto this agent.
   * @param {Object} raw Previously serialised state.
   * @returns {void}
   */
  restore(raw) { restoreAgent(this, raw); }
}
