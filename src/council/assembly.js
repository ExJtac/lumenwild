/**
 * @file The assembly: the Leader's twice-a-day check-in.
 *
 * At dawn (sky phase 0.25) and dusk (0.75) the settlement gathers a digest of
 * the day so far — stores, population, morale, what the council has on the
 * floor, which major proposals wait, what happened and what people are saying
 * about each other — logs it, and hands it to whoever is listening. Nothing
 * blocks: the major items are what the Leader is asked to look at, and if
 * they never do, the envelope's own chief-of-staff timers still apply.
 *
 * @module council/assembly
 */

/** Sky phases at which the assembly sits, and the name of each sitting. @type {ReadonlyArray<{at:number, sitting:string}>} */
export const SITTINGS = Object.freeze([
  Object.freeze({ at: 0.25, sitting: 'dawn' }),
  Object.freeze({ at: 0.75, sitting: 'dusk' }),
]);

/** Digests kept. @type {number} */
const HISTORY = 6;
/** Chronicle lines carried in a digest. @type {number} */
const EVENTS = 8;
/** Social notes carried in a digest. @type {number} */
const NOTES = 6;
/** Names in the lowest-morale list. @type {number} */
const LOWEST = 3;

const clamp = (n) => Math.max(0, Math.min(1, n));

/**
 * Morale, 0..1, as a word.
 * @param {number} m Mean morale.
 * @returns {string} 'grim' | 'low' | 'steady' | 'good' | 'high'.
 */
export const moraleWord = (m) => (m < 0.25 ? 'grim' : m < 0.42 ? 'low' : m < 0.6 ? 'steady' : m < 0.78 ? 'good' : 'high');

/**
 * Whether the sky moved from `from` to `to` across `at`, wrapping past
 * midnight counted.
 * @param {number} from Previous phase, 0..1.
 * @param {number} to Current phase, 0..1.
 * @param {number} at Threshold phase.
 * @returns {boolean} Crossed.
 */
export const crossed = (from, to, at) => (to < from ? from < at || to >= at : from < at && to >= at);

export class Assembly {
  /**
   * @param {import('../agents/society.js').Society} society The population.
   * @param {import('./council.js').Council|null} council The council, for the matter on the floor.
   * @param {import('./envelope.js').Envelope|null} envelope The Leader's inbox, for morale and majors.
   * @param {Object} [hooks] Callbacks: { onAssembly(digest) }.
   */
  constructor(society, council, envelope, hooks = {}) {
    this.society = society;
    this.council = council || null;
    this.envelope = envelope || null;
    this.hooks = hooks;
    /** Sky phase at the last update; null until the first, so a load never convenes. @type {number|null} */
    this.lastPhase = null;
    /** Digests, oldest first. @type {Array<Object>} */
    this.history = [];
    /** Whether the Leader has opened the latest digest. @type {boolean} */
    this.viewed = true;
    this.seq = 0;
  }

  /** @returns {Object|null} The latest digest. */
  get latest() { return this.history.length ? this.history[this.history.length - 1] : null; }

  /** @returns {boolean} Whether the latest digest carries major items the Leader has not looked at. */
  get needsLeader() {
    const d = this.latest;
    return Boolean(d && !this.viewed && d.openMajor.length);
  }

  /** The Leader has looked. @returns {void} */
  markViewed() { this.viewed = true; }

  /**
   * Watch the sky; convene when it crosses dawn or dusk.
   * @param {number} phase Sky phase, 0..1.
   * @param {number} scaledDt Elapsed in-game seconds (unused for timing; kept for symmetry with other systems).
   * @returns {Object|null} The digest when an assembly sat this tick.
   */
  update(phase, scaledDt) {
    if (typeof phase !== 'number' || Number.isNaN(phase)) return null;
    if (this.lastPhase === null) { this.lastPhase = phase; return null; }
    const from = this.lastPhase;
    this.lastPhase = phase;
    if (from === phase) return null;
    let sitting = null;
    for (const s of SITTINGS) if (crossed(from, phase, s.at)) sitting = s.sitting;
    return sitting ? this.convene(sitting) : null;
  }

  /**
   * Sit now, whatever the sky says.
   * @param {'dawn'|'dusk'} sitting Which sitting this is.
   * @returns {Object} The digest.
   */
  convene(sitting) {
    const digest = this.digest(sitting);
    this.history.push(digest);
    while (this.history.length > HISTORY) this.history.shift();
    this.viewed = false;
    const majors = digest.openMajor.length;
    const head = `${sitting === 'dawn' ? 'Dawn' : 'Dusk'} assembly, day ${digest.day}`;
    const text = `${head}: ${digest.population} souls, morale ${moraleWord(digest.morale)}, ${majors ? `${majors} major proposal${majors === 1 ? '' : 's'} for the Leader` : 'nothing waits on the Leader'}${digest.councilMatter ? `; the council sits on "${digest.councilMatter}"` : ''}.`;
    this.society.log.record('council', null, text, { phase: 'assembly', ...digest });
    if (this.hooks.onAssembly) this.hooks.onAssembly(digest);
    return digest;
  }

  /**
   * Gather the state of the settlement into one plain object.
   * @param {'dawn'|'dusk'} sitting Which sitting this is.
   * @returns {Object} The digest.
   */
  digest(sitting) {
    const society = this.society;
    const log = society.log;
    const agents = society.agents;
    const morale = this.envelope ? (a) => clamp(this.envelope.morale(a)) : (a) => clamp(a.needs.belonging || 0);
    const scored = agents.map((a) => ({ id: a.id, name: a.name, morale: morale(a) }));
    const mean = scored.length ? scored.reduce((s, x) => s + x.morale, 0) / scored.length : 0.5;
    const lowest = scored.slice().sort((x, y) => x.morale - y.morale).slice(0, LOWEST);
    const open = this.envelope ? this.envelope.open : [];
    const openMajor = open.filter((i) => i.major).map((i) => {
      const who = society.byId(i.from);
      return { id: i.id, from: i.from, name: who ? who.name : i.from, title: i.title, detail: i.detail || '' };
    });
    const session = this.council && this.council.session && this.council.busy ? this.council.session : null;
    const events = log.recent({ limit: 80 }).filter((e) => e.kind !== 'thought').slice(0, EVENTS).map((e) => ({ t: e.t, kind: e.kind, who: e.who, text: e.text }));
    const notes = log.recent({ kind: 'social', limit: NOTES }).map((e) => ({ t: e.t, who: e.who, text: e.text }));
    return {
      seq: this.seq += 1,
      at: society.elapsed,
      day: Math.floor(society.elapsed / log.daySeconds) + 1,
      sitting,
      stock: { ...society.settlement.stock },
      population: agents.length,
      morale: clamp(mean),
      lowestMorale: lowest,
      openMajor,
      openCount: open.length,
      councilMatter: session ? session.proposal.title : null,
      events,
      notes,
    };
  }

  /** @returns {Object} Serialisable state. */
  serialize() {
    return { lastPhase: this.lastPhase, history: this.history.slice(-HISTORY), viewed: this.viewed, seq: this.seq };
  }

  /**
   * Restore saved state.
   * @param {Object} raw Previously serialised state.
   * @returns {void}
   */
  restore(raw) {
    if (!raw || typeof raw !== 'object') return;
    this.lastPhase = typeof raw.lastPhase === 'number' ? raw.lastPhase : null;
    if (Array.isArray(raw.history)) {
      this.history = raw.history
        .filter((d) => d && typeof d.day === 'number' && typeof d.sitting === 'string')
        .map((d) => ({ ...d, openMajor: Array.isArray(d.openMajor) ? d.openMajor : [], lowestMorale: Array.isArray(d.lowestMorale) ? d.lowestMorale : [], events: Array.isArray(d.events) ? d.events : [], notes: Array.isArray(d.notes) ? d.notes : [], stock: d.stock || {} }))
        .slice(-HISTORY);
    }
    this.viewed = raw.viewed !== false;
    if (typeof raw.seq === 'number') this.seq = raw.seq;
  }
}
