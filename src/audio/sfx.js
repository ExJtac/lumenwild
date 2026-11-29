/**
 * @file The sound bank: one recipe per thing that happens in the valley,
 * built from the primitives in `synth.js` and layered the way real sounds
 * are — an impact, then the body that rings, then the debris. A recipe
 * takes the context, an output node and a start time, schedules its nodes
 * and returns when the sound ends. Names are what `cues.js` asks for. The
 * mixer adds the room; recipes stay dry.
 *
 * @module audio/sfx
 */

import { noise, tone, thump, click, body, vowel, wobble } from './synth.js';

/** Chord degrees, in Hz, for the warm moments. @type {ReadonlyArray<number>} */
const WARM = Object.freeze([261.6, 329.6, 392, 523.3]);
/** Absolute jitter. @returns {number} */
const j = (n, s) => Math.abs(wobble(n, s));

/** A few grains of noise, for crunches and rustles. @returns {number} End time. */
function grains(c, o, t, n, gap, opts) {
  for (let i = 0; i < n; i += 1) noise(c, o, { ...opts, t: t + i * gap + j(t + i, gap * 0.4), gain: (opts.gain ?? 0.2) * (1 - i / (n + 2)) });
  return t + n * gap + (opts.dur ?? 0.05);
}

/** @type {Object<string, (ctx: AudioContext, out: AudioNode, t: number) => number>} */
export const BANK = Object.freeze({
  // Work: an impact, the body that rings, the debris.
  chop: (c, o, t) => { noise(c, o, { t, dur: 0.05, gain: 0.6, attack: 0.001, type: 'bandpass', freq: 1400, q: 1.5 }); thump(c, o, { t, freq: 170, dur: 0.14, gain: 0.5 }); body(c, o, { t: t + 0.01, freq: 240 + wobble(t, 40), ratios: [1, 1.9, 3.3], dur: 0.35, gain: 0.16 }); return grains(c, o, t + 0.06, 3, 0.04, { dur: 0.03, gain: 0.15, type: 'highpass', freq: 3000 }); },
  quarry: (c, o, t) => { noise(c, o, { t, dur: 0.07, gain: 0.6, attack: 0.001, type: 'bandpass', freq: 2200, q: 2 }); thump(c, o, { t: t + 0.01, freq: 100, dur: 0.24, gain: 0.55 }); body(c, o, { t: t + 0.02, freq: 620, ratios: [1, 1.5, 2.7], dur: 0.25, gain: 0.08, type: 'sine' }); return grains(c, o, t + 0.09, 5, 0.06, { dur: 0.05, gain: 0.2, type: 'lowpass', freq: 1100, freqEnd: 300 }); },
  hammer: (c, o, t) => { click(c, o, { t, gain: 0.35, freq: 2000 }); thump(c, o, { t, freq: 150, dur: 0.16, gain: 0.55 }); return body(c, o, { t, freq: 900 + wobble(t, 120), ratios: [1, 2.1], dur: 0.2, gain: 0.07, type: 'sine' }); },
  break: (c, o, t) => { noise(c, o, { t, dur: 0.12, gain: 0.5, type: 'bandpass', freq: 1600, freqEnd: 500, q: 1 }); thump(c, o, { t: t + 0.02, freq: 90, dur: 0.3, gain: 0.45 }); return grains(c, o, t + 0.08, 6, 0.06, { dur: 0.06, gain: 0.22, type: 'lowpass', freq: 1200, freqEnd: 250 }); },
  rustle: (c, o, t) => grains(c, o, t, 5, 0.07, { dur: 0.09, gain: 0.2, type: 'bandpass', freq: 2800 + wobble(t, 600), q: 1.2 }),
  footstep: (c, o, t) => { thump(c, o, { t, freq: 90 + wobble(t, 18), dur: 0.08, gain: 0.3 }); return grains(c, o, t, 3, 0.018, { dur: 0.03, gain: 0.14, type: 'bandpass', freq: 1800 + wobble(t, 500), freqEnd: 700, q: 0.9 }); },
  drop: (c, o, t) => { thump(c, o, { t, freq: 120, dur: 0.22, gain: 0.55 }); noise(c, o, { t, dur: 0.06, gain: 0.3, type: 'lowpass', freq: 900 }); return grains(c, o, t + 0.07, 4, 0.06, { dur: 0.03, gain: 0.14, type: 'highpass', freq: 1500 }); },
  drink: (c, o, t) => { for (let i = 0; i < 3; i += 1) noise(c, o, { t: t + i * 0.17, dur: 0.13, gain: 0.25, attack: 0.02, type: 'bandpass', freq: 900 - i * 160, freqEnd: 320, q: 4 }); return vowel(c, o, { t: t + 0.55, dur: 0.12, gain: 0.06, freq: 120, formant: 500, formantEnd: 300 }); },
  eat: (c, o, t) => { for (let i = 0; i < 3; i += 1) grains(c, o, t + i * 0.2, 3, 0.015, { dur: 0.03, gain: 0.2, type: 'lowpass', freq: 700 }); return t + 0.65; },
  snore: (c, o, t) => { vowel(c, o, { t, dur: 0.9, gain: 0.1, attack: 0.3, freq: 70, freqEnd: 55, formant: 350, q: 2 }); return noise(c, o, { t: t + 1.1, dur: 0.5, gain: 0.05, attack: 0.2, type: 'lowpass', freq: 500 }); },
  till: (c, o, t) => { for (let i = 0; i < 2; i += 1) grains(c, o, t + i * 0.24, 4, 0.03, { dur: 0.06, gain: 0.3, type: 'lowpass', freq: 900, freqEnd: 300 }); return t + 0.55; },
  sow: (c, o, t) => grains(c, o, t, 6, 0.045, { dur: 0.02, gain: 0.12, type: 'highpass', freq: 3000 }),
  reap: (c, o, t) => { noise(c, o, { t, dur: 0.24, gain: 0.32, type: 'bandpass', freq: 1900, freqEnd: 600, q: 1 }); grains(c, o, t + 0.1, 3, 0.03, { dur: 0.04, gain: 0.12, type: 'highpass', freq: 2500 }); return noise(c, o, { t: t + 0.3, dur: 0.22, gain: 0.28, type: 'bandpass', freq: 1700, freqEnd: 500, q: 1 }); },
  tinker: (c, o, t) => { click(c, o, { t, gain: 0.3, freq: 2200 }); body(c, o, { t: t + 0.01, freq: 1500 + wobble(t, 300), ratios: [1, 2.7, 4.1], dur: 0.35, gain: 0.06, type: 'sine' }); click(c, o, { t: t + 0.14, gain: 0.22, freq: 2600 }); return body(c, o, { t: t + 0.15, freq: 1900, ratios: [1, 2.3], dur: 0.3, gain: 0.05, type: 'sine' }); },
  milk: (c, o, t) => { for (let i = 0; i < 2; i += 1) noise(c, o, { t: t + i * 0.22, dur: 0.11, gain: 0.25, type: 'bandpass', freq: 1300, freqEnd: 500, q: 4 }); return t + 0.45; },
  shear: (c, o, t) => { for (let i = 0; i < 3; i += 1) { click(c, o, { t: t + i * 0.14, gain: 0.3, freq: 3500 }); body(c, o, { t: t + i * 0.14, freq: 2400, ratios: [1], dur: 0.08, gain: 0.05, type: 'sine' }); } return t + 0.5; },
  bowstring: (c, o, t) => { body(c, o, { t, freq: 210, ratios: [1, 2, 3.1], dur: 0.35, gain: 0.14 }); return noise(c, o, { t: t + 0.04, dur: 0.35, gain: 0.18, type: 'bandpass', freq: 1200, freqEnd: 3500, q: 1 }); },
  fish: (c, o, t) => { noise(c, o, { t, dur: 0.32, gain: 0.35, type: 'bandpass', freq: 1500, freqEnd: 400, q: 1.5 }); tone(c, o, { t: t + 0.04, dur: 0.12, gain: 0.18, type: 'sine', freq: 560, freqEnd: 220 }); return grains(c, o, t + 0.2, 4, 0.09, { dur: 0.08, gain: 0.08, type: 'bandpass', freq: 900, q: 2 }); },
  fire: (c, o, t) => { noise(c, o, { t, dur: 1.3, gain: 0.07, attack: 0.3, type: 'lowpass', freq: 380 }); noise(c, o, { t, dur: 1.3, gain: 0.035, attack: 0.4, type: 'bandpass', freq: 1400, q: 0.5 }); for (let i = 0; i < 7; i += 1) { const at = t + j(t + i, 1.2); click(c, o, { t: at, gain: 0.07 + j(t * 3 + i, 0.09), freq: 1600 + j(t + i * 7, 2000) }); if (i % 3 === 0) thump(c, o, { t: at, freq: 200, dur: 0.05, gain: 0.05 }); } return t + 1.3; },
  hiss: (c, o, t) => { noise(c, o, { t, dur: 0.9, gain: 0.35, attack: 0.02, type: 'highpass', freq: 3000, freqEnd: 6000 }); return noise(c, o, { t: t + 0.1, dur: 0.6, gain: 0.12, type: 'bandpass', freq: 800, q: 1 }); },
  torch: (c, o, t) => { noise(c, o, { t, dur: 0.5, gain: 0.4, type: 'bandpass', freq: 600, freqEnd: 2400, q: 0.7 }); return BANK.fire(c, o, t + 0.3); },
  // People: vowels, not buzzers.
  talk: (c, o, t) => { for (let i = 0; i < 4; i += 1) vowel(c, o, { t: t + i * 0.12, dur: 0.1, gain: 0.07, freq: 150 + wobble(t + i, 50), formant: 500 + j(t * 2 + i, 900), q: 5 }); return t + 0.55; },
  quarrel: (c, o, t) => { vowel(c, o, { t, dur: 0.3, gain: 0.16, freq: 200, freqEnd: 140, formant: 900, formantEnd: 500, q: 3 }); return vowel(c, o, { t: t + 0.36, dur: 0.36, gain: 0.18, freq: 230, freqEnd: 130, formant: 1100, formantEnd: 450, q: 3 }); },
  punch: (c, o, t) => { noise(c, o, { t: t - 0.03 > 0 ? t : t, dur: 0.08, gain: 0.25, type: 'bandpass', freq: 800, freqEnd: 2500, q: 0.8 }); thump(c, o, { t: t + 0.03, freq: 130, dur: 0.24, gain: 0.7 }); noise(c, o, { t: t + 0.03, dur: 0.12, gain: 0.5, type: 'lowpass', freq: 1200, freqEnd: 300 }); return vowel(c, o, { t: t + 0.08, dur: 0.25, gain: 0.1, freq: 170, freqEnd: 110, formant: 600, formantEnd: 350 }); },
  hurt: (c, o, t) => { vowel(c, o, { t, dur: 0.45, gain: 0.18, freq: 190, freqEnd: 90, formant: 800, formantEnd: 400, q: 3 }); return noise(c, o, { t, dur: 0.2, gain: 0.12, type: 'bandpass', freq: 900, q: 2 }); },
  heal: (c, o, t) => { for (let i = 0; i < 3; i += 1) tone(c, o, { t: t + i * 0.12, dur: 0.7, gain: 0.1, type: 'sine', freq: WARM[i] * 2 }); return t + 1; },
  chord: (c, o, t) => { WARM.forEach((f, i) => { tone(c, o, { t: t + i * 0.05, dur: 1.5, gain: 0.08, attack: 0.08, type: 'triangle', freq: f }); tone(c, o, { t: t + i * 0.05, dur: 1.5, gain: 0.03, attack: 0.1, type: 'sine', freq: f * 2.005 }); }); return t + 1.7; },
  murmur: (c, o, t) => { for (let i = 0; i < 6; i += 1) vowel(c, o, { t: t + i * 0.2 + j(t + i, 0.1), dur: 0.25, gain: 0.04, freq: 120 + j(t * 3 + i, 90), formant: 400 + j(t + i * 5, 800), q: 4 }); return noise(c, o, { t, dur: 1.3, gain: 0.06, attack: 0.3, type: 'bandpass', freq: 500, q: 1.5 }); },
  bell: (c, o, t) => { [1, 2.76, 5.4, 8.9].forEach((r, i) => { tone(c, o, { t, dur: 2.6 - i * 0.5, gain: 0.2 / (i + 1), attack: 0.004, type: 'sine', freq: 330 * r }); tone(c, o, { t, dur: 2.2 - i * 0.5, gain: 0.08 / (i + 1), attack: 0.004, type: 'sine', freq: 330 * r * 1.004 }); }); return t + 2.7; },
  gavel: (c, o, t) => { for (let i = 0; i < 2; i += 1) { const at = t + i * 0.22; click(c, o, { t: at, gain: 0.3 }); thump(c, o, { t: at, freq: 220, dur: 0.1, gain: 0.5 }); body(c, o, { t: at, freq: 700, ratios: [1, 2.2], dur: 0.18, gain: 0.08 }); } return t + 0.5; },
  clank: (c, o, t) => { body(c, o, { t, freq: 520, ratios: [1, 1.5, 2.9, 4.2], dur: 0.6, gain: 0.14, type: 'square' }); thump(c, o, { t, freq: 200, dur: 0.15, gain: 0.35 }); return body(c, o, { t: t + 0.12, freq: 780, ratios: [1, 1.4], dur: 0.4, gain: 0.05, type: 'square' }); },
  stone: (c, o, t) => { grains(c, o, t, 8, 0.08, { dur: 0.1, gain: 0.3, type: 'lowpass', freq: 800, freqEnd: 250 }); return BANK.sparkle(c, o, t + 0.5); },
  sparkle: (c, o, t) => { [523, 659, 784, 1047, 1319].forEach((f, i) => tone(c, o, { t: t + i * 0.07, dur: 0.6, gain: 0.07, type: 'sine', freq: f })); return t + 1; },
  // Animals.
  pop: (c, o, t) => tone(c, o, { t, dur: 0.08, gain: 0.3, type: 'sine', freq: 600, freqEnd: 200 }),
  cluck: (c, o, t) => { for (let i = 0; i < 3; i += 1) vowel(c, o, { t: t + i * 0.1, dur: 0.07, gain: 0.12, freq: 700 + wobble(t + i, 150), freqEnd: 400, formant: 1800, q: 3 }); return t + 0.35; },
  bleat: (c, o, t) => vowel(c, o, { t, dur: 0.5, gain: 0.14, freq: 330 + wobble(t, 40), freqEnd: 280, formant: 1200, formantEnd: 900, q: 3 }),
  moo: (c, o, t) => vowel(c, o, { t, dur: 0.95, gain: 0.16, attack: 0.08, freq: 140, freqEnd: 110, formant: 500, formantEnd: 350, q: 2 }),
  snort: (c, o, t) => noise(c, o, { t, dur: 0.18, gain: 0.3, type: 'lowpass', freq: 600, freqEnd: 250 }),
  howl: (c, o, t) => tone(c, o, { t, dur: 1.9, gain: 0.16, attack: 0.25, type: 'sine', freq: 300, freqEnd: 520, vibrato: 5.5, depth: 9 }),
  bird: (c, o, t) => { for (let i = 0; i < 3; i += 1) tone(c, o, { t: t + i * 0.1, dur: 0.09, gain: 0.06, type: 'sine', freq: 2400 + j(t + i, 900), freqEnd: 3600, vibrato: 40, depth: 200 }); return t + 0.4; },
  cricket: (c, o, t) => { for (let i = 0; i < 6; i += 1) tone(c, o, { t: t + i * 0.055, dur: 0.03, gain: 0.035, type: 'sine', freq: 4200 }); return t + 0.4; },
  wind: (c, o, t) => { noise(c, o, { t, dur: 4.5, gain: 0.05, attack: 1.8, type: 'lowpass', freq: 380, freqEnd: 260, q: 0.6 }); return noise(c, o, { t: t + 1, dur: 3.2, gain: 0.02, attack: 1.4, type: 'bandpass', freq: 900, freqEnd: 500, q: 0.8 }); },
  water: (c, o, t) => { for (let i = 0; i < 3; i += 1) noise(c, o, { t: t + i * 0.25, dur: 0.22, gain: 0.08, type: 'bandpass', freq: 900 + wobble(t + i, 300), q: 2 }); return t + 0.8; },
  // The rave.
  cheer: (c, o, t) => { noise(c, o, { t, dur: 1.8, gain: 0.2, attack: 0.3, type: 'bandpass', freq: 800, freqEnd: 1300, q: 0.8 }); for (let i = 0; i < 8; i += 1) vowel(c, o, { t: t + 0.1 + j(t + i, 1.2), dur: 0.35, gain: 0.05, freq: 180 + j(t * 3 + i, 160), formant: 700 + j(t + i * 3, 600), q: 3 }); for (let i = 0; i < 3; i += 1) tone(c, o, { t: t + 0.2 + i * 0.35, dur: 0.3, gain: 0.04, type: 'sine', freq: 2400 + j(t + i, 600), freqEnd: 3000, vibrato: 25, depth: 100 }); return t + 2; },
  airhorn: (c, o, t) => { [1, 1.26, 1.5, 2.02].forEach((r, i) => { tone(c, o, { t, dur: 1.2, gain: 0.1 / (1 + i * 0.3), attack: 0.02, type: 'sawtooth', freq: 233 * r, freqEnd: 222 * r, vibrato: 6, depth: 3 }); }); return noise(c, o, { t, dur: 1.2, gain: 0.05, attack: 0.05, type: 'bandpass', freq: 1200, q: 1 }); },
  whistle: (c, o, t) => tone(c, o, { t, dur: 0.55, gain: 0.1, attack: 0.02, type: 'sine', freq: 2700, freqEnd: 3500, vibrato: 30, depth: 150 }),
  bassdrop: (c, o, t) => { tone(c, o, { t, dur: 1.5, gain: 0.5, attack: 0.05, type: 'sine', freq: 180, freqEnd: 36 }); noise(c, o, { t, dur: 0.6, gain: 0.2, type: 'lowpass', freq: 3000, freqEnd: 200 }); return thump(c, o, { t: t + 1.4, freq: 60, dur: 0.5, gain: 0.5 }); },
  firewhoosh: (c, o, t) => { noise(c, o, { t, dur: 0.7, gain: 0.35, attack: 0.08, type: 'bandpass', freq: 400, freqEnd: 1800, q: 0.6 }); noise(c, o, { t: t + 0.05, dur: 0.6, gain: 0.12, attack: 0.1, type: 'lowpass', freq: 300 }); return grains(c, o, t + 0.4, 4, 0.08, { dur: 0.05, gain: 0.08, type: 'highpass', freq: 2000 }); },
  clink: (c, o, t) => { body(c, o, { t, freq: 2093, ratios: [1, 1.26, 1.5], dur: 0.6, gain: 0.07, type: 'sine' }); return body(c, o, { t: t + 0.09, freq: 2637, ratios: [1, 1.26], dur: 0.5, gain: 0.05, type: 'sine' }); },
  lighter: (c, o, t) => { click(c, o, { t, gain: 0.3, freq: 3000 }); click(c, o, { t: t + 0.06, gain: 0.2, freq: 2600 }); return noise(c, o, { t: t + 0.12, dur: 0.5, gain: 0.08, attack: 0.05, type: 'highpass', freq: 4000 }); },
  // The stream itself.
  stinger: (c, o, t) => { thump(c, o, { t, freq: 70, dur: 0.8, gain: 0.7 }); noise(c, o, { t, dur: 0.9, gain: 0.2, attack: 0.5, type: 'bandpass', freq: 300, freqEnd: 2400, q: 1 }); return body(c, o, { t: t + 0.02, freq: 110, ratios: [1, 1.5, 2], dur: 0.6, gain: 0.08, type: 'sine' }); },
  whoosh: (c, o, t) => noise(c, o, { t, dur: 0.45, gain: 0.16, attack: 0.15, type: 'bandpass', freq: 500, freqEnd: 1800, q: 0.8 }),
});

/** Every sound the bank can make. @type {ReadonlyArray<string>} */
export const NAMES = Object.freeze(Object.keys(BANK));
