/**
 * @file Law and dissent.
 *
 * Grievance is not a script. Each inhabitant carries a dissent figure that
 * follows their resentment, how little they think of the Leader, how often
 * they remember being overruled, and how hungry they are; it falls again when
 * they are treated fairly. When it runs high in someone volatile and gritty,
 * and the settlement is not still cooling from the last trial, they may put a
 * torch to a lodge or the hall. Whoever sees it accuses them. The council
 * tries them — jail, exile or pardon — and the Leader may pardon anyone at any
 * time, which is the one prerogative that never goes to a vote.
 *
 * @module council/law
 */

import { BLUEPRINTS } from '../agents/blueprints.js';
import { BURNABLE } from '../world/fire.js';
import { trialTemplate, applyVerdict, releaseFrom, TRIAL_PREFIX } from './verdict.js';
import { serializeLaw, restoreLaw, jailSpotFor, doorstepFor, ACCUSATIONS_KEPT } from './lawState.js';

/** Dissent above which sabotage becomes possible. @type {number} */
export const DISSENT_TRIGGER = 0.75;
/** Volatility and grit floors for someone to actually act. */
const VOLATILITY_MIN = 0.5, GRIT_MIN = 0.4;
/** In-game seconds the whole settlement cools after a trial. @type {number} */
export const COOLING = 600;
/** In-game seconds between dissent sweeps. @type {number} */
const SWEEP_EVERY = 10;
/** Per-second rates dissent rises and falls at: grievance comes faster than it goes. */
const RISE = 1 / 90, FALL = 1 / 240;
/** Chance per sweep that a ready dissident acts. @type {number} */
const ACT_CHANCE = 0.3;
/** Cells within which a bystander sees a torch put to a wall. @type {number} */
const WITNESS_RADIUS = 12;
/** Cells within which a warden on patrol sees it. @type {number} */
const WARDEN_RADIUS = 20;
/** Structures a saboteur goes for first. @type {ReadonlyArray<string>} */
const PREFERRED = Object.freeze(['lodgeA', 'lodgeB', 'hall']);

const clamp = (n) => Math.max(0, Math.min(1, n));

export class Law {
  /**
   * @param {import('../agents/society.js').Society} society The population.
   * @param {import('./council.js').Council} council The council that tries people.
   * @param {import('../world/fire.js').Fire} fire The fire system a torch feeds.
   * @param {{onMajor?: function(Object): void}} [hooks] `onMajor(item)` when a trial opens.
   * @param {() => number} [rand] Random source in [0,1); injectable for determinism.
   */
  constructor(society, council, fire, hooks = {}, rand = Math.random) {
    this.society = society;
    this.council = council;
    this.fire = fire;
    this.hooks = hooks;
    this.rand = rand;
    /** Dissent per inhabitant id, 0..1. @type {Map<string, number>} */
    this.dissent = new Map();
    /** @type {Array<Object>} */
    this.accusations = [];
    /** Settlement-wide cooling left, in-game seconds. @type {number} */
    this.cooling = 0;
    /** The trial on the floor, if any. @type {Object|null} */
    this.trial = null;
    this.sweepTimer = SWEEP_EVERY;
    this.seq = 0;
  }

  /** @returns {number} Current in-game seconds. */
  get now() { return this.society.elapsed; }

  /**
   * What an inhabitant's dissent is being pulled toward right now.
   * @param {import('../agents/agent.js').Agent} agent The inhabitant.
   * @returns {number} Target dissent, 0..1.
   */
  dissentTarget(agent) {
    let overruled = 0;
    for (const line of agent.journal) if (/overruled|held my position/i.test(line)) overruled += 1;
    const hunger = 1 - (agent.needs.nourishment ?? 1);
    return clamp(agent.affect.resentment * 0.55 + (1 - agent.opinionOfLeader) * 0.3 + Math.min(2, overruled) * 0.08 + hunger * 0.15);
  }

  /**
   * An inhabitant's current dissent.
   * @param {import('../agents/agent.js').Agent|string} agent The inhabitant or their id.
   * @returns {number} Dissent, 0..1.
   */
  dissentOf(agent) { return this.dissent.get(typeof agent === 'string' ? agent : agent.id) || 0; }

  /**
   * Advance dissent, sentences and the docket.
   * @param {number} dt In-game seconds.
   * @returns {void}
   */
  update(dt) {
    if (!(dt > 0)) return;
    this.cooling = Math.max(0, this.cooling - dt);
    this.sweepTimer -= dt;
    if (this.sweepTimer > 0) return;
    const step = SWEEP_EVERY - this.sweepTimer;
    this.sweepTimer = SWEEP_EVERY;

    for (const agent of this.society.agents) {
      if (agent.jailed && this.now >= agent.jailed.until) this.release(agent, 'served their sentence');
      const target = this.dissentTarget(agent);
      const current = this.dissentOf(agent);
      const rate = target > current ? RISE : FALL;
      this.dissent.set(agent.id, clamp(current + (target - current) * Math.min(1, step * rate)));
      if (this.ready(agent) && this.rand() < ACT_CHANCE) this.sabotage(agent);
    }
    this.docket();
  }

  /**
   * Whether an inhabitant is primed to act on their grievance.
   * @param {import('../agents/agent.js').Agent} agent The inhabitant.
   * @returns {boolean} Ready or not.
   */
  ready(agent) {
    if (this.cooling > 0 || agent.jailed || agent.exiled || agent.possessed) return false;
    const t = agent.traits;
    return this.dissentOf(agent) > DISSENT_TRIGGER && t.volatility > VOLATILITY_MIN && t.grit > GRIT_MIN;
  }

  /**
   * A burnable cell of a built structure, lodges and the hall first.
   * @returns {{cell: Object, label: string}|null} Somewhere to put a torch, or null.
   */
  target() {
    const built = [...this.society.settlement.built].sort((a, b) => PREFERRED.indexOf(b) - PREFERRED.indexOf(a));
    const world = this.society.world;
    const hearth = this.society.settlement.hearth;
    for (const id of built) {
      const blueprint = BLUEPRINTS.find((b) => b.id === id);
      if (!blueprint) continue;
      const cells = blueprint.plan(hearth).filter((c) => BURNABLE.has(c.id) && BURNABLE.has(world.getBlock(c.x, c.y, c.z)));
      if (cells.length) return { cell: cells[Math.floor(this.rand() * cells.length) % cells.length], label: blueprint.label };
    }
    return null;
  }

  /**
   * An inhabitant puts a torch to a structure, and whoever saw it accuses them.
   * @param {import('../agents/agent.js').Agent} agent The saboteur.
   * @returns {Object|null} The accusation filed, or null when nothing burned.
   */
  sabotage(agent) {
    const found = this.target();
    if (!found || !this.fire.ignite(found.cell.x, found.cell.y, found.cell.z, true)) return null;
    this.society.log.record('event', agent.id, `${agent.name} put a torch to the ${found.label}.`, { phase: 'sabotage', structure: found.label, x: found.cell.x, y: found.cell.y, z: found.cell.z });
    agent.remember(`I put a torch to the ${found.label}. Let them see.`);
    agent.affect.resentment = clamp(agent.affect.resentment - 0.2);
    this.dissent.set(agent.id, this.dissentOf(agent) * 0.5);

    let accusation = null;
    for (const other of this.society.agents) {
      if (other === agent || other.jailed || other.exiled) continue;
      const d = other.position.distanceTo(agent.position);
      const patrolling = other.role === 'warden' && other.plan && other.plan.action === 'patrol';
      if (d > WITNESS_RADIUS && !(patrolling && d <= WARDEN_RADIUS)) continue;
      other.remember(`I saw ${agent.name} put a torch to the ${found.label}.`);
      other.bond(agent, -0.3);
      accusation = this.accuse(other, agent, `arson of the ${found.label}`);
    }
    return accusation;
  }

  /**
   * File an accusation; a second witness joins the first rather than filing anew.
   * @param {import('../agents/agent.js').Agent} accuser Who saw it.
   * @param {import('../agents/agent.js').Agent} accused Who did it.
   * @param {string} crime What they did.
   * @returns {Object} The accusation.
   */
  accuse(accuser, accused, crime) {
    let accusation = this.accusations.find((a) => a.accused === accused.id && !a.tried);
    if (accusation) {
      if (!accusation.witnesses.includes(accuser.id)) accusation.witnesses.push(accuser.id);
      return accusation;
    }
    accusation = { id: `a${this.seq += 1}`, accuser: accuser.id, accused: accused.id, crime, at: this.now, witnesses: [accuser.id], arrested: false, tried: false };
    this.accusations.push(accusation);
    while (this.accusations.length > ACCUSATIONS_KEPT) this.accusations.shift();
    this.society.log.record('social', accuser.id, `${accuser.name} accuses ${accused.name} of ${crime}.`, { phase: 'accusation', accused: accused.id, crime });
    accuser.remember(`I accused ${accused.name} of ${crime}.`);
    return accusation;
  }

  /**
   * The untried accusation a warden witnessed and has not yet acted on.
   * @param {import('../agents/agent.js').Agent} warden The warden.
   * @returns {Object|null} An accusation to act on, or null.
   */
  arrestFor(warden) {
    return this.accusations.find((a) => !a.tried && !a.arrested && a.witnesses.includes(warden.id)) || null;
  }

  /**
   * A warden brings the accused before the council.
   * @param {Object} accusation The accusation acted on.
   * @param {import('../agents/agent.js').Agent} warden The warden.
   * @returns {void}
   */
  arrest(accusation, warden) {
    const accused = this.society.byId(accusation.accused);
    if (!accused || accusation.arrested) return;
    accusation.arrested = true;
    accused.needs.safety = clamp(accused.needs.safety - 0.1);
    accused.remember(`${warden.name} brought me before the council.`);
    this.society.log.record('event', warden.id, `${warden.name} brought ${accused.name} before the council.`, { phase: 'arrest', accused: accused.id, crime: accusation.crime });
  }

  /** Open the next trial when the floor is free. @returns {void} */
  docket() {
    if (this.trial || this.council.busy) return;
    const next = this.accusations.find((a) => !a.tried);
    if (next) this.openTrial(next);
  }

  /**
   * Bring an accusation to the council floor.
   * @param {Object} accusation The accusation.
   * @returns {Object|null} The session, or null when the floor was taken.
   */
  openTrial(accusation) {
    const accused = this.society.byId(accusation.accused);
    if (!accused || this.council.busy) return null;
    const template = trialTemplate(accused, accusation.crime);
    if (this.council.cooldowns.has(template.id)) this.council.cooldowns.delete(template.id);
    const session = this.council.open(template, 0.9);
    this.trial = { accused: accused.id, accusation: accusation.id, proposal: template.id };
    accused.remember('I stand trial before the council.');
    if (this.hooks.onMajor) {
      this.hooks.onMajor({ from: accusation.accuser, title: `Trial of ${accused.name}`, detail: `${accused.name} is accused of ${accusation.crime}. The council will decide; a pardon is yours to give.`, major: true, trial: accused.id });
    }
    return session;
  }

  /**
   * The council has decided; apply the verdict if it was a trial.
   * @param {Object} session The resolved council session.
   * @returns {string|null} The verdict applied, or null when this was not a trial.
   */
  onCouncilResolved(session) {
    if (!session || !session.proposal || !session.proposal.id.startsWith(TRIAL_PREFIX)) return null;
    const trial = this.trial && this.trial.proposal === session.proposal.id ? this.trial : null;
    const accused = this.society.byId(trial ? trial.accused : session.proposal.id.slice(TRIAL_PREFIX.length));
    const verdict = session.enacted ? session.enacted.id : 'pardon';
    if (trial) {
      const accusation = this.accusations.find((a) => a.id === trial.accusation);
      if (accusation) accusation.tried = true;
    }
    this.trial = null;
    this.cooling = COOLING;
    if (!accused) return null;
    applyVerdict(this, accused, verdict);
    return verdict;
  }

  /**
   * The Leader's prerogative: end a sentence or an exile outright.
   * @param {string} agentId Who to pardon.
   * @returns {boolean} Whether anyone was pardoned.
   */
  pardon(agentId) {
    const agent = this.society.byId(agentId);
    if (!agent) return false;
    const held = Boolean(agent.jailed || agent.exiled);
    if (held) this.release(agent, 'was pardoned by the Leader');
    applyVerdict(this, agent, 'pardon');
    for (const a of this.accusations) if (a.accused === agent.id) a.tried = true;
    return true;
  }

  /**
   * Let someone out of jail or back from exile.
   * @param {import('../agents/agent.js').Agent} agent The inhabitant.
   * @param {string} why Past-tense reason for the chronicle.
   * @returns {void}
   */
  release(agent, why) { releaseFrom(this, agent, why); }

  /** @returns {{x:number,y:number,z:number}} Where a prisoner stands. */
  jailSpot() { return jailSpotFor(this); }

  /** @returns {{x:number,y:number,z:number}} Where a released prisoner is let out. */
  doorstep() { return doorstepFor(this); }

  /** @returns {Object} Serialisable state. */
  serialize() { return serializeLaw(this); }

  /**
   * Restore saved state, putting sentences back on the people serving them.
   * @param {Object} raw Previously serialised state.
   * @returns {void}
   */
  restore(raw) { restoreLaw(this, raw); }
}
