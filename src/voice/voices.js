/**
 * @file Which voice each inhabitant speaks with.
 *
 * The English voices Kokoro ships, and a deterministic assignment: every
 * persona takes the slot its id hashes to within the pool its pronouns allow,
 * walking past slots already taken, so the eighteen never share a voice and
 * Vashti always sounds like Vashti. Pure; loads under Node.
 *
 * @module voice/voices
 */

import { PERSONAS } from '../agents/personas.js';

/** The English voices the model ships, in the model card's order. @type {ReadonlyArray<string>} */
export const KOKORO_VOICES = Object.freeze([
  'af_heart', 'af_alloy', 'af_aoede', 'af_bella', 'af_jessica', 'af_kore', 'af_nicole', 'af_nova', 'af_river', 'af_sarah', 'af_sky',
  'am_adam', 'am_echo', 'am_eric', 'am_fenrir', 'am_liam', 'am_michael', 'am_onyx', 'am_puck', 'am_santa',
  'bf_alice', 'bf_emma', 'bf_isabella', 'bf_lily', 'bm_daniel', 'bm_fable', 'bm_george', 'bm_lewis',
]);

/**
 * FNV-1a over a string.
 * @param {string} text Any string.
 * @returns {number} Unsigned 32-bit hash.
 */
export function hashId(text) {
  let h = 2166136261;
  const s = String(text);
  for (let i = 0; i < s.length; i += 1) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  return h >>> 0;
}

/**
 * The voices open to a set of pronouns: feminine voices for she/her,
 * masculine for he/him, every voice otherwise.
 * @param {string} pronouns e.g. "she/her".
 * @param {ReadonlyArray<string>} [voices] The available set.
 * @returns {string[]} A non-empty pool, in the set's order.
 */
export function poolFor(pronouns, voices = KOKORO_VOICES) {
  const p = String(pronouns || '').toLowerCase();
  const pick = /\bshe\b/.test(p) ? /^[a-z]f_/ : /\bhe\b/.test(p) ? /^[a-z]m_/ : null;
  const pool = pick ? voices.filter((v) => pick.test(v)) : voices.slice();
  return pool.length ? pool : voices.slice();
}

/**
 * Give every persona a distinct voice: each takes the slot its id hashes to
 * within its pool and walks forward past slots already taken. Deterministic
 * for a given persona order and voice set.
 * @param {ReadonlyArray<{id: string, pronouns: string}>} personas Who needs a voice.
 * @param {ReadonlyArray<string>} [voices] The available set.
 * @returns {Map<string, string>} Persona id to voice id.
 */
export function assignVoices(personas, voices = KOKORO_VOICES) {
  const taken = new Set();
  const table = new Map();
  for (const p of personas) {
    const pool = poolFor(p.pronouns, voices);
    if (!pool.length) continue;
    let k = hashId(p.id) % pool.length;
    for (let tries = 0; tries < pool.length && taken.has(pool[k]); tries += 1) k = (k + 1) % pool.length;
    table.set(p.id, pool[k]);
    taken.add(pool[k]);
  }
  return table;
}

/** Assignment tables by voice set. @type {WeakMap<ReadonlyArray<string>, Map<string, string>>} */
const tables = new WeakMap();

/**
 * The cached settlement-wide assignment for a voice set.
 * @param {ReadonlyArray<string>} voices The available set.
 * @returns {Map<string, string>} Persona id to voice id.
 */
function tableFor(voices) {
  let table = tables.get(voices);
  if (!table) { table = assignVoices(PERSONAS, voices); tables.set(voices, table); }
  return table;
}

/**
 * The voice a persona speaks with: their slot in the settlement's assignment,
 * or for a stranger a pronoun-respecting pick by the hash of their id.
 * @param {?{id: string, pronouns?: string}} persona Who is speaking.
 * @param {ReadonlyArray<string>} [voices] The available set.
 * @returns {string} A voice id from the set.
 */
export function voiceFor(persona, voices = KOKORO_VOICES) {
  const set = Array.isArray(voices) && voices.length ? voices : KOKORO_VOICES;
  if (!persona || !persona.id) return set[0];
  const known = tableFor(set).get(persona.id);
  if (known) return known;
  const pool = poolFor(persona.pronouns, set);
  return pool[hashId(persona.id) % pool.length];
}

/**
 * The voices a loaded engine reports, in the model card's order; the full
 * list when it reports nothing recognisable.
 * @param {Object} engine A KokoroTTS instance (its `voices` getter is a table keyed by id).
 * @returns {ReadonlyArray<string>} Voice ids.
 */
export function availableVoices(engine) {
  let table = null;
  try { table = engine && engine.voices && typeof engine.voices === 'object' ? engine.voices : null; } catch { table = null; }
  const set = table ? KOKORO_VOICES.filter((v) => v in table) : [];
  return set.length ? Object.freeze(set) : KOKORO_VOICES;
}
