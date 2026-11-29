/**
 * @file The Supreme Council session machine.
 *
 * Flow, which is the whole point of the feature:
 *   1. Pressure in the settlement raises a proposal.
 *   2. The six members vote their own read, with the Leader absent.
 *   3. The Leader casts a directive.
 *   4. The council RECONVENES. Every member reconsiders in light of the directive.
 *      Some move. Some refuse, and say why.
 *   5. If the reconvened council backs the Leader, it is enacted.
 *      If it does not, the Leader chooses: overrule it, defer to them, or send it
 *      back to be redrafted. Each choice costs or earns standing, and standing is
 *      exactly how much the next directive will move anyone.
 *
 * @module council/council
 */

import { firstRound, reconvene, resolve, applyLeaderAction, tally, standingFor, PHASE, OUTCOME } from './voting.js';
import { nextProposal } from './proposals.js';
import { enactOption } from './enact.js';
import { grudge } from '../agents/affect.js';
import { openingMinutes, closingMinutes } from './minutes.js';

/** In-game seconds between checks for a new agenda item. @type {number} */
const POLL_INTERVAL = 45;

/**
 * In-game seconds the council will hold the floor for a directive before it
 * simply proceeds. The Leader sits on the council; the council does not stop
 * for the Leader.
 * @type {number}
 */
const DELIBERATION = 90;

/** In-game seconds a settled matter stays off the agenda. @type {number} */
const COOLDOWN = 260;

export class Council {
  /**
   * @param {import('../agents/society.js').Society} society The population.
   * @param {Object} [hooks] Callbacks: { onOpen, onPhase, onResolved, onQuestion }.
   */
  constructor(society, hooks = {}) {
    this.society = society;
    this.hooks = hooks;

    /** Leader standing, 0..1. Starts as untested authority. @type {number} */
    this.standing = 0.55;
    /** @type {Object|null} */
    this.session = null;
    /** @type {Map<string, number>} */
    this.cooldowns = new Map();
    /** @type {Array<Object>} */
    this.history = [];
    this.pollTimer = 12;
    this.sessionSeed = 7919;
    /** How many times each matter has come to the floor. @type {Map<string, number>} */
    this.sittings = new Map();
  }

  /** @returns {boolean} Whether a session is open and waiting on anyone. */
  get busy() {
    return Boolean(this.session && this.session.phase !== PHASE.RESOLVED);
  }

  /** @returns {boolean} Whether the Leader is the one holding things up. */
  get awaitingLeader() {
    return Boolean(this.session && (this.session.phase === PHASE.AWAITING_LEADER || this.session.phase === PHASE.DISSENT));
  }

  /**
   * Advance timers and open a session when something becomes pressing.
   * @param {number} dt Elapsed in-game seconds.
   * @returns {void}
   */
  update(dt) {
    for (const [id, left] of this.cooldowns) {
      const remaining = left - dt;
      if (remaining <= 0) this.cooldowns.delete(id);
      else this.cooldowns.set(id, remaining);
    }

    // The floor is only held for so long. If the Leader has not spoken by then
    // the council carries the matter on its own count.
    if (this.session && this.awaitingLeader) {
      this.session.deliberation = Math.max(0, (this.session.deliberation || 0) - dt);
      if (this.session.deliberation <= 0) this.adjourn();
    }

    if (this.busy) return;

    this.pollTimer -= dt;
    if (this.pollTimer > 0) return;
    this.pollTimer = POLL_INTERVAL;

    const found = nextProposal(this.society, new Set(this.cooldowns.keys()));
    if (found) this.open(found.template, found.urgency);
  }

  /**
   * Convene on a proposal.
   * @param {Object} template Proposal template.
   * @param {number} urgency Why it reached the floor.
   * @returns {Object} The open session.
   */
  open(template, urgency) {
    const members = this.society.council;
    const voters = members.map((m) => m.voterView());
    this.sessionSeed = (this.sessionSeed * 31 + template.id.length * 17 + this.history.length) % 2147483647;

    const proposal = { id: template.id, title: template.title, question: template.question, options: template.options };
    const ballots = firstRound(voters, proposal, this.sessionSeed);

    this.session = {
      proposal,
      urgency,
      voters,
      members,
      phase: PHASE.FIRST_ROUND,
      firstBallots: ballots,
      reconvenedBallots: null,
      leaderChoice: null,
      resolution: null,
      round: 1,
      opened: this.society.elapsed,
    };

    // First round is instant; the floor is now open for a directive, on a clock.
    this.session.firstTally = tally(ballots, proposal);
    this.session.phase = PHASE.AWAITING_LEADER;
    this.session.deliberation = DELIBERATION;
    this.session.sitting = (this.sittings.get(template.id) || 0) + 1;
    this.sittings.set(template.id, this.session.sitting);

    const minutes = openingMinutes(this.session, this.session.firstTally);
    this.society.log.record('council', null, minutes.text, minutes.data);
    this.society.chronicle.push({ time: this.society.elapsed, text: minutes.text });
    for (const member of members) member.remember(`Council sat on "${template.title}".`);
    if (this.hooks.onOpen) this.hooks.onOpen(this.session);
    if (this.hooks.onPhase) this.hooks.onPhase(this.session);
    return this.session;
  }

  /**
   * The Leader casts their directive, and the council reconvenes on it.
   * @param {string} optionId Option the Leader backs.
   * @returns {Object|null} The resolution, or null when there is no open session.
   */
  castLeaderVote(optionId) {
    const session = this.session;
    if (!session || session.phase !== PHASE.AWAITING_LEADER) return null;
    if (!session.proposal.options.some((o) => o.id === optionId)) return null;

    session.leaderChoice = optionId;
    session.reconvenedBallots = reconvene(session.voters, session.firstBallots, optionId, this.standing);
    session.resolution = resolve(session.reconvenedBallots, session.proposal, optionId);
    session.phase = session.resolution.needsLeaderAction ? PHASE.DISSENT : PHASE.RECONVENED;

    const moved = session.reconvenedBallots.filter((b) => b.moved).length;
    const held = session.reconvenedBallots.filter((b) => b.held && !b.aligned).length;
    this.society.record(`The Leader's directive moved ${moved} and was refused by ${held}.`, 'council');

    for (const ballot of session.reconvenedBallots) {
      const member = session.members.find((m) => m.id === ballot.id);
      if (!member) continue;
      if (ballot.moved) member.remember('I came around to the Leader on this.');
      else if (!ballot.aligned) member.remember('I held my position against the Leader.');
    }

    if (!session.resolution.needsLeaderAction) this.finalise(session.resolution.outcome, session.resolution.enacted, standingFor(session.resolution.outcome), 0);
    else if (this.hooks.onPhase) this.hooks.onPhase(session);

    return session.resolution;
  }

  /**
   * Carry the matter without the Leader.
   *
   * Called when the deliberation clock runs out in either phase that would
   * otherwise wait on a directive. The council's own leading option is enacted.
   * Standing is untouched: saying nothing neither spends the Leader's credit nor
   * earns any, so silence is a genuine abstention rather than a cheap way to
   * bank standing by always deferring.
   *
   * @returns {Object|null} The enacted result, or null when nothing is waiting.
   */
  adjourn() {
    const session = this.session;
    if (!session || !this.awaitingLeader) return null;

    const ballots = session.reconvenedBallots || session.firstBallots;
    const { leading, counts } = tally(ballots, session.proposal);

    for (const member of session.members) member.remember('The Leader let us settle it ourselves.');
    this.society.record('The Leader did not speak. The council carried it themselves.', 'council');

    this.finalise(OUTCOME.ADJOURNED, leading, 0, 0);
    return { outcome: OUTCOME.ADJOURNED, enacted: leading, counts };
  }

  /**
   * Resolve a dissenting council.
   * @param {'overrule'|'defer'|'redraft'} action What the Leader does about it.
   * @returns {Object|null} The applied result, or null when not applicable.
   */
  resolveDissent(action) {
    const session = this.session;
    if (!session || session.phase !== PHASE.DISSENT) return null;

    const applied = applyLeaderAction(action, session.resolution, session.leaderChoice);

    if (applied.outcome === OUTCOME.REDRAFT) {
      // Send it back: the council re-votes, the Leader gets another directive.
      session.round += 1;
      session.phase = PHASE.AWAITING_LEADER;
      session.deliberation = DELIBERATION;
      session.leaderChoice = null;
      session.reconvenedBallots = null;
      session.resolution = null;
      this.standing = Math.max(0, Math.min(1, this.standing + applied.standingDelta));
      this.society.record('Sent back for redrafting. The council reconvenes.', 'council');
      if (this.hooks.onPhase) this.hooks.onPhase(session);
      return applied;
    }

    // Overruled members' regard for the Leader drops; those deferred to warm up.
    const overruled = applied.outcome === OUTCOME.OVERRULED;
    for (const ballot of session.reconvenedBallots) {
      const member = session.members.find((m) => m.id === ballot.id);
      if (!member) continue;
      const onLosingSide = ballot.choice !== applied.enacted;
      if (overruled && onLosingSide) {
        member.regardLeader(applied.opinionDelta - 0.03);
        grudge(member, 0.35);
        member.remember('I was overruled. I will remember that.');
      } else if (!overruled) {
        member.regardLeader(applied.opinionDelta);
        member.remember('The Leader stood down for us.');
      }
    }

    this.finalise(applied.outcome, applied.enacted, applied.standingDelta, applied.opinionDelta);
    return applied;
  }

  /**
   * Close the session, enact the decision, and put the matter on cooldown.
   * @param {string} outcome One of {@link OUTCOME}.
   * @param {string|null} enactedId Option enacted, when any.
   * @param {number} standingDelta Standing change.
   * @param {number} opinionDelta Baseline regard change applied settlement-wide.
   * @returns {void}
   */
  finalise(outcome, enactedId, standingDelta, opinionDelta) {
    const session = this.session;
    if (!session) return;

    this.standing = Math.max(0, Math.min(1, this.standing + standingDelta));
    const option = session.proposal.options.find((o) => o.id === enactedId) || null;
    if (option) enactOption(this.society, session.proposal, option);

    if (opinionDelta) for (const agent of this.society.agents) agent.regardLeader(opinionDelta * 0.4);

    session.phase = PHASE.RESOLVED;
    session.outcome = outcome;
    session.enacted = option;
    // A matter that keeps coming back waits longer each time before it can again.
    this.cooldowns.set(session.proposal.id, COOLDOWN * (session.sitting || 1));
    this.history.push({
      id: session.proposal.id, title: session.proposal.title, outcome,
      enacted: option ? option.label : null, standing: this.standing, at: this.society.elapsed,
    });
    if (this.history.length > 25) this.history.shift();

    const minutes = closingMinutes(session, outcome, option, this.standing);
    this.society.log.record('council', null, minutes.text, minutes.data);
    this.society.chronicle.push({ time: this.society.elapsed, text: minutes.text });
    if (this.hooks.onResolved) this.hooks.onResolved(session);
  }

  /** @returns {Object} Serialisable state. */
  serialize() {
    return { standing: this.standing, history: this.history.slice(-15), cooldowns: [...this.cooldowns], sittings: [...this.sittings] };
  }

  /**
   * Restore saved council state.
   * @param {Object} raw Previously serialised state.
   * @returns {void}
   */
  restore(raw) {
    if (!raw || typeof raw !== 'object') return;
    if (typeof raw.standing === 'number') this.standing = raw.standing;
    if (Array.isArray(raw.history)) this.history = raw.history.slice(-25);
    if (Array.isArray(raw.cooldowns)) this.cooldowns = new Map(raw.cooldowns);
    if (Array.isArray(raw.sittings)) this.sittings = new Map(raw.sittings);
    this.session = null;
  }
}
