/**
 * @file What the ledger measures, and how two measurements read as chips.
 *
 * Split from `ledger.js` so the record-keeping stays under its line budget.
 * `measure` reads the settlement as it stands — stores, mood, building,
 * people, health, hope — and `chips` turns the difference between two
 * measurements into short readable phrases: "stone +22", "morale low →
 * steady", "2 built", "1 pardoned". Pure functions; nothing here is kept.
 *
 * @module council/ledgerMeasure
 */

import { moraleWord } from './assembly.js';

/** Record kinds. @readonly @enum {string} */
export const KIND = Object.freeze({ COUNCIL: 'council', ENVELOPE: 'envelope', PARDON: 'pardon', AIM: 'aim' });

/** Stock keys that count as food. @type {ReadonlyArray<string>} */
const FOOD_KEYS = Object.freeze(['forage', 'grain', 'meat', 'fish', 'eggs', 'milk']);
/** Stock measures that get their own chip. @type {ReadonlyArray<string>} */
const STOCK_CHIPS = Object.freeze(['food', 'timber', 'stone', 'lumen']);
/** Morale words in rising order, for the tone of a chip. @type {ReadonlyArray<string>} */
const MORALE_ORDER = Object.freeze(['grim', 'low', 'steady', 'good', 'high']);
/** A mean health or hope must move this many hundredths to be a chip. @type {number} */
const MEAN_STEP = 3;

/** @param {number} n Value. @returns {number} Clamped to 0..1. */
const clamp = (n) => Math.max(0, Math.min(1, n));
/** @param {*} v Anything. @returns {number} The finite number, else 0. */
const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : 0);
/** @param {number} n Value. @returns {number} To three decimals. */
const round3 = (n) => Math.round(n * 1000) / 1000;
/** @param {number} n Integer. @returns {string} With its sign, e.g. "+22" or "-3". */
const signed = (n) => `${n > 0 ? '+' : ''}${n}`;
/** @param {number[]} values Numbers. @param {number} fallback For an empty list. @returns {number} The mean. */
const mean = (values, fallback) => (values.length ? values.reduce((s, v) => s + v, 0) / values.length : fallback);

/**
 * A measurement of nothing, for a society that cannot be read.
 * @returns {Object} Neutral measurement.
 */
export const emptyMeasure = () => ({ food: 0, timber: 0, stone: 0, lumen: 0, stockTotal: 0, morale: 0.5, built: 0, queued: 0, population: 0, jailed: 0, health: 1, hope: 0.5 });

/**
 * The settlement as it stands. Tolerates a bare or empty society.
 * @param {import('../agents/society.js').Society|Object|null} society The population.
 * @param {import('./envelope.js').Envelope|null} envelope The envelope, whose morale is used when present; else mean belonging.
 * @returns {{food:number,timber:number,stone:number,lumen:number,stockTotal:number,morale:number,built:number,queued:number,population:number,jailed:number,health:number,hope:number}} Measurement.
 */
export function measure(society, envelope) {
  const s = society || {};
  const agents = Array.isArray(s.agents) ? s.agents : [];
  const settlement = s.settlement || {};
  const stock = settlement.stock && typeof settlement.stock === 'object' ? settlement.stock : {};
  let food = 0, stockTotal = 0, jailed = 0;
  for (const key of FOOD_KEYS) food += num(stock[key]);
  for (const v of Object.values(stock)) stockTotal += num(v);
  for (const a of agents) if (a && a.jailed) jailed += 1;
  const morale = envelope && typeof envelope.morale === 'function'
    ? (a) => clamp(num(envelope.morale(a)))
    : (a) => clamp(num(a.needs && a.needs.belonging));
  return {
    food, timber: num(stock.timber), stone: num(stock.stone), lumen: num(stock.lumen), stockTotal,
    morale: round3(mean(agents.map(morale), 0.5)),
    built: settlement.built && typeof settlement.built.size === 'number' ? settlement.built.size : 0,
    queued: Array.isArray(settlement.queue) ? settlement.queue.length : 0,
    population: agents.length,
    jailed,
    health: round3(mean(agents.map((a) => (typeof a.health === 'number' ? clamp(a.health) : 1)), 1)),
    hope: round3(mean(agents.map((a) => clamp(num(a.affect && a.affect.hope))), 0.5)),
  };
}

/**
 * Readable chips for what moved between two measurements.
 * @param {Object} before Measurement at the decision.
 * @param {Object} after A later measurement.
 * @param {string} [kind] Record kind: on a pardon a freed prisoner reads as pardoned.
 * @returns {string[]} Chips such as 'stone +22', 'morale low → steady', '2 built', '1 pardoned'; empty when nothing moved.
 */
export function chips(before, after, kind) {
  if (!before || !after) return [];
  const out = [];
  let stockMoved = false;
  for (const key of STOCK_CHIPS) {
    const d = Math.round(num(after[key]) - num(before[key]));
    if (!d) continue;
    stockMoved = true;
    out.push(`${key} ${signed(d)}`);
  }
  const total = Math.round(num(after.stockTotal) - num(before.stockTotal));
  if (total && !stockMoved) out.push(`stores ${signed(total)}`);
  const m0 = moraleWord(num(before.morale)), m1 = moraleWord(num(after.morale));
  if (m0 !== m1) out.push(`morale ${m0} → ${m1}`);
  const built = num(after.built) - num(before.built);
  if (built > 0) out.push(`${built} built`);
  const pop = num(after.population) - num(before.population);
  if (pop) out.push(`${Math.abs(pop)} ${pop > 0 ? 'arrived' : 'gone'}`);
  const jailed = num(after.jailed) - num(before.jailed);
  if (jailed > 0) out.push(`${jailed} jailed`);
  else if (jailed < 0) out.push(`${-jailed} ${kind === KIND.PARDON ? 'pardoned' : 'freed'}`);
  const health = Math.round((num(after.health) - num(before.health)) * 100);
  if (Math.abs(health) >= MEAN_STEP) out.push(`health ${signed(health)}`);
  const hope = Math.round((num(after.hope) - num(before.hope)) * 100);
  if (Math.abs(hope) >= MEAN_STEP) out.push(`hope ${signed(hope)}`);
  return out;
}

/**
 * Whether a chip reads as good, bad or neither, for its colour.
 * @param {string} chip A chip from {@link chips}.
 * @returns {'up'|'down'|'flat'} Tone.
 */
export function chipTone(chip) {
  const m = /^morale (\w+) → (\w+)$/.exec(chip);
  if (m) return MORALE_ORDER.indexOf(m[2]) > MORALE_ORDER.indexOf(m[1]) ? 'up' : 'down';
  if (/\+\d|built|pardoned|freed|arrived/.test(chip)) return 'up';
  if (/-\d|jailed|gone/.test(chip)) return 'down';
  return 'flat';
}
