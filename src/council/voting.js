/**
 * @file The Supreme Council's voting model.
 *
 * The Leader's vote is deliberately NOT a heavy tally entry. A weighted ballot
 * would let the Leader win arithmetically while the council privately still
 * disagreed, and nothing about the settlement would change. Instead the Leader's
 * choice enters each member's reconsideration as the single strongest argument
 * in the room: it re-scores every member's position according to how much they
 * defer, how hard their own conviction holds, and how much standing the Leader
 * has earned. Members then genuinely move, or genuinely refuse.
 *
 * The consequence is that a Leader who spends standing to overrule the council
 * has less pull at the next session, and a Leader who occasionally defers gains
 * it. The vote is the most important one in the room because it moves people,
 * not because it counts for more.
 *
 * @module council/voting
 */

import { hash2 } from '../core/rng.js';

/** Needs a proposal option can push on, in scoring order. @type {ReadonlyArray<string>} */
export const AXES = Object.freeze(['food', 'safety', 'shelter', 'knowledge', 'cohesion', 'freedom']);

/** Session phases, in order. @readonly @enum {string} */
export const PHASE = {
  FIRST_ROUND: 'first-round',
  AWAITING_LEADER: 'awaiting-leader',
  RECONVENED: 'reconvened',
  DISSENT: 'dissent',
  RESOLVED: 'resolved',
};

/** How the session ended, or that it has not. @readonly @enum {string} */
export const OUTCOME = {
  CONSENSUS: 'consensus',
  NARROW: 'narrow',
  /** Reconvened and still short of a majority: the Leader must choose a response. */
  DISSENT: 'dissent',
  OVERRULED: 'overruled',
  DEFERRED: 'deferred',
  REDRAFT: 'redraft',
  /** The Leader said nothing in time and the council carried it themselves. */
  ADJOURNED: 'adjourned',
};

/**
 * How much a role cares about each axis, beyond the member's own needs.
 * @type {Object<string, Object<string, number>>}
 */
const ROLE_AFFINITY = {
  warden: { safety: 0.9, freedom: 0.2, food: 0.2, shelter: 0.4, knowledge: 0.0, cohesion: 0.3 },
  quartermaster: { food: 0.8, shelter: 0.5, safety: 0.3, cohesion: 0.4, knowledge: 0.1, freedom: 0.1 },
  archivist: { knowledge: 0.9, cohesion: 0.4, freedom: 0.4, safety: 0.2, food: 0.1, shelter: 0.2 },
  mason: { shelter: 0.9, safety: 0.5, cohesion: 0.3, food: 0.1, knowledge: 0.2, freedom: 0.1 },
  tinker: { knowledge: 0.9, shelter: 0.3, freedom: 0.5, safety: 0.1, food: 0.1, cohesion: 0.2 },
  healer: { cohesion: 0.9, food: 0.6, safety: 0.4, shelter: 0.4, knowledge: 0.2, freedom: 0.2 },
};

/** Fallback affinity for non-council roles that still get polled informally. */
const DEFAULT_AFFINITY = { food: 0.4, safety: 0.4, shelter: 0.4, knowledge: 0.3, cohesion: 0.4, freedom: 0.3 };

/**
 * Deterministic per-member, per-option jitter so identical traits do not produce
 * identical, lockstep councils. Stable across re-renders of the same session.
 * @param {string} memberId Member key.
 * @param {string} optionId Option key.
 * @param {number} sessionSeed Session seed.
 * @returns {number} Jitter in roughly -0.06..0.06.
 */
const jitter = (memberId, optionId, sessionSeed) => {
  const a = memberId.charCodeAt(0) * 31 + memberId.length * 7;
  const b = optionId.charCodeAt(0) * 17 + optionId.length * 3;
  return (hash2(sessionSeed, a, b) - 0.5) * 0.12;
};

/**
 * Score one option through one member's eyes.
 * @param {Object} voter Voter view: { id, role, traits, needs }.
 * @param {Object} option Proposal option with an `effects` map over {@link AXES}.
 * @param {number} sessionSeed Session seed for stable jitter.
 * @returns {number} Utility, roughly -1..1.
 */
export function scoreOption(voter, option, sessionSeed) {
  const affinity = ROLE_AFFINITY[voter.role] || DEFAULT_AFFINITY;
  const traits = voter.traits;
  const needs = voter.needs || {};
  let score = 0;

  for (const axis of AXES) {
    const effect = Number(option.effects && option.effects[axis]) || 0;
    if (!effect) continue;
    // Urgency: a need close to empty dominates. needs are 0..1 where 1 is sated.
    const urgency = axis in needs ? 1 - Math.max(0, Math.min(1, needs[axis])) : 0.35;
    const care = (affinity[axis] || 0.3) * 0.6 + urgency * 0.8;
    score += effect * care;
  }

  // Personality read on the shape of the option itself.
  const risk = Number(option.risk) || 0;
  const effort = Number(option.effort) || 0;
  score += risk * (traits.grit - 0.5) * 0.9;
  score -= effort * (0.85 - traits.diligence) * 0.9;
  score += (Number(option.novelty) || 0) * (traits.curiosity - 0.45) * 0.7;
  score += (Number(option.communal) || 0) * (traits.warmth - 0.45) * 0.7;

  return score + jitter(voter.id, option.id, sessionSeed);
}

/**
 * Run the opening round: every member votes their own read, Leader absent.
 * @param {Object[]} voters Voter views.
 * @param {Object} proposal Proposal with an `options` array.
 * @param {number} sessionSeed Session seed.
 * @returns {Object[]} Ballots: { id, choice, scores, confidence }.
 */
export function firstRound(voters, proposal, sessionSeed) {
  return voters.map((voter) => {
    const scores = {};
    for (const option of proposal.options) scores[option.id] = scoreOption(voter, option, sessionSeed);
    const ranked = [...proposal.options].sort((a, b) => scores[b.id] - scores[a.id]);
    const margin = ranked.length > 1 ? scores[ranked[0].id] - scores[ranked[1].id] : 1;
    // Conviction converts a thin margin into a firmly held position anyway.
    const confidence = Math.max(0.05, Math.min(1, margin * 1.8)) * (0.45 + voter.traits.conviction * 0.55);
    return { id: voter.id, choice: ranked[0].id, scores, confidence };
  });
}

/**
 * Reconsider every ballot in light of the Leader's directive.
 *
 * `pull` is how strongly this member is moved by the Leader; `resistance` is how
 * strongly they hold their own read. A member moves when pull wins the ratio,
 * and the margin by which it wins becomes their stated conviction afterwards.
 *
 * @param {Object[]} voters Voter views.
 * @param {Object[]} ballots Ballots from {@link firstRound}.
 * @param {string} leaderChoice Option id the Leader backs.
 * @param {number} standing Leader's standing, 0..1.
 * @returns {Object[]} Reconvened ballots: { id, choice, moved, held, pull, resistance, wasChoice }.
 */
export function reconvene(voters, ballots, leaderChoice, standing) {
  return ballots.map((ballot) => {
    const voter = voters.find((v) => v.id === ballot.id);
    const traits = voter.traits;
    const aligned = ballot.choice === leaderChoice;

    // Standing is the Leader's earned credit. Loyalty still matters when it is low,
    // but a Leader who has overruled repeatedly persuades far less.
    const loyalty = voter.opinionOfLeader === undefined ? 0.5 : voter.opinionOfLeader;
    const pull = traits.deference * (0.35 + standing * 0.65) * (0.7 + loyalty * 0.6);
    const resistance = traits.conviction * ballot.confidence * (0.8 + traits.guile * 0.4);

    if (aligned) {
      return { ...ballot, moved: false, held: true, aligned: true, pull, resistance, wasChoice: ballot.choice };
    }

    const ratio = pull / (pull + resistance + 1e-6);
    // A member also weighs how badly the Leader's option serves them personally.
    const selfCost = Math.max(0, (ballot.scores[ballot.choice] || 0) - (ballot.scores[leaderChoice] || 0));
    const threshold = 0.5 + Math.min(0.28, selfCost * 0.35);
    const moved = ratio > threshold;

    return {
      ...ballot,
      choice: moved ? leaderChoice : ballot.choice,
      moved,
      held: !moved,
      aligned: false,
      pull,
      resistance,
      ratio,
      threshold,
      wasChoice: ballot.choice,
    };
  });
}

/**
 * Count a set of ballots.
 * @param {Object[]} ballots Ballots.
 * @param {Object} proposal Proposal.
 * @returns {{counts: Object<string, number>, leading: string, top: number}} Tally.
 */
export function tally(ballots, proposal) {
  const counts = {};
  for (const option of proposal.options) counts[option.id] = 0;
  for (const ballot of ballots) counts[ballot.choice] = (counts[ballot.choice] || 0) + 1;
  let leading = proposal.options[0].id;
  for (const id of Object.keys(counts)) if (counts[id] > counts[leading]) leading = id;
  return { counts, leading, top: counts[leading] };
}

/**
 * Decide where a reconvened session stands, and what the Leader may still do.
 * @param {Object[]} ballots Reconvened ballots.
 * @param {Object} proposal Proposal.
 * @param {string} leaderChoice Option id the Leader backs.
 * @returns {Object} { outcome, counts, leading, support, majority, needsLeaderAction }.
 */
export function resolve(ballots, proposal, leaderChoice) {
  const { counts, leading } = tally(ballots, proposal);
  const seats = ballots.length;
  const majority = Math.floor(seats / 2) + 1;
  const support = counts[leaderChoice] || 0;

  if (support >= majority + 1) {
    return { outcome: OUTCOME.CONSENSUS, counts, leading, support, majority, needsLeaderAction: false, enacted: leaderChoice };
  }
  if (support >= majority) {
    return { outcome: OUTCOME.NARROW, counts, leading, support, majority, needsLeaderAction: false, enacted: leaderChoice };
  }
  // The council reconvened and still does not agree. The Leader must choose how
  // to spend, or preserve, their standing.
  return { outcome: OUTCOME.DISSENT, counts, leading, support, majority, needsLeaderAction: true, enacted: null };
}

/**
 * Apply the Leader's response to a dissenting council.
 * @param {'overrule'|'defer'|'redraft'} action What the Leader does.
 * @param {Object} resolution Result of {@link resolve}.
 * @param {string} leaderChoice Option the Leader backed.
 * @returns {Object} { outcome, enacted, standingDelta, opinionDelta, note }.
 */
export function applyLeaderAction(action, resolution, leaderChoice) {
  if (action === 'overrule') {
    const against = resolution.majority * 2 - 1 - resolution.support;
    return {
      outcome: OUTCOME.OVERRULED,
      enacted: leaderChoice,
      standingDelta: -0.06 - against * 0.02,
      opinionDelta: -0.05,
      note: 'Enacted over the council. They will remember being overruled.',
    };
  }
  if (action === 'defer') {
    return {
      outcome: OUTCOME.DEFERRED,
      enacted: resolution.leading,
      standingDelta: +0.07,
      opinionDelta: +0.06,
      note: 'The Leader stood down. The council noticed.',
    };
  }
  return {
    outcome: OUTCOME.REDRAFT,
    enacted: null,
    standingDelta: -0.01,
    opinionDelta: 0,
    note: 'Sent back for redrafting. The council reconvenes.',
  };
}

/**
 * Standing change for a session that resolved without a dissent branch.
 * @param {string} outcome One of {@link OUTCOME}.
 * @returns {number} Delta to apply to Leader standing.
 */
export const standingFor = (outcome) =>
  outcome === OUTCOME.CONSENSUS ? 0.04 : outcome === OUTCOME.NARROW ? 0.01 : 0;
