/**
 * @file The mixer: one AudioContext, a master bus, a music bus held at half
 * volume and a sound bus at full, so effects sit over the music. Sounds are
 * placed in the valley: gain falls with distance from the camera and the
 * pan follows where the source sits relative to the lens. Loud moments duck
 * the music for a breath. The context is created lazily and resumed on
 * request, because browsers only start audio after a gesture or a policy
 * allowance; `unlock()` is safe to call as often as you like.
 *
 * @module audio/mixer
 */

import * as THREE from 'three';
import { BANK } from './sfx.js';

/** Music and sound bus levels: the user's call, music at 80 %, effects at full. */
export const MUSIC_LEVEL = 0.8, SFX_LEVEL = 1.0;
/** Cells inside which a sound is at full gain, and beyond which it is silent. */
export const NEAR = 4, FAR = 48;
/** Most sounds playing at once; the rest are dropped. @type {number} */
export const MAX_VOICES = 14;
/** How far the music drops when ducked, and for how long. */
const DUCK_TO = 0.32, DUCK_SECONDS = 0.6;

const _local = new THREE.Vector3();

export class Mixer {
  /**
   * @param {Object} [opts] { context?: AudioContext-like class for tests, camera?: THREE.Camera }.
   */
  constructor(opts = {}) {
    this.Context = opts.context || (typeof globalThis.AudioContext === 'function' ? globalThis.AudioContext : globalThis.webkitAudioContext);
    this.camera = opts.camera || null;
    this.ctx = null;
    this.master = null; this.music = null; this.sfx = null;
    /** End times of the sounds playing, on the context's clock. @type {number[]} */
    this.ends = [];
    this.musicLevel = MUSIC_LEVEL;
    this.duckedUntil = 0;
  }

  /** @returns {boolean} Whether audio can actually be heard now. */
  get running() { return Boolean(this.ctx && this.ctx.state === 'running'); }

  /** @returns {number} Sounds still playing on the context's clock. */
  get voices() { const t = this.ctx ? this.ctx.currentTime : 0; return this.ends.filter((end) => end > t).length; }

  /**
   * Create the graph if needed and try to start the clock.
   * @returns {Promise<boolean>} Whether the context runs.
   */
  async unlock() {
    if (!this.Context) return false;
    if (!this.ctx) {
      this.ctx = new this.Context();
      this.master = this.ctx.createGain(); this.master.gain.value = 1; this.master.connect(this.ctx.destination);
      this.music = this.ctx.createGain(); this.music.gain.value = this.musicLevel; this.music.connect(this.master);
      this.sfx = this.ctx.createGain(); this.sfx.gain.value = SFX_LEVEL; this.sfx.connect(this.master);
      this.room();
    }
    if (this.ctx.state !== 'running') { try { await this.ctx.resume(); } catch { /* still locked */ } }
    return this.running;
  }

  /**
   * The valley's air: a short reverb tail on the effects, from a generated
   * impulse (exponentially decaying noise, 1.6 s, darker as it fades) so no
   * file is needed. A quarter of every effect goes to it.
   * @returns {void}
   */
  room() {
    const ctx = this.ctx;
    if (typeof ctx.createConvolver !== 'function') return;
    const seconds = 1.6, length = Math.floor(ctx.sampleRate * seconds);
    const impulse = ctx.createBuffer(2, length, ctx.sampleRate);
    let seed = 0x1234567;
    for (let ch = 0; ch < 2; ch += 1) {
      const data = impulse.getChannelData(ch);
      let lp = 0;
      for (let i = 0; i < length; i += 1) {
        seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
        const white = seed / 2147483648 - 1;
        lp += (white - lp) * 0.35;
        data[i] = lp * Math.pow(1 - i / length, 2.6) * (i < 400 ? i / 400 : 1);
      }
    }
    const convolver = ctx.createConvolver(); convolver.buffer = impulse;
    const send = ctx.createGain(); send.gain.value = 0.28;
    this.sfx.connect(send); send.connect(convolver); convolver.connect(this.master);
    this.reverb = convolver;
  }

  /**
   * A beat pulse from the music, 0..1, peaking on each kick: the low band's
   * energy against its own running average. Falls back to a steady clock at
   * `bpm` when nothing can be measured, so lights and bodies always move.
   * @param {number} dt Frame seconds.
   * @param {number} [bpm] The fallback tempo.
   * @returns {number} The pulse.
   */
  beat(dt, bpm = 124) {
    this.beatClock = (this.beatClock || 0) + dt;
    const period = 60 / bpm;
    const fallback = 1 - ((this.beatClock % period) / period);
    if (!this.running || !this.music) return fallback;
    if (!this.analyser && typeof this.ctx.createAnalyser === 'function') {
      this.analyser = this.ctx.createAnalyser(); this.analyser.fftSize = 256; this.analyser.smoothingTimeConstant = 0.3;
      this.music.connect(this.analyser); this.bins = new Uint8Array(this.analyser.frequencyBinCount);
      this.average = 0; this.pulse = 0;
    }
    if (!this.analyser) return fallback;
    this.analyser.getByteFrequencyData(this.bins);
    let low = 0; for (let i = 1; i < 6; i += 1) low += this.bins[i];
    low /= 5 * 255;
    this.average += (low - this.average) * Math.min(1, dt * 2);
    if (low > this.average * 1.25 && low > 0.12 && this.pulse < 0.35) this.pulse = 1;
    this.pulse = Math.max(0, this.pulse - dt * 6);
    return this.average < 0.02 ? fallback : this.pulse;
  }

  /**
   * Gain and pan for a point in the valley, from the camera's point of view.
   * @param {{x: number, y: number, z: number}|null} pos World position, or null for "everywhere".
   * @returns {{gain: number, pan: number}} Gain 0..1 and pan -1..1.
   */
  spatial(pos) {
    if (!pos || !this.camera) return { gain: 1, pan: 0 };
    _local.set(pos.x, pos.y, pos.z);
    const d = _local.distanceTo(this.camera.position);
    const gain = d <= NEAR ? 1 : d >= FAR ? 0 : Math.pow(1 - (d - NEAR) / (FAR - NEAR), 1.6);
    _local.applyMatrix4(this.camera.matrixWorldInverse);
    const len = Math.hypot(_local.x, _local.z) || 1;
    return { gain, pan: Math.max(-1, Math.min(1, (_local.x / len) * 0.8)) };
  }

  /**
   * Play one sound from the bank at a place.
   * @param {string} name A key of {@link BANK}.
   * @param {{x: number, y: number, z: number}|null} [pos] Where, or null for everywhere.
   * @param {number} [level] Extra gain multiplier.
   * @returns {boolean} Whether it played.
   */
  play(name, pos = null, level = 1) {
    const recipe = BANK[name];
    if (!recipe || !this.running) return false;
    const ctx = this.ctx, t = ctx.currentTime;
    // Voices are counted by when they end on the context's own clock.
    this.ends = this.ends.filter((end) => end > t);
    if (this.ends.length >= MAX_VOICES) return false;
    const { gain, pan } = this.spatial(pos);
    if (gain * level <= 0.01) return false;
    const voice = ctx.createGain(); voice.gain.value = gain * level;
    const panner = ctx.createStereoPanner ? ctx.createStereoPanner() : null;
    if (panner) { panner.pan.value = pan; voice.connect(panner); panner.connect(this.sfx); } else voice.connect(this.sfx);
    const end = recipe(ctx, voice, t);
    this.ends.push(end);
    setTimeout(() => { voice.disconnect(); if (panner) panner.disconnect(); }, Math.max(50, (end - t + 0.15) * 1000));
    return true;
  }

  /**
   * Dip the music for a breath so a loud moment is heard.
   * @param {number} [to] Fraction of the music level to dip to.
   * @param {number} [seconds] How long before it comes back.
   * @returns {void}
   */
  duck(to = DUCK_TO, seconds = DUCK_SECONDS) {
    if (!this.running) return;
    const g = this.music.gain, t = this.ctx.currentTime;
    g.cancelScheduledValues(t);
    g.setValueAtTime(g.value, t);
    g.linearRampToValueAtTime(this.musicLevel * to, t + 0.05);
    g.linearRampToValueAtTime(this.musicLevel, t + seconds);
    this.duckedUntil = t + seconds;
  }

  /**
   * Set the music level (0..1) for good.
   * @param {number} level New level.
   * @returns {void}
   */
  setMusicLevel(level) {
    this.musicLevel = Math.max(0, Math.min(1, level));
    if (this.music) this.music.gain.setValueAtTime(this.musicLevel, this.ctx.currentTime);
  }

  /** Close the context. @returns {void} */
  dispose() {
    if (this.ctx && typeof this.ctx.close === 'function') this.ctx.close().catch(() => {});
    this.ctx = null;
  }
}
