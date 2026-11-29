/**
 * @file Ears for the Leader: Whisper speech-to-text in the browser.
 *
 * Opt-in and lazy. `enable()` imports Transformers.js from jsDelivr (no bundle
 * dependency) and builds an automatic-speech-recognition pipeline on
 * whisper-tiny.en — WebGPU when the browser has it, WASM otherwise. `start()`
 * records the microphone; `stop()` decodes the recording, folds it to 16 kHz
 * mono (`signal.js`) and returns the transcript. Unavailable without a
 * microphone, a secure context or the import. Nothing here throws, and
 * nothing touches `window` at import time, so the module loads under Node.
 *
 * @module voice/listen
 */

import { foldProgress } from './progress.js';
import { resample, toMono, cleanTranscript } from './signal.js';

export { resample, toMono, cleanTranscript } from './signal.js';

/** Transformers.js 4.2.0 as one ES module bundled by jsDelivr. @type {string} */
export const TRANSFORMERS_URL = 'https://cdn.jsdelivr.net/npm/@huggingface/transformers@4.2.0/+esm';
/** Whisper models tried in order; both exist on the hub. @type {ReadonlyArray<string>} */
export const WHISPER_MODELS = Object.freeze(['onnx-community/whisper-tiny.en', 'Xenova/whisper-tiny.en']);
/** The sample rate Whisper expects. @type {number} */
export const TARGET_RATE = 16000;
/** Longest recording transcribed, in seconds. @type {number} */
export const MAX_SECONDS = 60;
/** Listener status values. @type {Readonly<{OFF: string, LOADING: string, READY: string, UNAVAILABLE: string}>} */
export const STATUS = Object.freeze({ OFF: 'off', LOADING: 'loading', READY: 'ready', UNAVAILABLE: 'unavailable' });

/**
 * Whether a window-like environment can record: a secure context, a
 * microphone API and a recorder.
 * @param {Object} [env] Defaults to `globalThis`.
 * @returns {boolean} True when `start()` could work.
 */
export function supported(env = globalThis) {
  const nav = env && env.navigator;
  return Boolean(env && env.isSecureContext)
    && Boolean(nav && nav.mediaDevices && typeof nav.mediaDevices.getUserMedia === 'function')
    && typeof env.MediaRecorder === 'function';
}

/**
 * Decode a recording through Web Audio into mono samples at its own rate.
 * @param {Blob} blob What the recorder produced.
 * @returns {Promise<?{samples: Float32Array, rate: number}>} The signal, or null without Web Audio.
 */
async function decodeBlob(blob) {
  const Ctx = globalThis.AudioContext || globalThis.webkitAudioContext;
  if (!Ctx || !blob) return null;
  const ctx = new Ctx();
  try {
    const audio = await ctx.decodeAudioData(await blob.arrayBuffer());
    const channels = [];
    for (let c = 0; c < audio.numberOfChannels; c += 1) channels.push(audio.getChannelData(c));
    return { samples: toMono(channels), rate: audio.sampleRate };
  } finally {
    try { const p = ctx.close(); if (p && p.catch) p.catch(() => {}); } catch { /* fine */ }
  }
}

export class Listener {
  /**
   * @param {Object} [options] Injection points, all optional.
   * @param {Function} [options.load] `() => Promise<Module>`; defaults to importing {@link TRANSFORMERS_URL}.
   * @param {Object} [options.env] Window-like object for `isSecureContext`, `navigator`, `MediaRecorder`; defaults to `globalThis`.
   * @param {Function} [options.decode] `(blob) => Promise<{samples, rate}>`; defaults to Web Audio.
   * @param {string} [options.device] Force "webgpu" or "wasm"; by default `navigator.gpu` decides.
   * @param {Function} [options.onStatus] `(status, detail) => void`, called on every change.
   */
  constructor(options = {}) {
    this.status = STATUS.OFF;
    this.detail = '';
    this.listening = false;
    this.busy = false;
    this.load = typeof options.load === 'function' ? options.load : () => import(/* @vite-ignore */ TRANSFORMERS_URL);
    this.env = options.env || null;
    this.decode = typeof options.decode === 'function' ? options.decode : decodeBlob;
    this.device = options.device || '';
    this.onStatus = typeof options.onStatus === 'function' ? options.onStatus : null;
    this.engine = null;
    this.model = '';
    this.loading = null;
    this.disposed = false;
    this.recorder = null;
    this.stream = null;
    this.chunks = [];
    this.progress = 0;
    this.files = new Map();
  }

  /** @returns {Object} The window-like environment in use. */
  get environment() { return this.env || globalThis; }

  /**
   * Cheap pre-check, so a button can hide before anything loads.
   * @param {Object} [env] Window-like; defaults to `globalThis`.
   * @returns {boolean} Whether recording could work here.
   */
  static supported(env) { return supported(env || globalThis); }

  /**
   * Record a status and tell the listener. Never throws.
   * @param {string} status One of {@link STATUS}.
   * @param {string} [detail] A short line for the UI.
   * @returns {void}
   */
  setStatus(status, detail = '') {
    this.status = status;
    this.detail = detail;
    if (this.onStatus) { try { this.onStatus(status, detail); } catch { /* the UI's problem */ } }
  }

  /**
   * Load the library and the model.
   * @returns {Promise<boolean>} Whether transcription is ready.
   */
  async enable() {
    if (this.disposed) return false;
    if (this.status === STATUS.READY) return true;
    if (this.loading) { this.setStatus(STATUS.LOADING, 'Loading ears…'); return this.loading; }
    if (!supported(this.environment)) { this.setStatus(STATUS.UNAVAILABLE, 'No microphone here'); return false; }
    if (this.engine) { this.setStatus(STATUS.READY, 'Mic ready'); return true; }
    this.setStatus(STATUS.LOADING, 'Loading ears…');
    this.loading = this.boot().then((ok) => {
      this.loading = null;
      if (this.disposed) { this.engine = null; return false; }
      if (this.status !== STATUS.LOADING) return false;
      this.setStatus(ok ? STATUS.READY : STATUS.UNAVAILABLE, ok ? 'Mic ready' : 'Speech recognition needs a newer browser');
      return ok;
    });
    return this.loading;
  }

  /**
   * Import the library and build the pipeline: each model, WebGPU then WASM.
   * @returns {Promise<boolean>} Whether a pipeline came up.
   */
  async boot() {
    let mod = null;
    try { mod = await this.load(); } catch { return false; }
    const pipeline = mod && (mod.pipeline || (mod.default && mod.default.pipeline));
    if (typeof pipeline !== 'function') return false;
    const env = this.environment;
    const gpu = Boolean(env && env.navigator && env.navigator.gpu);
    const devices = this.device ? [this.device] : gpu ? ['webgpu', 'wasm'] : ['wasm'];
    for (const model of WHISPER_MODELS) {
      for (const device of devices) {
        try {
          const engine = await pipeline('automatic-speech-recognition', model, { device, progress_callback: (e) => this.track(e) });
          if (typeof engine !== 'function') continue;
          this.engine = engine;
          this.model = model;
          this.device = device;
          return true;
        } catch { /* next device, then next model */ }
      }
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
    if (this.status === STATUS.LOADING) this.setStatus(STATUS.LOADING, `Loading ears… ${Math.round(fraction * 100)}%`);
  }

  /**
   * Open the microphone and start recording.
   * @returns {Promise<boolean>} Whether recording began.
   */
  async start() {
    if (this.listening || this.busy || this.status !== STATUS.READY) return false;
    const env = this.environment;
    try {
      const stream = await env.navigator.mediaDevices.getUserMedia({ audio: true });
      const recorder = new env.MediaRecorder(stream);
      this.chunks = [];
      recorder.ondataavailable = (e) => { if (e && e.data && e.data.size) this.chunks.push(e.data); };
      this.stream = stream;
      this.recorder = recorder;
      recorder.start();
      this.listening = true;
      this.setStatus(STATUS.READY, 'Listening…');
      return true;
    } catch {
      this.release();
      return false;
    }
  }

  /**
   * Stop recording and transcribe what was said.
   * @returns {Promise<string>} The transcript, or '' when nothing usable came out.
   */
  async stop() {
    const recorder = this.recorder;
    if (!this.listening || !recorder) return '';
    this.listening = false;
    this.busy = true;
    this.setStatus(STATUS.READY, 'Transcribing…');
    let text = '';
    try {
      await new Promise((resolve) => {
        recorder.onstop = resolve;
        recorder.onerror = resolve;
        try { recorder.stop(); } catch { resolve(); }
      });
      this.release();
      const blob = this.chunks.length ? new Blob(this.chunks, { type: recorder.mimeType || 'audio/webm' }) : null;
      const decoded = blob ? await this.decode(blob) : null;
      if (decoded && decoded.samples && decoded.samples.length && this.engine) {
        const samples = resample(decoded.samples, decoded.rate, TARGET_RATE).slice(0, MAX_SECONDS * TARGET_RATE);
        const long = samples.length > 30 * TARGET_RATE;
        const out = await this.engine(samples, long ? { chunk_length_s: 30, stride_length_s: 5 } : {});
        text = cleanTranscript(out && out.text);
      }
    } catch {
      text = '';
    } finally {
      this.release();
      this.chunks = [];
      this.busy = false;
      if (this.status === STATUS.READY) this.setStatus(STATUS.READY, text ? 'Heard you' : 'Nothing caught');
    }
    return text;
  }

  /** Let go of the microphone. @returns {void} */
  release() {
    const stream = this.stream;
    this.stream = null;
    this.recorder = null;
    this.listening = false;
    if (stream && typeof stream.getTracks === 'function') {
      try { for (const track of stream.getTracks()) track.stop(); } catch { /* already gone */ }
    }
  }

  /** Stop listening and go quiet. The pipeline stays cached. @returns {void} */
  disable() {
    const recorder = this.recorder;
    if (recorder) { try { recorder.stop(); } catch { /* already stopped */ } }
    this.release();
    this.chunks = [];
    this.setStatus(STATUS.OFF, '');
  }

  /** Release everything. @returns {void} */
  dispose() {
    this.disable();
    this.disposed = true;
    this.engine = null;
    this.loading = null;
  }
}
