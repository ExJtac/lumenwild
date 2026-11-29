/**
 * @file Sound primitives on the Web Audio graph. Every sound in the game is
 * built from these four — a shaped noise burst, a shaped tone, a thump and
 * a click — so there are no audio files to license, load or cache, and the
 * whole bank costs a few kilobytes. Each primitive schedules itself at a
 * time on the context's clock, connects to the given output and returns
 * when it ends; nodes free themselves when they stop.
 *
 * @module audio/synth
 */

/** Seconds of white noise in the shared buffer. @type {number} */
const NOISE_SECONDS = 2;
/** Cached noise buffers by context. @type {WeakMap<Object, AudioBuffer>} */
const buffers = new WeakMap();

/**
 * The shared white-noise buffer for a context, made once.
 * @param {AudioContext} ctx The context.
 * @returns {AudioBuffer} Two seconds of white noise.
 */
export function noiseBuffer(ctx) {
  let buffer = buffers.get(ctx);
  if (buffer) return buffer;
  const length = Math.floor(ctx.sampleRate * NOISE_SECONDS);
  buffer = ctx.createBuffer(1, length, ctx.sampleRate);
  const data = buffer.getChannelData(0);
  let seed = 0x9e3779b9;
  for (let i = 0; i < length; i += 1) { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; data[i] = seed / 2147483648 - 1; }
  buffers.set(ctx, buffer);
  return buffer;
}

/**
 * An attack–decay envelope on a gain param.
 * @param {AudioParam} param The gain param.
 * @param {number} t Start time.
 * @param {number} peak Peak gain.
 * @param {number} attack Seconds to peak.
 * @param {number} dur Seconds from start to silence.
 * @returns {number} The end time.
 */
export function envelope(param, t, peak, attack, dur) {
  param.setValueAtTime(0.0001, t);
  param.linearRampToValueAtTime(Math.max(0.0002, peak), t + Math.max(0.002, attack));
  param.exponentialRampToValueAtTime(0.0001, t + Math.max(attack + 0.01, dur));
  return t + dur;
}

/**
 * A shaped burst of filtered noise.
 * @param {AudioContext} ctx The context.
 * @param {AudioNode} out Where it goes.
 * @param {Object} o { t, dur, gain, attack, type ('lowpass'|'bandpass'|'highpass'), freq, freqEnd, q, rate }.
 * @returns {number} The end time.
 */
export function noise(ctx, out, o) {
  const t = o.t ?? ctx.currentTime, dur = o.dur ?? 0.2;
  const src = ctx.createBufferSource();
  src.buffer = noiseBuffer(ctx);
  src.loop = true;
  if (o.rate) src.playbackRate.setValueAtTime(o.rate, t);
  const filter = ctx.createBiquadFilter();
  filter.type = o.type || 'lowpass';
  filter.frequency.setValueAtTime(o.freq ?? 1200, t);
  if (o.freqEnd) filter.frequency.exponentialRampToValueAtTime(Math.max(20, o.freqEnd), t + dur);
  filter.Q.setValueAtTime(o.q ?? 0.8, t);
  const gain = ctx.createGain();
  envelope(gain.gain, t, o.gain ?? 0.5, o.attack ?? 0.005, dur);
  src.connect(filter); filter.connect(gain); gain.connect(out);
  src.start(t); src.stop(t + dur + 0.05);
  return t + dur;
}

/**
 * A shaped tone, optionally gliding and wobbling.
 * @param {AudioContext} ctx The context.
 * @param {AudioNode} out Where it goes.
 * @param {Object} o { t, dur, gain, attack, type, freq, freqEnd, vibrato (Hz), depth (Hz) }.
 * @returns {number} The end time.
 */
export function tone(ctx, out, o) {
  const t = o.t ?? ctx.currentTime, dur = o.dur ?? 0.3;
  const osc = ctx.createOscillator();
  osc.type = o.type || 'sine';
  osc.frequency.setValueAtTime(o.freq ?? 440, t);
  if (o.freqEnd) osc.frequency.exponentialRampToValueAtTime(Math.max(20, o.freqEnd), t + dur);
  if (o.vibrato) {
    const lfo = ctx.createOscillator(), depth = ctx.createGain();
    lfo.frequency.setValueAtTime(o.vibrato, t);
    depth.gain.setValueAtTime(o.depth ?? 6, t);
    lfo.connect(depth); depth.connect(osc.frequency);
    lfo.start(t); lfo.stop(t + dur + 0.05);
  }
  const gain = ctx.createGain();
  envelope(gain.gain, t, o.gain ?? 0.3, o.attack ?? 0.01, dur);
  osc.connect(gain); gain.connect(out);
  osc.start(t); osc.stop(t + dur + 0.05);
  return t + dur;
}

/**
 * A thump: a sine that drops in pitch fast. Footsteps, hammers, drums.
 * @param {AudioContext} ctx The context.
 * @param {AudioNode} out Where it goes.
 * @param {Object} o { t, freq, dur, gain }.
 * @returns {number} The end time.
 */
export function thump(ctx, out, o = {}) {
  return tone(ctx, out, { t: o.t, dur: o.dur ?? 0.22, gain: o.gain ?? 0.6, attack: 0.003, type: 'sine', freq: o.freq ?? 140, freqEnd: (o.freq ?? 140) * 0.3 });
}

/**
 * A click: a few milliseconds of bright noise. Twigs, knocks, tinkering.
 * @param {AudioContext} ctx The context.
 * @param {AudioNode} out Where it goes.
 * @param {Object} o { t, gain, freq }.
 * @returns {number} The end time.
 */
export function click(ctx, out, o = {}) {
  return noise(ctx, out, { t: o.t, dur: o.dur ?? 0.03, gain: o.gain ?? 0.35, attack: 0.001, type: 'highpass', freq: o.freq ?? 2500, q: 0.5 });
}

/**
 * A resonant body: a few decaying partials at ratios of a base pitch, the
 * way wood, stone and metal ring after they are struck.
 * @param {AudioContext} ctx The context.
 * @param {AudioNode} out Where it goes.
 * @param {Object} o { t, freq, ratios (array), dur, gain, type }.
 * @returns {number} The end time.
 */
export function body(ctx, out, o) {
  const t = o.t ?? ctx.currentTime, ratios = o.ratios || [1, 2.4, 3.9];
  ratios.forEach((r, i) => tone(ctx, out, { t, dur: (o.dur ?? 0.4) / (1 + i * 0.6), gain: (o.gain ?? 0.2) / (1 + i), attack: 0.002, type: o.type || 'triangle', freq: (o.freq ?? 220) * r }));
  return t + (o.dur ?? 0.4);
}

/**
 * A voice-like burst: a sawtooth through a moving band-pass, so it reads as
 * a vowel rather than a buzzer. Talk, grumbles, cheers.
 * @param {AudioContext} ctx The context.
 * @param {AudioNode} out Where it goes.
 * @param {Object} o { t, dur, gain, freq, freqEnd, formant, formantEnd, q }.
 * @returns {number} The end time.
 */
export function vowel(ctx, out, o) {
  const t = o.t ?? ctx.currentTime, dur = o.dur ?? 0.2;
  const osc = ctx.createOscillator(); osc.type = 'sawtooth';
  osc.frequency.setValueAtTime(o.freq ?? 160, t);
  if (o.freqEnd) osc.frequency.exponentialRampToValueAtTime(Math.max(20, o.freqEnd), t + dur);
  const filter = ctx.createBiquadFilter(); filter.type = 'bandpass';
  filter.frequency.setValueAtTime(o.formant ?? 700, t);
  if (o.formantEnd) filter.frequency.exponentialRampToValueAtTime(o.formantEnd, t + dur);
  filter.Q.setValueAtTime(o.q ?? 4, t);
  const gain = ctx.createGain();
  envelope(gain.gain, t, o.gain ?? 0.15, o.attack ?? 0.02, dur);
  osc.connect(filter); filter.connect(gain); gain.connect(out);
  osc.start(t); osc.stop(t + dur + 0.05);
  return t + dur;
}

/**
 * A small deterministic jitter so repeated sounds never land identical.
 * @param {number} n Any number, usually the start time.
 * @param {number} spread Half-width.
 * @returns {number} A value in [-spread, spread].
 */
export const wobble = (n, spread) => ((Math.sin(n * 12.9898) * 43758.5453) % 1) * spread;
