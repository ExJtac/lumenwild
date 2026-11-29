/**
 * @file Arguments and fights between rivals, in character.
 *
 * An argument is two lines, each picked deterministically for the speaker's
 * temperament, and a further drop in what they think of each other. When both
 * are hot-headed and hard it turns into a fight: both are hurt, the one with
 * less grit is shaken, whoever saw it remembers and writes it down, and the
 * settlement thinks less of the aggressor for every witness.
 *
 * @module agents/quarrel
 */

import { injure } from './health.js';

/**
 * Deterministic 0..1 from a string (FNV-1a), so the same pair in the same
 * moment always says and does the same thing.
 * @param {string} salt Anything stable.
 * @returns {number} A value in [0, 1).
 */
export function hashUnit(salt) {
  let h = 2166136261;
  for (let i = 0; i < salt.length; i += 1) { h ^= salt.charCodeAt(i); h = Math.imul(h, 16777619); }
  return (h >>> 0) / 4294967296;
}

/** Each side's opinion of the other drops this much per argument. @type {number} */
const ARGUMENT_COST = 0.08;
/** volatility + grit above this on both sides turns an argument into a fight. @type {number} */
export const HOT_HEADED = 1.25;
/** Cells within which an inhabitant sees a fight. @type {number} */
const WITNESS_RANGE = 10;
/** Notes kept per inhabitant. @type {number} */
const NOTE_LIMIT = 24;

/** What each temperament says. `{o}` is the other's first name. */
const LINES = Object.freeze({
  blunt: ['Say that again and mean it, {o}.', 'I have carried your share twice this week, {o}.', 'Get out of my way, {o}.'],
  sly: ['Funny how {o} is always nearby once the work is done.', 'I keep a note of these things, {o}.', 'No, please, go on. Everyone is listening.'],
  hurt: ['I thought better of you, {o}.', 'You could have just asked, {o}.', 'Why do you make it like this, {o}?'],
  cold: ['I have nothing to say to you, {o}.', 'Walk on, {o}.', 'We are done here, {o}.'],
});

/**
 * Which voice an inhabitant argues in.
 * @param {Object} agent The speaker.
 * @returns {string} A key of LINES.
 */
function voice(agent) {
  const t = agent.traits;
  if (t.guile > 0.6) return 'sly';
  if (t.grit > 0.7) return 'blunt';
  if (t.warmth > 0.6) return 'hurt';
  return 'cold';
}

/**
 * One line from a speaker to an opponent, deterministic per pair and count.
 * @param {Object} speaker Who talks.
 * @param {Object} other Who is talked at.
 * @param {number} count How many times this pair has argued.
 * @returns {string} The line.
 */
export function argumentLine(speaker, other, count) {
  const lines = LINES[voice(speaker)];
  const pick = Math.floor(hashUnit(`${speaker.id}>${other.id}:${count}`) * lines.length);
  return lines[pick].replace('{o}', other.name.split(' ')[0]);
}

/**
 * Whether both would come to blows rather than words.
 * @param {Object} a One rival.
 * @param {Object} b The other.
 * @returns {boolean} True when both are hot-headed and hard.
 */
export const wouldFight = (a, b) => a.traits.volatility + a.traits.grit > HOT_HEADED && b.traits.volatility + b.traits.grit > HOT_HEADED;

/**
 * Two rivals have words. May escalate to a fight.
 * @param {Object} a One rival.
 * @param {Object} b The other.
 * @param {import('./society.js').Society} society The population.
 * @param {number} count How many times this pair has argued, including this one.
 * @returns {{fought: boolean}} What happened.
 */
export function argue(a, b, society, count) {
  const log = society.log;
  a.bond(b, -ARGUMENT_COST);
  b.bond(a, -ARGUMENT_COST);
  log.record('social', a.id, `${a.name}, to ${b.name}: "${argumentLine(a, b, count)}"`, { phase: 'argument', about: b.id });
  log.record('social', b.id, `${b.name}, to ${a.name}: "${argumentLine(b, a, count)}"`, { phase: 'argument', about: a.id });
  a.remember(`I argued with ${b.name}.`);
  b.remember(`I argued with ${a.name}.`);
  if (typeof a.affect === 'object') a.affect.resentment = Math.min(1, a.affect.resentment + 0.1 * a.traits.volatility);
  if (typeof b.affect === 'object') b.affect.resentment = Math.min(1, b.affect.resentment + 0.1 * b.traits.volatility);
  if (!wouldFight(a, b)) return { fought: false };
  fight(a, b, society, count);
  return { fought: true };
}

/**
 * Two rivals come to blows.
 * @param {Object} a One fighter.
 * @param {Object} b The other.
 * @param {import('./society.js').Society} society The population.
 * @param {number} salt Anything stable, for the deterministic injury roll.
 * @returns {{aggressor: Object, loser: Object, witnesses: Object[]}} The outcome.
 */
export function fight(a, b, society, salt = 0) {
  const log = society.log;
  const aggressor = a.traits.volatility >= b.traits.volatility ? a : b;
  const loser = a.traits.grit < b.traits.grit ? a : b;
  const winner = loser === a ? b : a;
  const target = aggressor === a ? b : a;
  const hurtA = 0.2 + hashUnit(`${a.id}:${b.id}:${salt}:a`) * 0.3;
  const hurtB = 0.2 + hashUnit(`${a.id}:${b.id}:${salt}:b`) * 0.3;
  log.record('event', aggressor.id, `${aggressor.name} and ${target.name} come to blows.`, { phase: 'fight', with: target.id });
  injure(a, hurtA, `a fight with ${b.name}`, society);
  injure(b, hurtB, `a fight with ${a.name}`, society);
  loser.needs.safety = Math.max(0, loser.needs.safety - 0.2);
  loser.remember(`${winner.name} got the better of me.`);

  const witnesses = [];
  const r2 = WITNESS_RANGE * WITNESS_RANGE;
  const others = [];
  for (const w of society.agents) {
    if (w === a || w === b) continue;
    others.push(w);
    if (w.position.distanceToSquared(aggressor.position) < r2) witnesses.push(w);
  }
  const t = society.elapsed;
  for (const w of witnesses) {
    w.remember(`I saw ${aggressor.name} fight ${target.name}.`);
    w.notes.push({ about: aggressor.id, text: `${aggressor.name} started a fight with ${target.name}. I saw it.`, t });
    if (w.notes.length > NOTE_LIMIT) w.notes.shift();
    w.needs.safety = Math.max(0, w.needs.safety - 0.05);
  }
  // Word travels: everyone thinks less of whoever started it, more so the more who saw.
  const drop = Math.min(0.3, 0.05 * witnesses.length);
  if (drop > 0) for (const o of others) o.bond(aggressor, -drop);
  if (witnesses.length) log.record('event', null, `${witnesses.length} saw ${aggressor.name} start it.`, { phase: 'fight', about: aggressor.id, witnesses: witnesses.map((w) => w.id) });
  return { aggressor, loser, witnesses };
}
