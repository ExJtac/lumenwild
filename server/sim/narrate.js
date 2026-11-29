/**
 * @file The narrator: one model pass over the day's data returns field
 * notes in the voice of a researcher observing a settlement of autonomous
 * minds, three falsifiable hypotheses, and an X thread. Without a key, or
 * when the model fails, a plain template says what the numbers say.
 * @module server/sim/narrate
 */

import { requestText, CONFIG, modelConfigured } from '../model.js';

/** Longest reply accepted. @type {number} */
const LIMIT = 9000;

/** @param {number} x Number. @returns {string} Two decimals. */
const num = (x) => (Number(x) || 0).toFixed(2);

/**
 * The data the model is handed: compact, specific, no numbers it does not need.
 * @param {Object} d The dossier.
 * @returns {string} Prompt text.
 */
export function buildNarratePrompt(d) {
  const w = d.world;
  const people = d.people.map((p) => `- ${p.name} (${p.role}): ${p.mood}, ${p.feeling}, morale ${num(p.morale)}, regards the Leader ${num(p.opinionOfLeader)}${p.relationships.partner ? `, partner ${p.relationships.partner}` : ''}${p.relationships.rivals.length ? `, rivals ${p.relationships.rivals.join('/')}` : ''}${p.jailed ? ', jailed' : ''}; ${p.quotes.slice(-2).map((q) => `"${q}"`).join(' ')}`).join('\n');
  const decisions = d.decisions.slice(-8).map((r) => `- ${r.title} (${r.kind}, ${r.by && r.by.name}): ${r.detail}; effects: ${(r.deltas || []).map((h) => `${h.label} ${h.chips.join(', ') || 'none'}`).join('; ') || 'too soon'}`).join('\n');
  const events = d.events.notable.slice(-25).map((e) => `- [${e.kind}] ${e.text}`).join('\n');
  return [
    `You are a field researcher keeping a daily journal on Lumenwild, a settlement of ${w.population} people who each have a mind of their own, an economy, a council, and a Leader who mostly watches. Day ${d.day}, ${d.calendar}. Their day lasts ${d.pace.realHoursPerDay} real hours.`,
    `Numbers: structures built ${w.built} (queued ${w.queued}); stores ${Object.entries(w.stock).map(([k, v]) => `${k} ${v}`).join(', ')}; animals ${Object.entries(w.animals || {}).map(([k, v]) => `${k} ${v}`).join(', ') || 'none'}; morale ${num(w.morale)}, health ${num(w.health)}, hope ${num(w.hope)}; jailed ${w.jailed}, exiled ${w.exiled}; Leader standing ${num(w.standing)}.`,
    `Indices: ${Object.entries(d.indices).map(([k, v]) => `${k} ${num(v)}`).join(', ')}. Meaning: ${Object.entries(d.definitions).map(([k, v]) => `${k} = ${v}`).join(' ')}`,
    `Counts today: ${JSON.stringify(d.counts)}.`,
    'People:', people, 'Decisions:', decisions || '(none)', 'Notable events:', events || '(none)',
    '',
    'Write, as JSON only: {"narrative": "250-400 words of plain, specific field notes about what actually happened and what it suggests about how this society works — name people, cite numbers, no hype, no claims about consciousness", "hypotheses": ["three falsifiable hypotheses, each stating what tomorrow would confirm or refute it"], "thread": ["5 to 7 posts under 280 characters each that a viewer could post as-is on X, first one hooks, name the people, never mention models or that they are AI products"]}',
  ].join('\n');
}

/**
 * Pull a JSON object out of model text.
 * @param {string} text Raw reply.
 * @returns {Object|null} Parsed or null.
 */
function extract(text) {
  if (typeof text !== 'string') return null;
  const a = text.indexOf('{'), b = text.lastIndexOf('}');
  if (a < 0 || b <= a) return null;
  try { return JSON.parse(text.slice(a, b + 1)); } catch { return null; }
}

/**
 * The template used when no model answers.
 * @param {Object} d The dossier.
 * @returns {{narrative: string, hypotheses: string[], thread: string[]}} Prose from the numbers.
 */
export function templateNarrative(d) {
  const w = d.world;
  const busiest = [...d.people].sort((a, b) => b.mindThoughts - a.mindThoughts)[0];
  const lowest = [...d.people].sort((a, b) => a.morale - b.morale)[0];
  const narrative = `Day ${d.day}. The settlement holds ${w.population} people and ${w.built} finished structures with ${w.queued} still queued. Stores stand at ${Object.entries(w.stock).map(([k, v]) => `${k} ${v}`).join(', ')}. Mean morale is ${num(w.morale)} and health ${num(w.health)}. ${d.counts.entries} events were recorded, ${d.counts.council} of them council business; ${d.indices.sittings} sittings resolved. Contribution inequality (Gini) is ${num(d.indices.contributionGini)} and the cooperation index ${num(d.indices.cooperationIndex)}. ${busiest ? `${busiest.name} thought the most (${busiest.mindThoughts} thoughts).` : ''} ${lowest ? `${lowest.name} carries the lowest morale (${num(lowest.morale)}).` : ''} ${w.jailed ? `${w.jailed} in jail.` : 'Nobody is in jail.'}`;
  const hypotheses = [
    'If stores keep rising while morale falls, work is being done at the cost of rest: tomorrow\'s energy means should be lower and need events higher.',
    'The person with the lowest morale will be the next to appear in a social conflict or a dissent sweep; tomorrow\'s law and social events will name them.',
    'A resolved council sitting changes behaviour within a day: the enacted option\'s action should show a higher share of work events tomorrow.',
  ];
  const thread = [
    `Lumenwild, day ${d.day}: ${w.population} people with minds of their own, ${w.built} buildings up, morale ${num(w.morale)}. Nobody scripts them.`,
    `Stores today: ${Object.entries(w.stock).map(([k, v]) => `${k} ${v}`).join(', ')}. ${d.counts.work} work events, ${d.counts.social} social ones.`,
    busiest ? `${busiest.name} was the day's thinker: ${busiest.mindThoughts} thoughts. Latest: "${(busiest.quotes.slice(-1)[0] || '').slice(0, 160)}"` : `${d.counts.thoughts} thoughts recorded.`,
    `Council: ${d.indices.sittings} sittings resolved, holdout rate ${num(d.indices.holdoutRate)}, Leader standing ${num(w.standing)}.`,
    `Inequality of contribution (Gini) ${num(d.indices.contributionGini)}; cooperation index ${num(d.indices.cooperationIndex)}. Watch how these move.`,
  ];
  return { narrative, hypotheses, thread };
}

/**
 * Narrate the day.
 * @param {Object} d The dossier.
 * @param {Object} [options] { request?: function(string, Object): Promise<string|null> } for tests.
 * @returns {Promise<{narrative: string, hypotheses: string[], thread: string[], local: boolean}>} Prose.
 */
export async function narrate(d, options = {}) {
  const request = options.request || requestText;
  const fallback = { ...templateNarrative(d), local: true };
  if (!options.request && !modelConfigured()) return fallback;
  let text = null;
  try { text = await request(buildNarratePrompt(d), { maxTokens: 1400, limit: LIMIT, temperature: 0.7, models: CONFIG.mindModels, noReasoning: true }); } catch { text = null; }
  const j = extract(text);
  if (!j || typeof j.narrative !== 'string' || j.narrative.trim().length < 80) return fallback;
  const clean = (arr, max, len) => (Array.isArray(arr) ? arr.filter((s) => typeof s === 'string' && s.trim()).map((s) => s.trim().slice(0, len)).slice(0, max) : []);
  return {
    narrative: j.narrative.trim().slice(0, 4000),
    hypotheses: clean(j.hypotheses, 3, 400).length ? clean(j.hypotheses, 3, 400) : fallback.hypotheses,
    thread: clean(j.thread, 7, 280).length >= 3 ? clean(j.thread, 7, 280) : fallback.thread,
    local: false,
  };
}
