/**
 * @file Semantic memory for the inhabitants' minds, on the host.
 *
 * Every chronicle line becomes a memory: the text, who it was by, who it
 * names, and a vector. Recall ranks memories against a query by cosine
 * similarity with a mild bonus for recency and a small one for lines by or
 * about the person remembering, and returns short dated lines the mind prompt
 * quotes as "You remember: …". Vectors come from `Xenova/all-MiniLM-L6-v2`
 * through transformers.js when the optional package is installed and
 * `HF_LOCAL` is not 0, embedded in batches in the background, never on the
 * simulation tick. Until the model is ready, and for good when it is missing
 * or fails, a deterministic hashed bag of words stands in. Nothing here
 * throws, and `remember` never waits.
 *
 * @module server/sim/memory
 */

import { loadTransformers } from './hf.js';

/** Memories kept. @type {number} */
export const CAPACITY = 3000;
/** Dimensions of the hashed fallback space. @type {number} */
export const HASH_DIMS = 256;
/** The sentence embedding model. @type {string} */
export const MODEL = 'Xenova/all-MiniLM-L6-v2';
/** Longest recalled line, matching `MIND_LIMITS.memory` in the mind route. @type {number} */
export const LINE = 160;
/** In-game seconds per day as the log counts them; texts per model call; longest text kept; model failures in a row before the hashed space takes over for good. */
const DAY = 1440, BATCH = 16, TEXT = 320, STRIKES = 3;
/** Score shaping: the recency bonus when brand new and its half-life in in-game seconds, the by-or-about bonus, and the similarity floor per space. @readonly */
const SHAPE = Object.freeze({ recency: 0.08, halfLife: DAY, who: 0.05, floor: { hashed: 0.02, minilm: 0.25 } });
/** Words that carry no meaning of their own. @type {ReadonlySet<string>} */
const STOP = new Set('a an the and or but of to in on at for with by from as is are was were be been being it its this that these those i me my we our you your he him his she her they them their not no nor so if then than too very just up down out into over about again all any some has have had do does did will would can could should there here what when where who how now'.split(' '));

/**
 * Lowercase word tokens with stopwords removed and plural or tense endings trimmed.
 * @param {string} text Any text.
 * @returns {string[]} Tokens.
 */
export function tokenize(text) {
  const out = [];
  for (const raw of String(text).toLowerCase().split(/[^a-z0-9']+/)) {
    let w = raw.replace(/'s$/, '').replace(/'/g, '');
    if (w.length < 2 || STOP.has(w)) continue;
    if (w.length > 5 && /(ing|ed)$/.test(w)) w = w.replace(/(ing|ed)$/, '');
    else if (w.length > 3 && /ies$/.test(w)) w = w.replace(/ies$/, 'y');
    else if (w.length > 3 && /[^s]s$/.test(w)) w = w.slice(0, -1);
    out.push(w);
  }
  return out;
}

/**
 * Scale a vector to unit length in place; a zero vector stays zero.
 * @param {Float32Array} v Vector. @returns {Float32Array} The same vector.
 */
function normalise(v) {
  let sum = 0;
  for (let i = 0; i < v.length; i += 1) sum += v[i] * v[i];
  if (sum > 0) { const k = 1 / Math.sqrt(sum); for (let i = 0; i < v.length; i += 1) v[i] *= k; }
  return v;
}

/**
 * Cosine similarity of two unit vectors; 0 when either is missing or their sizes differ.
 * @param {Float32Array} a One. @param {Float32Array} b Other. @returns {number} Similarity.
 */
export function cosine(a, b) {
  if (!a || !b || a.length !== b.length) return 0;
  let dot = 0;
  for (let i = 0; i < a.length; i += 1) dot += a[i] * b[i];
  return dot;
}

/**
 * The people an entry's data names (`about`, `with`, `speaker`, …): every short string one level down.
 * @param {*} data Entry data. @returns {Set<string>} Names.
 */
const mentionsOf = (data) => new Set(data && typeof data === 'object' ? Object.values(data).flat().filter((x) => typeof x === 'string' && x.length <= 40) : []);

export class HashedEmbedder {
  /** Deterministic hashed bag of words: no model, no wait, the same vector every time. */
  constructor() { this.name = 'hashed'; this.dims = HASH_DIMS; this.ready = true; this.failed = false; }

  /**
   * FNV-1a picks each token's bucket and a sign, so collisions cancel as often as they add.
   * @param {string} text Any text.
   * @returns {Float32Array} A unit vector (zero when nothing but stopwords).
   */
  embedOne(text) {
    const v = new Float32Array(HASH_DIMS);
    for (const word of tokenize(text)) {
      let h = 0x811c9dc5;
      for (let i = 0; i < word.length; i += 1) { h ^= word.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
      v[h % HASH_DIMS] += (h >>> 8) & 1 ? 1 : -1;
    }
    return normalise(v);
  }

  /** @param {string[]} texts Texts. @returns {Promise<Float32Array[]>} Vectors. */
  embed(texts) { return Promise.resolve(texts.map((t) => this.embedOne(t))); }

  /** Nothing to load. @returns {Promise<boolean>} Always true. */
  start() { return Promise.resolve(true); }
}

export class MiniLmEmbedder {
  /** @param {Object} [options] { load: () => Promise<Object|null> (default: the hf.js door), model: string }. */
  constructor(options = {}) {
    const load = typeof options.load === 'function' ? options.load : loadTransformers;
    Object.assign(this, { name: 'minilm', model: options.model || MODEL, load, extractor: null, ready: false, failed: false, strikes: 0, starting: null });
  }

  /**
   * Load the pipeline once. Never rejects; a missing or broken package leaves `failed` set.
   * @returns {Promise<boolean>} Whether the model is usable.
   */
  start() {
    if (!this.starting) {
      this.starting = (async () => {
        try {
          const m = await this.load();
          if (!m || typeof m.pipeline !== 'function') throw new Error('transformers unavailable');
          this.extractor = await m.pipeline('feature-extraction', this.model, { dtype: 'q8' });
          this.ready = typeof this.extractor === 'function';
        } catch { this.ready = false; }
        this.failed = !this.ready;
        return this.ready;
      })();
    }
    return this.starting;
  }

  /**
   * Mean-pooled, L2-normalised sentence vectors. Never rejects; `STRIKES` failures in a row retire the model.
   * @param {string[]} texts Texts.
   * @returns {Promise<Float32Array[]|null>} One vector per text, or null when the model cannot answer.
   */
  async embed(texts) {
    if (!this.ready || !texts.length) return null;
    try {
      const out = await this.extractor(texts, { pooling: 'mean', normalize: true });
      const dims = out && out.dims ? out.dims[out.dims.length - 1] : 0;
      if (!dims || !out.data || out.data.length !== texts.length * dims) throw new Error('bad tensor');
      this.strikes = 0;
      return texts.map((_, i) => normalise(Float32Array.from(out.data.subarray(i * dims, (i + 1) * dims))));
    } catch {
      this.strikes += 1;
      if (this.strikes >= STRIKES) { this.ready = false; this.failed = true; }
      return null;
    }
  }
}

export class Memory {
  /** @param {Object} [options] { embedder: MiniLmEmbedder|null (null: hashed only), capacity, daySeconds }. */
  constructor(options = {}) {
    this.hashed = new HashedEmbedder();
    this.embedder = options.embedder === undefined ? new MiniLmEmbedder() : options.embedder;
    this.capacity = Math.max(1, Math.trunc(options.capacity) || CAPACITY);
    this.daySeconds = options.daySeconds > 0 ? options.daySeconds : DAY;
    /** The ring, oldest first, its ids, and the memories still waiting for a model vector. */
    this.ring = []; this.ids = new Set(); this.queue = []; this.inFlight = 0; this.draining = false;
  }

  /**
   * Keep one chronicle entry. Cheap and synchronous: the hashed vector is made now; the model vector arrives in the background.
   * @param {Object} entry `{ id, t, who, kind, text, data }` as `EventLog` records it.
   * @returns {boolean} Whether it was kept.
   */
  remember(entry) {
    if (!entry || typeof entry.text !== 'string') return false;
    const text = entry.text.replace(/\s+/g, ' ').trim().slice(0, TEXT);
    if (!text) return false;
    const id = typeof entry.id === 'number' ? entry.id : null;
    if (id !== null && this.ids.has(id)) return false;
    const m = { id, t: Number.isFinite(entry.t) ? entry.t : 0, who: typeof entry.who === 'string' ? entry.who : '', kind: typeof entry.kind === 'string' ? entry.kind : '', text, mentions: mentionsOf(entry.data), h: this.hashed.embedOne(text), v: null };
    this.ring.push(m);
    if (id !== null) this.ids.add(id);
    if (this.ring.length > this.capacity) { const old = this.ring.shift(); if (old.id !== null) this.ids.delete(old.id); }
    if (this.embedder && !this.embedder.failed) { this.queue.push(m); if (this.queue.length > this.capacity) this.queue.shift(); this.drain(); }
    return true;
  }

  /**
   * Remember a restored log on boot, oldest first; entries already here are skipped.
   * @param {Array<Object>} entries `EventLog.entries`.
   * @returns {number} How many were kept.
   */
  prime(entries) {
    if (!Array.isArray(entries)) return 0;
    return [...entries].sort((a, b) => ((a && a.t) || 0) - ((b && b.t) || 0)).reduce((n, e) => n + (this.remember(e) ? 1 : 0), 0);
  }

  /**
   * Embed queued memories with the model, a batch at a time, off the tick. Never rejects.
   * @returns {Promise<void>} Resolves when the queue is empty.
   */
  async drain() {
    if (this.draining || !this.embedder) return;
    this.draining = true;
    try {
      if (!(await this.embedder.start())) { this.queue.length = 0; return; }
      while (this.queue.length) {
        const batch = this.queue.splice(0, BATCH);
        this.inFlight = batch.length;
        const vecs = await this.embedder.embed(batch.map((m) => m.text));
        this.inFlight = 0;
        if (vecs) batch.forEach((m, i) => { if (vecs[i]) m.v = vecs[i]; });
        else if (this.embedder.failed) this.queue.length = 0;
      }
    } catch { this.queue.length = 0; } finally { this.inFlight = 0; this.draining = false; }
  }

  /** @returns {{embedder: 'minilm'|'hashed', size: number, pending: number}} Where things stand. */
  status() {
    const minilm = Boolean(this.embedder && this.embedder.ready);
    return { embedder: minilm ? 'minilm' : 'hashed', size: this.ring.length, pending: this.queue.length + this.inFlight };
  }

  /**
   * Score every memory against a query and keep the best, one per distinct text.
   * @param {Float32Array|null} qv Model-space query, or null for the hashed space throughout. @param {Float32Array} qh Hashed-space query.
   * @param {Object} opts { who, limit, now }. @returns {Array<{m: Object, score: number}>} Best first.
   */
  rank(qv, qh, opts) {
    const who = typeof opts.who === 'string' ? opts.who.trim() : '';
    const limit = Math.max(1, Math.min(20, Math.trunc(opts.limit) || 5));
    const now = Number.isFinite(opts.now) ? opts.now : (this.ring.length ? this.ring[this.ring.length - 1].t : 0);
    const named = who ? new RegExp(`\\b${who.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i') : null;
    const scored = [];
    for (const m of this.ring) {
      const model = Boolean(qv && m.v);
      const sim = model ? cosine(qv, m.v) : cosine(qh, m.h);
      if (sim < SHAPE.floor[model ? 'minilm' : 'hashed']) continue;
      const about = who && (m.who === who || m.mentions.has(who) || named.test(m.text)) ? SHAPE.who : 0;
      scored.push({ m, score: sim + about + SHAPE.recency * 0.5 ** (Math.max(0, now - m.t) / SHAPE.halfLife) });
    }
    scored.sort((a, b) => b.score - a.score || b.m.t - a.m.t);
    const out = [], seen = new Set();
    for (const s of scored) if (!seen.has(s.m.text) && out.length < limit) { seen.add(s.m.text); out.push(s); }
    return out;
  }

  /**
   * Ranked memories without waiting, in the hashed space (the model space needs `recall`).
   * @param {string} query Any text. @param {Object} [opts] { who, limit = 5, now }.
   * @returns {Array<Object>} `{ id, t, who, kind, text, score }`, best first.
   */
  search(query, opts = {}) {
    if (!this.ring.length || typeof query !== 'string' || !query.trim()) return [];
    return this.rank(null, this.hashed.embedOne(query), opts || {}).map(({ m, score }) => ({ id: m.id, t: m.t, who: m.who, kind: m.kind, text: m.text, score }));
  }

  /**
   * What comes to mind, as dated lines, without waiting: hashed space only.
   * @param {string} query Any text. @param {Object} [opts] { who, limit = 5, now }.
   * @returns {string[]} Lines like "Day 3 · 14:05 — text", at most `LINE` chars each.
   */
  recallSync(query, opts = {}) { return this.search(query, opts).map((r) => this.line(r)); }

  /**
   * What comes to mind, as dated lines: the model's space when it is ready, the hashed space otherwise. Never rejects; `[]` on any trouble.
   * @param {string} query Any text. @param {Object} [opts] { who, limit = 5, now }.
   * @returns {Promise<string[]>} Lines like "Day 3 · 14:05 — text", at most `LINE` chars each.
   */
  async recall(query, opts = {}) {
    try {
      if (!this.ring.length || typeof query !== 'string' || !query.trim()) return [];
      const qh = this.hashed.embedOne(query);
      let qv = null;
      if (this.embedder && this.embedder.ready) { const vecs = await this.embedder.embed([query.slice(0, TEXT)]); qv = vecs && vecs[0] ? vecs[0] : null; }
      return this.rank(qv, qh, opts || {}).map(({ m }) => this.line(m));
    } catch { return []; }
  }

  /**
   * One memory as a dated line, cut to `LINE` chars.
   * @param {{t: number, text: string}} m Memory or search row. @returns {string} "Day 3 · 14:05 — text".
   */
  line(m) {
    const head = `${this.stamp(m.t)} — `, room = LINE - head.length;
    return head + (m.text.length > room ? `${m.text.slice(0, room - 1).trimEnd()}…` : m.text);
  }

  /**
   * The log's timestamp format.
   * @param {number} t In-game seconds. @returns {string} "Day 2 · 14:05".
   */
  stamp(t) {
    const minutes = Math.floor(((t % this.daySeconds) / this.daySeconds) * 24 * 60);
    return `Day ${Math.floor(t / this.daySeconds) + 1} · ${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;
  }
}
