/**
 * @file Emotion from words, on the host. A small local classifier — loaded
 * through `hf.js`, so it is optional and never required — reads a thought or
 * a reply and names one of the seven basic emotions with a lexicon word the
 * affect can take; `lexiconEmotion` does the same by scanning the text for
 * feeling words when no model is there. Nothing here throws and nothing
 * blocks a tick: `classify` is a promise the caller lets resolve on its own.
 *
 * Model: `onnx-community/emotion-english-distilroberta-base-ONNX`, the
 * j-hartmann distilroberta emotion classifier converted for transformers.js
 * (`onnx/model_quantized.onnx`, `tokenizer.json`; ~80 MB, cached under
 * `DATA_DIR/models`). Its labels — anger, disgust, fear, joy, neutral,
 * sadness, surprise — are EMOTIONS exactly. The 28 GoEmotions labels of
 * `SamLowe/roberta-base-go_emotions-onnx` are mapped too, so `setModel` can
 * point at either.
 *
 * @module server/sim/emotion
 */

import { loadTransformers } from './hf.js';
import { LEXICON, AMBIGUOUS, normalizeFeeling, lookupFeeling, tokenFeeling } from '../../src/agents/feelings.js';

/** The default classifier on the Hub. @type {string} */
export const DEFAULT_MODEL = 'onnx-community/emotion-english-distilroberta-base-ONNX';

/**
 * Classifier labels to `[emotion, lexicon word]`: the seven basic labels, the
 * 28 GoEmotions labels, and the odd label other emotion models use. A label
 * missing here still resolves when it is itself a lexicon word.
 * @type {Readonly<Object<string, [string, string]>>}
 */
export const LABELS = Object.freeze({
  anger: ['anger', 'angry'], disgust: ['disgust', 'disgusted'], fear: ['fear', 'afraid'], joy: ['joy', 'glad'],
  neutral: ['neutral', 'steady'], sadness: ['sadness', 'sad'], surprise: ['surprise', 'surprised'],
  admiration: ['joy', 'admiring'], amusement: ['joy', 'amused'], annoyance: ['anger', 'annoyed'], approval: ['joy', 'approving'],
  caring: ['joy', 'caring'], confusion: ['surprise', 'confused'], curiosity: ['surprise', 'curious'], desire: ['joy', 'eager'],
  disappointment: ['sadness', 'disappointed'], disapproval: ['disgust', 'disapproving'], embarrassment: ['sadness', 'embarrassed'],
  excitement: ['joy', 'excited'], gratitude: ['joy', 'grateful'], grief: ['sadness', 'grieving'], love: ['joy', 'loving'],
  nervousness: ['fear', 'nervous'], optimism: ['joy', 'hopeful'], pride: ['joy', 'proud'], realization: ['neutral', 'thoughtful'],
  relief: ['joy', 'relieved'], remorse: ['sadness', 'remorseful'],
  happy: ['joy', 'happy'], sad: ['sadness', 'sad'], angry: ['anger', 'angry'], fearful: ['fear', 'fearful'],
  surprised: ['surprise', 'surprised'], disgusted: ['disgust', 'disgusted'], calm: ['neutral', 'calm'],
});

/** Recent texts remembered, so a repeated line costs nothing. @type {number} */
const CACHE_LIMIT = 64;
/** Characters of text handed to the model; a thought is two to four sentences. @type {number} */
const MAX_CHARS = 400;
/** After a failed load, wait this long before trying again. @type {number} */
const RETRY_MS = 10 * 60 * 1000;
/** Words that turn the feeling after them on its head; the scan skips what follows. @type {ReadonlySet<string>} */
const NEGATIONS = new Set(['not', 'never', 'no', 'hardly', 'nothing', 'without']);
/** Lexicon phrases, for the sentence scan. @type {ReadonlyArray<string>} */
const PHRASES = Object.freeze(Object.keys(LEXICON).filter((w) => w.includes(' ')));

let model = DEFAULT_MODEL;
/** A loader standing in for `loadTransformers`, for tests and hosts with their own. @type {?function(): Promise<Object|null>} */
let loader = null;
/** The load in progress. @type {?Promise<?Function>} */
let pending = null;
/** The classifier once loaded. @type {?Function} */
let ready = null;
let retryAt = 0;
const cache = new Map();
const stats = { calls: 0, hits: 0, loads: 0, failures: 0 };

/** Forget the pipeline and the cache, so the next call loads afresh. @returns {void} */
function reset() {
  pending = null;
  ready = null;
  retryAt = 0;
  cache.clear();
}

/**
 * Use a different loader in place of `loadTransformers` (null restores it).
 * @param {?function(): Promise<Object|null>} fn Resolves to a module with `pipeline`, or to null.
 * @returns {void}
 */
export function setLoader(fn) {
  loader = typeof fn === 'function' ? fn : null;
  reset();
}

/**
 * Point at another text-classification model on the Hub.
 * @param {string} id Model id; empty restores the default.
 * @returns {void}
 */
export function setModel(id) {
  model = typeof id === 'string' && id.trim() ? id.trim() : DEFAULT_MODEL;
  reset();
}

/**
 * Map a classifier label onto an emotion and a lexicon word.
 * @param {*} label The model's label text.
 * @returns {?{emotion: string, word: string}} Mapping, or null for a label nothing here knows.
 */
export function labelToFeeling(label) {
  const key = normalizeFeeling(label).replace(/^label\s*/, '');
  if (!key) return null;
  const known = LABELS[key];
  if (known) return { emotion: known[0], word: known[1] };
  const entry = lookupFeeling(key);
  return entry ? { emotion: entry.emotion, word: entry.word } : null;
}

/**
 * The classifier, loading it once. Null when there is no model, and null
 * again without another attempt until `RETRY_MS` has passed.
 * @returns {Promise<?Function>} The pipeline or null.
 */
function getPipeline() {
  if (ready) return Promise.resolve(ready);
  if (pending) return pending;
  if (Date.now() < retryAt) return Promise.resolve(null);
  stats.loads += 1;
  const id = model;
  pending = (async () => {
    try {
      const tf = await (loader || loadTransformers)();
      if (!tf || typeof tf.pipeline !== 'function') return null;
      const run = await tf.pipeline('text-classification', id, { dtype: 'q8' });
      return typeof run === 'function' ? run : null;
    } catch {
      return null;
    }
  })().then((run) => {
    pending = null;
    if (run && id === model) ready = run;
    else { stats.failures += 1; retryAt = Date.now() + RETRY_MS; }
    return ready;
  });
  return pending;
}

/**
 * The top `{label, score}` of a pipeline result, whatever its nesting.
 * @param {*} out Pipeline output.
 * @returns {?{label: string, score: number}} The first classification or null.
 */
function topOf(out) {
  let v = out;
  while (Array.isArray(v)) v = v[0];
  return v && typeof v === 'object' && typeof v.label === 'string' ? v : null;
}

/**
 * Name the emotion in a text with the model. Cached for recent texts.
 * @param {*} text A thought or a spoken reply.
 * @returns {Promise<?{emotion: string, word: string, score: number}>} The emotion, a lexicon word for it and the model's confidence; null when there is no model, no text, or the label is unknown.
 */
export async function classify(text) {
  const clean = typeof text === 'string' ? text.replace(/\s+/g, ' ').trim().slice(0, MAX_CHARS) : '';
  if (!clean) return null;
  stats.calls += 1;
  const key = clean.toLowerCase();
  const cached = cache.get(key);
  if (cached) {
    cache.delete(key);
    cache.set(key, cached);
    stats.hits += 1;
    return { ...cached };
  }
  try {
    const run = await getPipeline();
    if (!run) return null;
    const top = topOf(await run(clean, { top_k: 1 }));
    const mapped = top ? labelToFeeling(top.label) : null;
    if (!mapped) return null;
    const score = Number.isFinite(top.score) ? Math.max(0, Math.min(1, top.score)) : 0.5;
    const result = Object.freeze({ emotion: mapped.emotion, word: mapped.word, score });
    cache.set(key, result);
    if (cache.size > CACHE_LIMIT) cache.delete(cache.keys().next().value);
    return { ...result };
  } catch {
    return null;
  }
}

/**
 * Name the emotion in a text from the feeling words in it: the no-model
 * fallback. Phrases and words are tallied by emotion, neutral words count
 * half, a word right after "not" or "never" is skipped, and words with an
 * everyday non-feeling sense are ignored.
 * @param {*} text A thought or a spoken reply.
 * @returns {?{emotion: string, word: string, score: number}} The loudest emotion, its first word in the text, and a confidence (0.5 for one word, up to 1 for three); null when nothing in the text is a feeling.
 */
export function lexiconEmotion(text) {
  const s = normalizeFeeling(text);
  if (!s) return null;
  const tally = new Map();
  const note = (entry) => {
    const t = tally.get(entry.emotion) || { hits: 0, word: entry.word };
    t.hits += 1;
    tally.set(entry.emotion, t);
  };
  const padded = ` ${s} `;
  for (const phrase of PHRASES) if (padded.includes(` ${phrase} `)) note(LEXICON[phrase]);
  const tokens = s.split(' ');
  for (let i = 0; i < tokens.length; i += 1) {
    const token = tokens[i];
    if (AMBIGUOUS.has(token) || (i > 0 && NEGATIONS.has(tokens[i - 1]))) continue;
    const entry = tokenFeeling(token);
    if (entry) note(entry);
  }
  let best = null;
  let bestWeight = 0;
  for (const [emotion, t] of tally) {
    const weight = t.hits * (emotion === 'neutral' ? 0.5 : 1);
    // A tie goes to the named emotion over neutral: "calm, but bitter" is bitter.
    const wins = weight > bestWeight || (weight === bestWeight && best && best.emotion === 'neutral' && emotion !== 'neutral');
    if (wins) { bestWeight = weight; best = { emotion, word: t.word, score: Math.min(1, 0.5 + 0.25 * (t.hits - 1)) }; }
  }
  return best;
}

/**
 * How the classifier is doing, for `/api/world`.
 * @returns {{model: string, ready: boolean, cached: number, calls: number, hits: number, loads: number, failures: number}} Counters.
 */
export function emotionStats() {
  return { model, ready: Boolean(ready), cached: cache.size, ...stats };
}
