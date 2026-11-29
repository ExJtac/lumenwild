/**
 * @file Plays raw speech samples in the browser.
 *
 * One utterance at a time through an `AudioContext` when there is one, else a
 * WAV blob in an `Audio` element. The context is only ever created from inside
 * a user gesture (`Speaker.enable` runs from the Voice click), so nothing
 * plays before the Leader has asked for it. `encodeWav` is pure so the
 * container can be checked without a browser. Nothing here throws.
 *
 * @module voice/audioOut
 */

/** Bytes in a canonical 16-bit PCM WAV header. @type {number} */
export const WAV_HEADER_BYTES = 44;

/**
 * Pack mono float samples as 16-bit PCM WAV.
 * @param {ArrayLike<number>} samples Floats in -1..1; anything outside is clipped.
 * @param {number} rate Sample rate in Hz.
 * @returns {ArrayBuffer} The complete file.
 */
export function encodeWav(samples, rate) {
  const n = samples ? samples.length : 0;
  const buffer = new ArrayBuffer(WAV_HEADER_BYTES + n * 2);
  const view = new DataView(buffer);
  /** Write an ASCII tag. @param {number} offset Byte offset. @param {string} text Four characters. @returns {void} */
  const tag = (offset, text) => { for (let i = 0; i < text.length; i += 1) view.setUint8(offset + i, text.charCodeAt(i)); };
  const hz = Math.max(1, Math.round(rate) || 0);
  tag(0, 'RIFF'); view.setUint32(4, 36 + n * 2, true); tag(8, 'WAVE');
  tag(12, 'fmt '); view.setUint32(16, 16, true); view.setUint16(20, 1, true); view.setUint16(22, 1, true);
  view.setUint32(24, hz, true); view.setUint32(28, hz * 2, true); view.setUint16(32, 2, true); view.setUint16(34, 16, true);
  tag(36, 'data'); view.setUint32(40, n * 2, true);
  for (let i = 0; i < n; i += 1) {
    const s = Math.max(-1, Math.min(1, Number(samples[i]) || 0));
    view.setInt16(WAV_HEADER_BYTES + i * 2, Math.round(s < 0 ? s * 0x8000 : s * 0x7fff), true);
  }
  return buffer;
}

/**
 * The browser's AudioContext class, when there is one.
 * @returns {?Function} Constructor or null.
 */
const contextClass = () => globalThis.AudioContext || globalThis.webkitAudioContext || null;

export class AudioOut {
  /**
   * @param {Object} [options] Injection points for tests.
   * @param {Function} [options.makeContext] `() => AudioContext|null`; defaults to the browser's class.
   * @param {Function} [options.makeAudio] `(url) => HTMLAudioElement|null`; defaults to `new Audio(url)`.
   */
  constructor(options = {}) {
    this.makeContext = options.makeContext || (() => { const Ctx = contextClass(); return Ctx ? new Ctx() : null; });
    this.makeAudio = options.makeAudio || ((url) => (typeof Audio === 'function' ? new Audio(url) : null));
    this.ctx = null;
    this.tried = false;
    this.source = null;
    this.element = null;
    this.settle = null;
  }

  /** @returns {boolean} Whether this browser can make a sound at all. */
  static supported() {
    return Boolean(contextClass()) || typeof Audio === 'function';
  }

  /**
   * The context, created on first use. Call from a user gesture.
   * @returns {?AudioContext} The context, or null when the browser has none.
   */
  context() {
    if (!this.ctx && !this.tried) {
      this.tried = true;
      try { this.ctx = this.makeContext(); } catch { this.ctx = null; }
    }
    return this.ctx;
  }

  /**
   * Resume a context the browser suspended until a gesture. Never throws.
   * @returns {void}
   */
  unlock() {
    const ctx = this.context();
    if (ctx && ctx.state === 'suspended' && typeof ctx.resume === 'function') {
      try { const p = ctx.resume(); if (p && p.catch) p.catch(() => {}); } catch { /* not unlockable yet */ }
    }
  }

  /**
   * Play one utterance. Resolves when it ends, or at once on `stop()`.
   * @param {Float32Array} samples Mono samples.
   * @param {number} rate Sample rate in Hz.
   * @returns {Promise<void>} Settled when the sound is over.
   */
  play(samples, rate) {
    this.stop();
    if (!samples || !samples.length) return Promise.resolve();
    const ctx = this.context();
    this.unlock();
    return new Promise((resolve) => {
      /** Settle once, unless a later play has taken over. @returns {void} */
      const done = () => {
        if (this.settle !== done) return;
        this.settle = null;
        this.source = null;
        this.element = null;
        resolve();
      };
      this.settle = done;
      try {
        if (ctx) {
          const buffer = ctx.createBuffer(1, samples.length, rate);
          buffer.getChannelData(0).set(samples);
          const source = ctx.createBufferSource();
          source.buffer = buffer;
          source.connect(ctx.destination);
          source.onended = done;
          this.source = source;
          source.start();
        } else {
          this.playElement(samples, rate, done);
        }
      } catch {
        done();
      }
    });
  }

  /**
   * The `Audio` element path for browsers without Web Audio.
   * @param {Float32Array} samples Mono samples.
   * @param {number} rate Sample rate in Hz.
   * @param {Function} done Settle callback.
   * @returns {void}
   */
  playElement(samples, rate, done) {
    const url = URL.createObjectURL(new Blob([encodeWav(samples, rate)], { type: 'audio/wav' }));
    const element = this.makeAudio(url);
    if (!element) { URL.revokeObjectURL(url); done(); return; }
    /** Free the blob and settle. @returns {void} */
    const finish = () => { URL.revokeObjectURL(url); done(); };
    element.onended = finish;
    element.onerror = finish;
    this.element = element;
    const p = element.play();
    if (p && p.catch) p.catch(finish);
  }

  /** Cut whatever is playing. Never throws. @returns {void} */
  stop() {
    const source = this.source;
    const element = this.element;
    this.source = null;
    this.element = null;
    if (source) { source.onended = null; try { source.stop(); } catch { /* already over */ } }
    if (element) { element.onended = null; element.onerror = null; try { element.pause(); element.removeAttribute('src'); } catch { /* fine */ } }
    if (this.settle) this.settle();
  }

  /** Stop and release the context. @returns {void} */
  dispose() {
    this.stop();
    if (this.ctx && typeof this.ctx.close === 'function') {
      try { const p = this.ctx.close(); if (p && p.catch) p.catch(() => {}); } catch { /* fine */ }
    }
    this.ctx = null;
  }
}
