/**
 * @file The music: the playlist in `public/music/playlist.json`, shuffled,
 * played end to end with a crossfade and reshuffled forever. Two decks,
 * each an `<audio>` element on the mixer's music bus, so one track fades in
 * while the last fades out. A track that fails to load is skipped. The
 * deck never restarts the same track twice in a row across a reshuffle.
 *
 * @module audio/music
 */

/** Seconds of overlap between tracks. @type {number} */
export const CROSSFADE = 3;
/** Picks a track stays off the deck after playing, pool allowing. @type {number} */
export const HISTORY = 8;

/**
 * A track's family: its title with version marks stripped, so "neon-combat"
 * and "neon-combat-1" or "the-filing" and "the-filingv2" count as twins.
 * @param {string} file A file name.
 * @returns {string} The family key.
 */
export function familyOf(file) {
  let s = String(file || '').toLowerCase().replace(/\.mp3$/, '');
  for (let guard = 0; guard < 6; guard += 1) {
    const next = s.replace(/[-_ ]*(v\d+|\(\d+\)|\d+|ii|remix|edit|version|the evolved|evolved|melodic)$/, '');
    if (next === s) break;
    s = next;
  }
  return s.replace(/[^a-z]/g, '');
}

/**
 * A Fisher–Yates shuffle with a supplied generator.
 * @param {Array} list The list, copied.
 * @param {() => number} random Uniform 0..1.
 * @param {*} [avoidFirst] A value not to put first if any other exists.
 * @returns {Array} A new order.
 */
export function shuffle(list, random, avoidFirst) {
  const out = list.slice();
  for (let i = out.length - 1; i > 0; i -= 1) { const j = Math.floor(random() * (i + 1)); [out[i], out[j]] = [out[j], out[i]]; }
  if (out.length > 1 && out[0] === avoidFirst) [out[0], out[1]] = [out[1], out[0]];
  return out;
}

export class Music {
  /**
   * @param {import('./mixer.js').Mixer} mixer The mixer.
   * @param {Object} [opts] { base?: string, random?: () => number, fetchImpl?, makeAudio?: () => HTMLAudioElement }.
   */
  constructor(mixer, opts = {}) {
    this.mixer = mixer;
    this.base = opts.base || '/music/';
    this.random = opts.random || Math.random;
    this.fetchImpl = opts.fetchImpl || (typeof fetch === 'function' ? fetch.bind(globalThis) : null);
    this.makeAudio = opts.makeAudio || (() => new Audio());
    /** @type {Array<{file: string, title: string}>} */
    this.tracks = [];
    this.order = [];
    this.orderMood = null;
    this.index = -1;
    this.decks = [];
    this.active = -1;
    this.fading = false;
    this.title = '';
    this.loaded = false;
    this.wanted = false;
    /** The mood preferred for the next picks: 'party', 'chill' or ''. */
    this.mood = '';
    /** Files played lately, oldest first, and how many picks so far. */
    this.history = [];
    this.picks = 0;
  }

  /**
   * Fetch the playlist. Never throws.
   * @returns {Promise<number>} How many tracks.
   */
  async load() {
    if (!this.fetchImpl) return 0;
    try {
      const res = await this.fetchImpl(`${this.base}playlist.json`, { cache: 'no-store' });
      const data = await res.json();
      this.tracks = Array.isArray(data.tracks) ? data.tracks.filter((t) => t && typeof t.file === 'string') : [];
    } catch { this.tracks = []; }
    this.loaded = true;
    return this.tracks.length;
  }

  /** A deck: an element wired to the music bus. @param {number} i Deck index. @returns {Object} The deck. */
  deck(i) {
    if (this.decks[i]) return this.decks[i];
    const el = this.makeAudio();
    el.preload = 'auto'; el.crossOrigin = 'anonymous';
    const ctx = this.mixer.ctx;
    const gain = ctx.createGain(); gain.gain.value = 0; gain.connect(this.mixer.music);
    const source = ctx.createMediaElementSource(el); source.connect(gain);
    const deck = { el, gain, track: null, failed: false };
    el.addEventListener('error', () => { deck.failed = true; });
    el.addEventListener('ended', () => { if (this.active === i) this.next(); });
    this.decks[i] = deck;
    return deck;
  }

  /**
   * Begin, or resume wanting to begin once the mixer runs.
   * @returns {void}
   */
  start() { this.wanted = true; }

  /**
   * Prefer one mood from here on: 'party' for the rave, 'chill' for the day,
   * '' for anything. The order is rebuilt from the tracks of that mood (all
   * of them when none carry it); the track playing is not cut.
   * @param {string} mood A mood tag.
   * @returns {void}
   */
  setMood(mood) {
    if (mood === this.mood) return;
    this.mood = mood;
    this.order = []; this.index = -1;
  }

  /**
   * The next track: from the mood's pool, never one heard in the last
   * `HISTORY` picks while the pool allows, and never a near-twin of the
   * last few (the same title with a v2, a (1) or a number). Reshuffles
   * when the order runs out.
   * @returns {Object|null} A track.
   */
  pickNext() {
    if (!this.tracks.length) return null;
    this.index += 1;
    // Every fourth daytime pick opens the full list. An order belongs to its
    // effective mood, so a cached chill-only order cannot bypass that choice.
    const mood = this.mood === 'chill' && this.picks % 4 === 3 ? '' : this.mood;
    if (this.index >= this.order.length || this.orderMood !== mood) {
      const wanted = mood ? this.tracks.filter((t) => t.mood === mood) : [];
      const pool = wanted.length ? wanted : this.tracks;
      const recent = new Set(this.history.slice(-Math.min(HISTORY, pool.length - 1)));
      const fresh = pool.filter((t) => !recent.has(t.file));
      const last = this.active >= 0 && this.decks[this.active] ? this.decks[this.active].track : null;
      this.order = shuffle(fresh.length ? fresh : pool, this.random, last); this.index = 0;
      this.orderMood = mood;
    }
    // Keep twins apart: skip ahead while the family was heard in the last few.
    const families = this.history.slice(-3).map((f) => familyOf(f));
    let i = this.index;
    while (i < this.order.length - 1 && families.includes(familyOf(this.order[i].file))) i += 1;
    if (i !== this.index) { const [t] = this.order.splice(i, 1); this.order.splice(this.index, 0, t); }
    const track = this.order[this.index];
    this.history.push(track.file); if (this.history.length > HISTORY * 2) this.history.shift();
    this.picks += 1;
    return track;
  }

  /**
   * Move to the next track on the other deck with a crossfade.
   * @returns {boolean} Whether a track started.
   */
  next() {
    if (!this.mixer.running) return false;
    const track = this.pickNext();
    if (!track) return false;
    const from = this.active >= 0 ? this.decks[this.active] : null;
    const to = this.deck(this.active === 0 ? 1 : 0);
    const t = this.mixer.ctx.currentTime;
    to.track = track; to.failed = false;
    to.el.src = `${this.base}${encodeURIComponent(track.file)}`;
    to.el.currentTime = 0;
    to.gain.gain.cancelScheduledValues(t); to.gain.gain.setValueAtTime(0.0001, t); to.gain.gain.linearRampToValueAtTime(1, t + CROSSFADE);
    const play = to.el.play(); if (play && play.catch) play.catch(() => { to.failed = true; });
    if (from) {
      from.gain.gain.cancelScheduledValues(t); from.gain.gain.setValueAtTime(from.gain.gain.value, t); from.gain.gain.linearRampToValueAtTime(0.0001, t + CROSSFADE);
      const old = from.el; setTimeout(() => { if (this.decks[this.active] !== from) old.pause(); }, CROSSFADE * 1000 + 100);
    }
    this.active = this.decks.indexOf(to);
    this.title = track.title || track.file;
    this.fading = false;
    return true;
  }

  /**
   * Keep the music going: start when possible, crossfade near each end, skip failures.
   * @param {number} dt Frame seconds (unused, for symmetry).
   * @returns {void}
   */
  update(dt) {
    if (!this.wanted || !this.loaded || !this.mixer.running || !this.tracks.length) return;
    if (this.active < 0) { this.next(); return; }
    const deck = this.decks[this.active];
    if (deck.failed) { this.next(); return; }
    const el = deck.el;
    if (!this.fading && Number.isFinite(el.duration) && el.duration > 0 && el.duration - el.currentTime <= CROSSFADE) { this.fading = true; this.next(); }
  }

  /** Stop both decks. @returns {void} */
  dispose() {
    for (const d of this.decks) { if (d) { try { d.el.pause(); } catch { /* fine */ } d.el.src = ''; } }
    this.decks = []; this.active = -1; this.wanted = false;
  }
}
