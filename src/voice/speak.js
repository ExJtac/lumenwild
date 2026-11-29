/**
 * @file Voices for the inhabitants: Kokoro text-to-speech in the browser.
 *
 * Opt-in and lazy. Nothing loads until `enable()`, which imports `kokoro-js`
 * from jsDelivr (no bundle dependency) and pulls the 82M-parameter model into
 * the browser's cache — WebGPU when the browser has it, WASM otherwise, and
 * WASM again if WebGPU refuses. Utterances queue and play one at a time; a
 * different speaker cancels whatever the last one still had to say. Every
 * persona gets a fixed voice by pronouns and a hash of their id (`voices.js`).
 * Nothing here throws, and nothing touches `window` at import time, so the
 * module loads under Node for the checks.
 *
 * @module voice/speak
 */

import { AudioOut } from './audioOut.js';
import { foldProgress } from './progress.js';
import { KOKORO_VOICES, voiceFor, availableVoices } from './voices.js';

export { KOKORO_VOICES, voiceFor, poolFor, assignVoices, hashId } from './voices.js';

/** kokoro-js 1.2.1 as one ES module bundled by jsDelivr (it pulls transformers 3.5.1 and phonemizer). @type {string} */
export const KOKORO_URL = 'https://cdn.jsdelivr.net/npm/kokoro-js@1.2.1/+esm';
/** The ONNX export of Kokoro on the Hugging Face hub. @type {string} */
export const KOKORO_MODEL = 'onnx-community/Kokoro-82M-v1.0-ONNX';
/** Model precision: `model_quantized.onnx`, the smallest download. @type {string} */
export const KOKORO_DTYPE = 'q8';
/** Speaker status values. @type {Readonly<{OFF: string, LOADING: string, READY: string, UNAVAILABLE: string}>} */
export const STATUS = Object.freeze({ OFF: 'off', LOADING: 'loading', READY: 'ready', UNAVAILABLE: 'unavailable' });
/** Characters per generate call: short enough that the first words come soon, far under Kokoro's 510-token cut. @type {number} */
export const CHUNK_CHARS = 200;
/** Utterances kept waiting; older ones drop. @type {number} */
const QUEUE_LIMIT = 8;
/** Characters of one request that get spoken. @type {number} */
const TEXT_LIMIT = 900;

/**
 * Split text into pieces of whole sentences no longer than `max` characters,
 * so the first words play before the rest are made and nothing hits Kokoro's
 * token limit. Text with no letters or digits is silence and yields nothing.
 * @param {string} text Anything.
 * @param {number} [max] Longest piece.
 * @returns {string[]} Pieces in order.
 */
export function chunkText(text, max = CHUNK_CHARS) {
  const clean = String(text || '').replace(/\s+/g, ' ').trim();
  if (!clean || !/[\p{L}\p{N}]/u.test(clean)) return [];
  const cap = Math.max(20, max | 0);
  const sentences = clean.match(/[^.!?…]+[.!?…]*["'”’)]*/g) || [clean];
  const out = [];
  let current = '';
  for (const raw of sentences) {
    let s = raw.trim();
    if (!s) continue;
    if (current && current.length + 1 + s.length > cap) { out.push(current); current = ''; }
    while (s.length > cap) {
      const cut = s.lastIndexOf(' ', cap);
      const at = cut > cap / 2 ? cut : cap;
      out.push(s.slice(0, at).trim());
      s = s.slice(at).trim();
    }
    current = current ? `${current} ${s}` : s;
  }
  if (current) out.push(current);
  return out;
}

/** @returns {boolean} Whether this browser offers WebGPU. */
const hasWebGpu = () => typeof navigator !== 'undefined' && Boolean(navigator && navigator.gpu);

export class Speaker {
  /**
   * @param {Object} [options] Injection points, all optional.
   * @param {Function} [options.load] `() => Promise<Module>`; defaults to importing {@link KOKORO_URL}.
   * @param {AudioOut} [options.out] Where sound goes; defaults to a lazily made {@link AudioOut}.
   * @param {string} [options.dtype] Model precision, default {@link KOKORO_DTYPE}.
   * @param {string} [options.device] Force "webgpu" or "wasm"; by default `navigator.gpu` decides.
   * @param {Function} [options.onStatus] `(status, detail) => void`, called on every change.
   */
  constructor(options = {}) {
    this.status = STATUS.OFF;
    this.detail = '';
    this.load = typeof options.load === 'function' ? options.load : () => import(/* @vite-ignore */ KOKORO_URL);
    this.out = options.out || null;
    this.dtype = options.dtype || KOKORO_DTYPE;
    this.device = options.device || '';
    this.onStatus = typeof options.onStatus === 'function' ? options.onStatus : null;
    this.engine = null;
    this.voices = KOKORO_VOICES;
    this.queue = [];
    this.current = null;
    this.loading = null;
    this.disposed = false;
    this.progress = 0;
    this.files = new Map();
  }

  /** @returns {boolean} Whether an utterance is being made or played. */
  get speaking() { return this.current !== null; }

  /**
   * Record a status and tell the listener. Never throws.
   * @param {string} status One of {@link STATUS}.
   * @param {string} [detail] A short line for the UI.
   * @returns {void}
   */
  setStatus(status, detail = '') {
    this.status = status;
    this.detail = detail;
    if (this.onStatus) { try { this.onStatus(status, detail); } catch { /* the UI's problem, not the queue's */ } }
  }

  /**
   * Load the library and the model. Call from a user gesture so audio is
   * unlocked. Resolves true when speech is ready, false when it cannot be.
   * @returns {Promise<boolean>} Whether speech is ready.
   */
  async enable() {
    if (this.disposed) return false;
    if (!this.out) this.out = new AudioOut();
    this.out.unlock();
    if (this.status === STATUS.READY) return true;
    if (this.loading) { this.setStatus(STATUS.LOADING, 'Loading voice…'); return this.loading; }
    if (this.engine) { this.setStatus(STATUS.READY, 'Voice on'); this.pump(); return true; }
    this.setStatus(STATUS.LOADING, 'Loading voice…');
    this.loading = this.boot().then((ok) => {
      this.loading = null;
      if (this.disposed) { this.engine = null; return false; }
      if (this.status !== STATUS.LOADING) return false;
      this.setStatus(ok ? STATUS.READY : STATUS.UNAVAILABLE, ok ? 'Voice on' : 'Voice needs a newer browser');
      if (ok) this.pump();
      return ok;
    });
    return this.loading;
  }

  /**
   * Import the library and build the engine, WebGPU first when the browser has it.
   * @returns {Promise<boolean>} Whether an engine came up.
   */
  async boot() {
    let mod = null;
    try { mod = await this.load(); } catch { return false; }
    const Kokoro = mod && (mod.KokoroTTS || (mod.default && mod.default.KokoroTTS));
    if (!Kokoro || typeof Kokoro.from_pretrained !== 'function') return false;
    const devices = this.device ? [this.device] : hasWebGpu() ? ['webgpu', 'wasm'] : ['wasm'];
    for (const device of devices) {
      try {
        const engine = await Kokoro.from_pretrained(KOKORO_MODEL, { dtype: this.dtype, device, progress_callback: (e) => this.track(e) });
        if (!engine || typeof engine.generate !== 'function') continue;
        this.engine = engine;
        this.device = device;
        this.voices = availableVoices(engine);
        return true;
      } catch { /* try the next device */ }
    }
    return false;
  }

  /**
   * Fold a download event into the status line.
   * @param {Object} e `{ status, file, progress }` from Transformers.js.
   * @returns {void}
   */
  track(e) {
    const fraction = foldProgress(this.files, e);
    if (fraction < 0) return;
    this.progress = fraction;
    if (this.status === STATUS.LOADING) this.setStatus(STATUS.LOADING, `Loading voice… ${Math.round(fraction * 100)}%`);
  }

  /**
   * Queue something for a persona to say. A different persona than the one
   * queued cancels what was waiting. While loading, lines wait for the engine.
   * @param {string} text Words to speak, in sentence-sized pieces.
   * @param {?{id: string, pronouns?: string}} [persona] Who speaks; picks the voice.
   * @returns {boolean} Whether anything was queued.
   */
  say(text, persona) {
    if (this.status === STATUS.OFF || this.status === STATUS.UNAVAILABLE || this.disposed) return false;
    const pieces = chunkText(String(text || '').slice(0, TEXT_LIMIT));
    if (!pieces.length) return false;
    const who = persona && persona.id ? { id: String(persona.id), pronouns: persona.pronouns || '' } : { id: '', pronouns: '' };
    const last = this.current || this.queue[this.queue.length - 1];
    if (last && last.persona.id !== who.id) this.cancel();
    for (const piece of pieces) this.queue.push({ text: piece, persona: who });
    while (this.queue.length > QUEUE_LIMIT) this.queue.shift();
    this.pump();
    return true;
  }

  /**
   * Play the queue one utterance at a time. Safe to call at any moment.
   * @returns {Promise<void>} Resolves when this pass has nothing more to start.
   */
  async pump() {
    if (this.current || this.status !== STATUS.READY || !this.engine || !this.queue.length) return;
    const item = this.queue.shift();
    this.current = item;
    this.setStatus(STATUS.READY, 'Speaking…');
    try {
      const audio = await this.engine.generate(item.text, { voice: voiceFor(item.persona, this.voices) });
      if (this.current !== item) return;
      const samples = audio ? audio.audio : null;
      const rate = audio ? audio.sampling_rate : 0;
      if (samples && samples.length && rate > 0 && this.out) await this.out.play(samples, rate);
    } catch {
      // A line the model cannot say is skipped; the queue moves on.
    } finally {
      if (this.current === item) this.current = null;
      if (!this.current && !this.queue.length && this.status === STATUS.READY) this.setStatus(STATUS.READY, 'Voice on');
      this.pump();
    }
  }

  /** Drop what is waiting and cut what is playing. @returns {void} */
  cancel() {
    this.queue.length = 0;
    this.current = null;
    if (this.out) this.out.stop();
  }

  /** Go quiet. The engine stays cached for the next enable. @returns {void} */
  disable() {
    this.cancel();
    this.setStatus(STATUS.OFF, '');
  }

  /** Release the audio output and forget the engine. @returns {void} */
  dispose() {
    this.disable();
    this.disposed = true;
    if (this.out) this.out.dispose();
    this.out = null;
    this.engine = null;
    this.loading = null;
  }
}
