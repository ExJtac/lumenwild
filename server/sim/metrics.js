/**
 * @file The numbers of a day in the valley, with their definitions — what a
 * study would want: the state of the settlement and a handful of indices
 * that say how it is behaving as a society. Pure functions over the host.
 * @module server/sim/metrics
 */

import { measure } from '../../src/council/ledgerMeasure.js';
import { NEEDS } from '../../src/agents/needs.js';
import { FEELINGS } from '../../src/agents/affect.js';
import { emotionOf } from '../../src/agents/feelings.js';

/** What each index means, printed beside it. @readonly */
export const DEFINITIONS = Object.freeze({
  contributionGini: 'Inequality of what people brought to the stores (0 equal, 1 one person did it all).',
  cooperationIndex: 'Share of social and relationship events among all work and social events.',
  decisionLatency: 'Mean in-game minutes from a council sitting opening to its resolution.',
  holdoutRate: 'Share of council members whose final ballot differed from what was enacted.',
  sentimentDrift: 'Mean valence of the feelings named in the day\'s thoughts (-1 grim … +1 glad).',
  directiveCarryRate: 'Share of resolved sittings where the Leader\'s directive was what carried.',
  leaderRegard: 'Mean opinion of the Leader across the people (0..1).',
});

/** Valence of an emotion for the drift index. @readonly */
const VALENCE = Object.freeze({ joy: 1, surprise: 0.3, neutral: 0, sadness: -0.8, fear: -0.7, anger: -0.9, disgust: -0.8 });

/**
 * Mean and variance of a list.
 * @param {number[]} xs Values.
 * @returns {{mean: number, variance: number}} Stats (0 for an empty list).
 */
export function stats(xs) {
  if (!xs.length) return { mean: 0, variance: 0 };
  const mean = xs.reduce((a, b) => a + b, 0) / xs.length;
  const variance = xs.reduce((a, b) => a + (b - mean) ** 2, 0) / xs.length;
  return { mean: round(mean), variance: round(variance) };
}

/**
 * Gini coefficient of non-negative totals.
 * @param {number[]} xs Totals.
 * @returns {number} 0..1.
 */
export function gini(xs) {
  const v = xs.filter((x) => Number.isFinite(x) && x >= 0).sort((a, b) => a - b);
  const n = v.length;
  const sum = v.reduce((a, b) => a + b, 0);
  if (!n || sum === 0) return 0;
  let acc = 0;
  for (let i = 0; i < n; i += 1) acc += (2 * (i + 1) - n - 1) * v[i];
  return round(acc / (n * sum));
}

/** @param {number} x Number. @returns {number} Rounded to 4 places. */
const round = (x) => Math.round(x * 10000) / 10000;

/**
 * Council sittings among a day's entries: latency, holdouts, directive carry.
 * @param {Object[]} entries The day's log entries.
 * @returns {{sittings: number, decisionLatency: number, holdoutRate: number, directiveCarryRate: number}} Indices.
 */
export function councilIndices(entries) {
  const opened = new Map();
  let resolved = 0, latency = 0, holdouts = 0, members = 0, carried = 0, directed = 0;
  for (const e of entries) {
    if (e.kind !== 'council' || !e.data || !e.data.proposal) continue;
    const d = e.data;
    if (d.ballots && !d.outcome) { opened.set(`${d.proposal}:${d.sitting}`, { t: e.t, holdouts: (d.holdouts || []).length, members: (d.ballots || []).length }); continue; }
    if (d.outcome) {
      resolved += 1;
      const open = opened.get(`${d.proposal}:${d.sitting}`);
      if (open) { latency += Math.max(0, e.t - open.t); holdouts += open.holdouts; members += open.members; }
      if (d.enacted) { directed += 1; if (/consensus|carried|overrule/i.test(String(d.outcome))) carried += 1; }
    }
  }
  return {
    sittings: resolved,
    decisionLatency: resolved ? round(latency / resolved / 60) : 0,
    holdoutRate: members ? round(holdouts / members) : 0,
    directiveCarryRate: directed ? round(carried / directed) : 0,
  };
}

/**
 * The whole day's numbers.
 * @param {import('./host.js').Host} host The world.
 * @param {Object[]} entries The day's log entries.
 * @returns {Object} Snapshot, per-axis stats and the indices with definitions.
 */
export function measureDay(host, entries) {
  const society = host.society;
  const agents = society.agents;
  const world = measure(society, host.envelope);
  const needs = {}; for (const k of NEEDS) needs[k] = stats(agents.map((a) => a.needs[k] || 0));
  const affect = {}; for (const k of FEELINGS) affect[k] = stats(agents.map((a) => a.affect[k] || 0));
  const totals = agents.map((a) => Object.values(a.contribution || {}).reduce((s, v) => s + (Number(v) || 0), 0));
  const social = entries.filter((e) => e.kind === 'social').length;
  const work = entries.filter((e) => e.kind === 'work' || e.kind === 'build').length;
  const valences = entries.filter((e) => e.kind === 'thought' && e.data && e.data.feeling).map((e) => VALENCE[emotionOf(e.data.feeling)] ?? 0);
  const law = host.town.law;
  return {
    world: { ...world, stock: { ...society.settlement.stock }, animals: host.town.fauna.counts(), exiled: agents.filter((a) => a.exiled).length, jailed: agents.filter((a) => a.jailed).length, cooling: law ? law.cooling : 0, standing: round(host.council.standing), viewers: host.hub.size },
    needs,
    affect,
    indices: {
      contributionGini: gini(totals),
      cooperationIndex: social + work ? round(social / (social + work)) : 0,
      sentimentDrift: valences.length ? round(valences.reduce((a, b) => a + b, 0) / valences.length) : 0,
      leaderRegard: round(stats(agents.map((a) => a.opinionOfLeader)).mean),
      ...councilIndices(entries),
    },
    counts: { entries: entries.length, thoughts: entries.filter((e) => e.kind === 'thought').length, social, work, council: entries.filter((e) => e.kind === 'council').length, events: entries.filter((e) => e.kind === 'event').length, needs: entries.filter((e) => e.kind === 'need').length },
    definitions: DEFINITIONS,
  };
}
