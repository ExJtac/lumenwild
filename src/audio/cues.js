/**
 * @file What the valley sounds like: the chronicle, the verbs, the cells,
 * the animals and the sky turned into calls on the bank. Everything is
 * placed where it happens and heard from the camera, so a close shot hears
 * the axe and the wide shot hears the wind. Loops (an axe every 0.9 s, a
 * footstep every 0.4 s) run on per-person timers for whoever is within
 * earshot; one-offs come from chronicle entries as they land. Works on the
 * puppet and the live sim alike, since both keep the same fields.
 *
 * @module audio/cues
 */

import { FAR } from './mixer.js';

/** Chronicle `kind:phase` (or kind) → sound, with `loud` for a duck. */
export const LOG_CUES = Object.freeze({
  'event:fight': ['punch', true], 'event:sabotage': ['torch', true], 'event:arrest': ['clank', true], 'event:verdict': ['gavel', true],
  'event:release': ['clank'], 'event:injury': ['hurt'], 'event:tend': ['heal'], 'event:healed': ['heal'], 'event:douse': ['hiss'], 'event:fire': ['torch'],
  'event:ripe': ['pop'], 'event:missing': ['stinger', true], 'event:returned': ['chord'],
  'social:argument': ['quarrel'], 'social:accusation': ['quarrel', true], 'social:partner': ['chord'], 'social:breakup': ['hurt'], 'social:peace': ['chord'],
  'social:court': ['talk'], 'social:visit': ['talk'], 'social:talk': ['talk'], 'social:hall': ['murmur'], 'social:seek': ['whoosh'], 'social:found': ['chord'],
  'council:hall': ['murmur'], 'council:assembly': ['bell', true], 'council:envelope': ['talk'], council: ['gavel'], 'build:plot': ['till'],
  'event:rave': ['airhorn', true], 'event:firedance': ['firewhoosh'], 'social:dj': ['airhorn'], 'social:dance': ['whistle'], 'social:bar': ['clink'],
  'event:guests': ['murmur'], 'social:beg': ['talk'], 'social:stay': ['cheer', true], 'social:leave': ['murmur'], 'social:handover': ['airhorn', true], 'event:crowdsurf': ['cheer', true],
});
/** Chronicle text → sound, when the kind alone does not say. */
export const TEXT_CUES = Object.freeze([[/cairn/i, 'stone'], [/\begg/i, 'pop'], [/wol(f|ves)/i, 'howl'], [/to the store\b/i, 'drop'], [/\bmade an? \w/i, 'tinker'], [/torch|fire/i, 'torch']]);
/** Verb → [sound, seconds between], for the loop while someone is at it. */
export const VERB_CUES = Object.freeze([
  [/cutting|butcher/i, 'chop', 0.9], [/quarry|delving/i, 'quarry', 1.1], [/building/i, 'hammer', 0.7], [/foraging/i, 'rustle', 1.3],
  [/drinking/i, 'drink', 1.6], [/eating/i, 'eat', 1.3], [/fishing/i, 'fish', 4], [/hunting|stalking/i, 'bowstring', 6],
  [/tending the crops|sowing/i, 'sow', 1.5], [/reaping/i, 'reap', 1.0], [/crafting|making an?\b/i, 'tinker', 1.0], [/milking/i, 'milk', 1.8],
  [/shearing/i, 'shear', 1.1], [/tending the wounded/i, 'heal', 3.5], [/talking|visiting|town hall/i, 'talk', 2.8],
  [/squaring up|making an arrest/i, 'quarrel', 2.4], [/dousing|running water/i, 'hiss', 1.6],
  [/fire dancing/i, 'firewhoosh', 1.3], [/mixing cocktails|sipping a cocktail/i, 'clink', 2.6], [/smoking/i, 'lighter', 7], [/spinning the decks/i, 'whistle', 9],
  [/dancing/i, 'cheer', 6], [/crowd surfing/i, 'cheer', 1.5], [/begging/i, 'talk', 2],
]);
/** Seconds between footsteps, snores, hearth crackles, animal calls, ambience. */
const STEP_EVERY = 0.42, SNORE_EVERY = 3.6, FIRE_EVERY = 1.2, FAUNA_EVERY = 1.0, BIRD_EVERY = 4, CRICKET_EVERY = 1.6, WIND_EVERY = 4;
/** Cell edits per second past which a burst is a snapshot, not a hammer. @type {number} */
export const BURST = 12;
/** Species id → its call. */
const CALLS = Object.freeze([[/chick|hen/i, 'cluck'], [/goat|sheep/i, 'bleat'], [/cow|ox|cattle/i, 'moo'], [/deer/i, 'snort'], [/wolf/i, 'howl']]);

/**
 * The sound for a chronicle entry, if any.
 * @param {Object} entry `{ kind, text, data }`.
 * @returns {{name: string, loud: boolean}|null} What to play.
 */
export function cueFor(entry) {
  if (!entry || entry.kind === 'thought') return null;
  const d = entry.data || {};
  const tag = d.phase || d.event || d.kind;
  const hit = (tag && LOG_CUES[`${entry.kind}:${tag}`]) || null;
  if (hit) return { name: hit[0], loud: Boolean(hit[1]) };
  for (const [re, name] of TEXT_CUES) if (re.test(entry.text || '')) return { name, loud: false };
  const plain = LOG_CUES[entry.kind];
  return plain ? { name: plain[0], loud: Boolean(plain[1]) } : null;
}

/**
 * The loop for a verb, if any.
 * @param {string} verb The agent's verb.
 * @returns {{name: string, every: number}|null} What to repeat.
 */
export function loopFor(verb) {
  if (!verb) return null;
  for (const [re, name, every] of VERB_CUES) if (re.test(verb)) return { name, every };
  return null;
}

export class Cues {
  /**
   * @param {import('./mixer.js').Mixer} mixer The mixer.
   * @param {Object} deps { society, world, town?, sky?, random? }.
   */
  constructor(mixer, { society, world, town = null, sky = null, random = Math.random }) {
    this.mixer = mixer;
    this.society = society;
    this.world = world;
    this.town = town;
    this.sky = sky;
    this.random = random;
    this.lastSeq = society.log.seq;
    /** Per-person next-due times by loop name. @type {Map<string, number>} */
    this.due = new Map();
    this.clock = 0;
    this.cells = 0; this.cellWindow = 0; this.muteCells = false;
    this.fireAt = 0; this.faunaAt = 0; this.birdAt = 0; this.cricketAt = 0; this.windAt = 0;
    this.played = [];
  }

  /**
   * Play with a memory of it, for the suite.
   * @param {string} name Bank name. @param {Object|null} pos Where. @param {number} [level] Gain.
   * @returns {boolean} Whether it played.
   */
  play(name, pos, level = 1) {
    const ok = this.mixer.play(name, pos, level);
    if (ok) { this.played.push(name); if (this.played.length > 64) this.played.shift(); }
    return ok;
  }

  /**
   * A cell changed under someone's hands.
   * @param {number} x World X. @param {number} y World Y. @param {number} z World Z. @param {number} id New material, 0 for taken.
   * @returns {void}
   */
  onCell(x, y, z, id) {
    this.cells += 1;
    if (this.muteCells || this.cells > BURST) { this.muteCells = true; return; }
    this.play(id === 0 ? 'break' : 'hammer', { x: x + 0.5, y, z: z + 0.5 }, 0.8);
  }

  /**
   * One frame of listening.
   * @param {number} dt Frame seconds.
   * @returns {void}
   */
  update(dt) {
    this.clock += dt;
    this.cellWindow += dt;
    if (this.cellWindow >= 1) { this.cellWindow = 0; this.cells = 0; this.muteCells = false; }
    this.chronicle();
    this.people();
    this.hearthAndFires();
    this.animals();
    this.ambience();
  }

  /** New chronicle lines. @returns {void} */
  chronicle() {
    const entries = this.society.log.entries;
    const start = entries.findIndex((e) => e.id > this.lastSeq);
    if (start < 0) { if (entries.length) this.lastSeq = Math.max(this.lastSeq, entries[entries.length - 1].id); return; }
    let played = 0;
    for (let i = start; i < entries.length && played < 4; i += 1) {
      const e = entries[i];
      this.lastSeq = Math.max(this.lastSeq, e.id);
      const cue = cueFor(e);
      if (!cue) continue;
      const who = e.who ? this.society.byId(e.who) : null;
      const pos = who ? who.position : e.data && typeof e.data.x === 'number' ? { x: e.data.x, y: e.data.y || 0, z: e.data.z } : null;
      if (this.play(cue.name, pos, cue.loud ? 1 : 0.9)) played += 1;
      if (cue.loud) this.mixer.duck();
    }
  }

  /** Loops for whoever is within earshot: steps, work, snores. @returns {void} */
  people() {
    const cam = this.mixer.camera;
    for (const a of this.society.agents) {
      if (cam && a.position.distanceTo(cam.position) > FAR) continue;
      const asleep = Boolean(a.plan && a.plan.sleep);
      if (a.state === 'travelling') this.loop(`${a.id}:step`, STEP_EVERY, 'footstep', a.position, 0.7);
      else if (asleep) this.loop(`${a.id}:snore`, SNORE_EVERY, 'snore', a.position, 0.8);
      else if (a.state === 'acting') {
        const l = loopFor(a.verb);
        if (l) this.loop(`${a.id}:${l.name}`, l.every, l.name, a.position, 1);
      }
    }
  }

  /**
   * Fire a loop when its timer is due, with a little scatter.
   * @param {string} key Timer key. @param {number} every Seconds. @param {string} name Sound. @param {Object} pos Where. @param {number} level Gain.
   * @returns {void}
   */
  loop(key, every, name, pos, level) {
    const at = this.due.get(key);
    if (at !== undefined && this.clock < at) return;
    this.due.set(key, this.clock + every * (0.85 + this.random() * 0.3));
    this.play(name, pos, level);
  }

  /** The hearth's fire and any cell alight. @returns {void} */
  hearthAndFires() {
    if (this.clock < this.fireAt) return;
    this.fireAt = this.clock + FIRE_EVERY;
    const h = this.society.settlement.hearth;
    this.play('fire', { x: h.x, y: h.y + 1, z: h.z }, 0.6);
    const burning = this.town && this.town.fire && this.town.fire.burning;
    if (burning && burning.size) {
      const first = burning.values().next().value;
      if (first) this.play('fire', { x: first.x, y: first.y, z: first.z }, 1);
    }
  }

  /** One animal within earshot speaks up now and then. @returns {void} */
  animals() {
    if (this.clock < this.faunaAt) return;
    this.faunaAt = this.clock + FAUNA_EVERY;
    const herds = this.town && this.town.fauna && this.town.fauna.herds;
    if (!herds || !herds.size) return;
    const list = [...herds.entries()].filter(([, h]) => h.count > 0);
    if (!list.length) return;
    const [id, herd] = list[Math.floor(this.random() * list.length)];
    const call = CALLS.find(([re]) => re.test(id));
    if (!call) return;
    const night = this.sky ? (this.sky.phase < 0.25 || this.sky.phase > 0.75) : false;
    if (call[1] === 'howl' && (!night || this.random() > 0.15)) return;
    if (this.random() > 0.55) return;
    const i = Math.floor(this.random() * herd.count);
    this.play(call[1], { x: herd.x[i], y: herd.y[i], z: herd.z[i] }, 0.9);
  }

  /** Birds by day, crickets by night, wind always, from around the lens. @returns {void} */
  ambience() {
    const cam = this.mixer.camera;
    const around = (r) => (cam ? { x: cam.position.x + (this.random() - 0.5) * r, y: cam.position.y, z: cam.position.z + (this.random() - 0.5) * r } : null);
    const phase = this.sky ? this.sky.phase : 0.5;
    const day = phase > 0.24 && phase < 0.78;
    if (day && this.clock >= this.birdAt) { this.birdAt = this.clock + BIRD_EVERY * (0.6 + this.random()); this.play('bird', around(30), 0.9); }
    if (!day && this.clock >= this.cricketAt) { this.cricketAt = this.clock + CRICKET_EVERY * (0.7 + this.random() * 0.6); this.play('cricket', around(24), 0.9); }
    if (this.clock >= this.windAt) { this.windAt = this.clock + WIND_EVERY; this.play('wind', null, day ? 0.8 : 0.5); }
  }
}
