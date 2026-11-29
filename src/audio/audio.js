/**
 * @file The audio layer in one handle: the mixer, the music and the cues,
 * wired to the world. Browsers start sound only after a gesture or a
 * policy allowance, so the handle keeps trying: on install, on every
 * pointer or key (registered before anything that might swallow them), and
 * every few seconds until the context runs. On for everyone — the music
 * and the valley's noises are part of the place — and a visitor's mute is
 * remembered by the sound button; the broadcast cannot be muted.
 *
 * @module audio/audio
 */

import { Mixer } from './mixer.js';
import { Music } from './music.js';
import { Cues } from './cues.js';
import { raveLive, DEFAULT_BPM } from '../agents/rave.js';

/** Real seconds between attempts to start a locked context. @type {number} */
const RETRY = 3;
/** Real seconds the party or the day must hold before the deck changes mood. @type {number} */
export const MOOD_HOLD = 45;
/** The events that count as a gesture for autoplay. @type {ReadonlyArray<string>} */
const GESTURES = Object.freeze(['pointerdown', 'keydown', 'touchstart']);
/** Storage key for the visitor's choice. @type {string} */
export const SOUND_KEY = 'lumenwild.sound';

/**
 * Whether the visitor wants sound: on for everyone unless they turned it
 * off last time. The browser still waits for their first click or key.
 * @returns {boolean} True unless remembered off.
 */
export function soundRemembered() {
  try { return localStorage.getItem(SOUND_KEY) !== '0'; } catch { return true; }
}

/**
 * Stand the audio up.
 * @param {Object} deps { society, camera, world, sky?, town? }.
 * @param {Object} [opts] { enabled?, music?, base?, context?, fetchImpl?, makeAudio?, random? }.
 * @returns {Object} Handle: mixer, music, cues, update, unlock, cue, setEnabled, enabled, nowPlaying, dispose.
 */
export function installAudio({ society, camera, world, sky = null, town = null }, opts = {}) {
  const mixer = new Mixer({ camera, context: opts.context });
  const music = new Music(mixer, { base: opts.base, fetchImpl: opts.fetchImpl, makeAudio: opts.makeAudio, random: opts.random });
  const cues = new Cues(mixer, { society, world, town, sky, random: opts.random });
  let enabled = Boolean(opts.enabled), retry = 0, unlocking = false, beat = 0;
  let wantedMood = '', moodHeld = 0;
  const musicWanted = opts.music !== false;

  const setBlock = world.setBlock.bind(world);
  world.setBlock = (x, y, z, id) => {
    const changed = setBlock(x, y, z, id);
    if (changed && enabled) cues.onCell(x, y, z, id);
    return changed;
  };

  /** Try to start the clock and the music. @returns {void} */
  const unlock = () => {
    if (!enabled || unlocking) return;
    unlocking = true;
    mixer.unlock().then((ok) => {
      unlocking = false;
      if (!ok || !musicWanted) return;
      if (music.loaded) music.start();
      else music.load().then(() => music.start());
    }).catch(() => { unlocking = false; });
  };
  const onGesture = () => unlock();
  if (typeof window !== 'undefined' && window.addEventListener) for (const type of GESTURES) window.addEventListener(type, onGesture, { capture: true, passive: true });
  unlock();

  return {
    mixer, music, cues,
    /** @returns {boolean} Whether sound is wanted. */
    get enabled() { return enabled; },
    /** @returns {string} The track on now, or ''. */
    get nowPlaying() { return mixer.running && music.title ? music.title : ''; },
    unlock,
    /**
     * Turn sound on or off, remembering the choice.
     * @param {boolean} on Wanted state.
     * @returns {void}
     */
    setEnabled(on) {
      enabled = Boolean(on);
      try { localStorage.setItem(SOUND_KEY, enabled ? '1' : '0'); } catch { /* private mode */ }
      if (enabled) unlock();
      else if (mixer.ctx && mixer.ctx.state === 'running' && typeof mixer.ctx.suspend === 'function') mixer.ctx.suspend().catch(() => {});
    },
    /**
     * Play one sound from the bank, everywhere or at a place.
     * @param {string} name Bank name. @param {Object|null} [pos] Where. @param {number} [level] Gain. @param {boolean} [duck] Dip the music.
     * @returns {boolean} Whether it played.
     */
    cue(name, pos = null, level = 1, duck = false) {
      if (!enabled) return false;
      const ok = mixer.play(name, pos, level);
      if (ok && duck) mixer.duck();
      return ok;
    },
    /**
     * One frame.
     * @param {number} dt Frame seconds.
     * @returns {void}
     */
    update(dt) {
      if (!enabled) return;
      retry -= dt;
      if (!mixer.running) { if (retry <= 0) { retry = RETRY; unlock(); } return; }
      // The rave gets the party tracks; the day gets the rest. The switch
      // waits until the state has held a while, so a flicker of verbs
      // between plans cannot reshuffle the deck every few seconds.
      const want = sky && raveLive(society, sky.phase) ? 'party' : 'chill';
      if (want !== wantedMood) { wantedMood = want; moodHeld = 0; } else moodHeld += dt;
      if (moodHeld >= MOOD_HOLD || !music.mood) music.setMood(want);
      cues.update(dt);
      music.update(dt);
      beat = mixer.beat(dt, DEFAULT_BPM);
    },
    /** @returns {number} The beat pulse, 0..1, for lights and bodies. */
    get beat() { return beat; },
    /** Tear it down. @returns {void} */
    dispose() {
      if (typeof window !== 'undefined' && window.removeEventListener) for (const type of GESTURES) window.removeEventListener(type, onGesture, { capture: true });
      world.setBlock = setBlock;
      music.dispose();
      mixer.dispose();
    },
  };
}
