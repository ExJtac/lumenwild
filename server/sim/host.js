/**
 * @file The world, awake on the server. The same `Society`, council, envelope,
 * town hall, assembly and town systems the browser runs, with no scene: the
 * people live without bodies and every viewer draws them from the stream.
 *
 * The valley keeps its own clock at `TIME_SCALE`; the world is saved every
 * minute and on shutdown. The host also carries what a browser cannot: memory
 * (`memory.js`), the emotion in their words (`emotion.js`), the ledger, and
 * the observatory. Contract with the browser: `memory/host.md`.
 *
 * @module server/sim/host
 */

import { World } from '../../src/world/world.js';
import { findSpawn } from '../../src/spawn.js';
import { floorAt } from '../../src/agents/pathfind.js';
import { Society, TIME_SCALE } from '../../src/agents/society.js';
import { Council } from '../../src/council/council.js';
import { Envelope } from '../../src/council/envelope.js';
import { TownHall } from '../../src/council/townhall.js';
import { Assembly } from '../../src/council/assembly.js';
import { Ledger } from '../../src/council/ledger.js';
import { installTown } from '../../src/boot/townLayer.js';
import { SelfResolver } from '../../src/systems/resolve.js';
import { buildSave, applySave, validSave } from '../../src/systems/persistence.js';
import { DAY_SECONDS } from '../../src/core/constants.js';
import { applyFeeling, lookupFeeling } from '../../src/agents/feelings.js';
import { HostMinds } from './minds.js';
import { Store, AUTOSAVE_SECONDS } from './store.js';
import { Hub } from './stream.js';
import { Memory, MiniLmEmbedder } from './memory.js';
import { classify, lexiconEmotion } from './emotion.js';
import { sessionView, tickView, vitalsView, stateView, hello, info } from './views.js';

/** Milliseconds between simulation steps. @type {number} */
export const TICK_MS = 250;
/** Chunks kept generated around the hearth: the clearing and its forest ring. @type {number} */
const HOME_RADIUS = 5;
/** Real seconds between stream events of each kind. @readonly */
const EVERY = Object.freeze({ tick: 0.5, vitals: 5, state: 60, ground: 2, snapshot: 10 });
/** Where in the cycle the valley is founded: mid-morning, like a fresh session's sky. @type {number} */
const FOUNDING_PHASE = 0.3;
/** How much a classifier's reading of a thought or a reply moves them, against their own named feeling. @readonly */
const FELT = Object.freeze({ thought: 0.5, reply: 0.3 });

export class Host {
  /**
   * @param {Object} options { seed, dataDir, log }.
   */
  constructor({ seed, dataDir, log }) {
    this.store = new Store(dataDir);
    this.hub = new Hub();
    this.say = typeof log === 'function' ? log : () => {};
    this.version = 0;
    this.errors = 0;
    this.outbox = { log: [], edits: [] };
    this.clocks = { tick: 0, vitals: 1, state: EVERY.state, save: AUTOSAVE_SECONDS, ground: EVERY.ground };
    this.last = Date.now();
    this.startedAt = Date.now();
    this.timer = null;
    this.snapshotCache = { at: 0, text: '' };
    this.phase = FOUNDING_PHASE;
    /** Ticked and stopped with the world (the observatory); and who hears every chronicle line. */
    this.extras = []; this.observatory = null; this.logListeners = [];

    const saved = validSave(this.store.load());
    const world = new World(saved ? saved.seed : seed);
    this.world = world;
    const spawn = findSpawn(world);
    world.ensureAround(spawn.x, spawn.z, HOME_RADIUS);
    const sx = Math.round(spawn.x), sz = Math.round(spawn.z);
    const groundY = floorAt(world, sx, sz, Math.round(spawn.y));
    this.centre = { x: sx, y: groundY >= 0 ? groundY : Math.round(spawn.y), z: sz };

    const society = new Society(world, null, this.centre);
    this.society = society;
    // Everything that happens is remembered, so a mind is handed what matters now.
    this.memory = new Memory({ embedder: new MiniLmEmbedder(), daySeconds: society.log.daySeconds });
    this.council = new Council(society, {
      onOpen: () => this.sessionChanged(),
      onPhase: () => this.sessionChanged(),
      // The ledger measures before the law acts, so a trial's record precedes its verdict.
      onResolved: (session) => { this.ledger.onCouncil(session); this.town.law.onCouncilResolved(session); this.sessionChanged(); },
    });
    this.envelope = new Envelope(society, { onSettled: (item) => this.ledger.onEnvelope(item) });
    society.envelope = this.envelope;
    this.ledger = new Ledger(society, { envelope: this.envelope });
    this.townhall = new TownHall(society, {});
    this.assembly = new Assembly(society, this.council, this.envelope, {});
    this.town = installTown({ scene: null, world, society, council: this.council, envelope: this.envelope });
    this.resolver = new SelfResolver(society);
    this.minds = new HostMinds(society, {
      context: (agent) => this.mindContext(agent),
      onProposal: (agent, p) => this.envelope.propose(agent, p),
      onThought: (agent, reply) => this.feel(agent, reply.thought, reply.feeling, FELT.thought),
    });
    /** The Leader's scrolling line for the stream, or ''. @type {string} */
    this.ticker = '';
    this.systems = {
      serialize: () => ({ envelope: this.envelope.serialize(), assembly: this.assembly.serialize(), ledger: this.ledger.serialize(), ticker: this.ticker || '' }),
      restore: (raw) => {
        if (!raw) return;
        if (raw.envelope) this.envelope.restore(raw.envelope);
        if (raw.assembly) this.assembly.restore(raw.assembly);
        if (raw.ledger) this.ledger.restore(raw.ledger);
        if (typeof raw.ticker === 'string') this.ticker = raw.ticker;
      },
    };
    this.layer = { society, council: this.council, systems: this.systems, town: this.town };
    this.state = { world, player: { position: { x: sx + 0.5, y: this.centre.y, z: sz + 0.5 } }, settlement: this.layer };

    this.wireOutboxes();
    this.restored = Boolean(saved) && applySave(saved, this.state);
    if (this.restored) { world.ensureAround(sx, sz, HOME_RADIUS); this.memory.prime(society.log.entries); }
    else society.record('The valley is founded: eighteen people, a clearing, and nothing else.');
    this.phase = this.simPhase();
    this.say(`${this.restored ? 'World restored' : 'World founded'}: seed ${world.seed}, day ${this.day}, ${society.agents.length} people.`);
  }

  /** @returns {number} Day number, from 1. */
  get day() { return Math.floor(this.society.elapsed / this.society.log.daySeconds) + 1; }

  /**
   * The sky's position from the valley's own clock: founded mid-morning, then
   * elapsed / `DAY_SECONDS`, so a restart puts the sun back where it was.
   * @returns {number} Phase 0..1, 0 midnight, 0.5 noon.
   */
  simPhase() {
    const p = FOUNDING_PHASE + this.society.elapsed / DAY_SECONDS;
    return p - Math.floor(p);
  }

  /**
   * Every chronicle line goes into the outbox for the stream and into memory;
   * every changed cell into the outbox — on top of what they already do.
   * @returns {void}
   */
  wireOutboxes() {
    const log = this.society.log;
    const record = log.record.bind(log);
    log.record = (kind, who, text, data) => {
      const e = record(kind, who, text, data);
      this.outbox.log.push(e); this.memory.remember(e);
      for (const fn of this.logListeners) fn(e);
      return e;
    };
    const world = this.world;
    const setBlock = world.setBlock.bind(world);
    world.setBlock = (x, y, z, id) => {
      const changed = setBlock(x, y, z, id);
      if (changed) this.outbox.edits.push([Math.floor(x), Math.floor(y), Math.floor(z), id]);
      return changed;
    };
  }

  /**
   * What a mind or a conversation should know beyond the person: the matter
   * on the floor, the standing aims, and what memory judges relevant to this
   * moment — or to what was just said to them.
   * @param {Object} [agent] The thinker; without one, no recall.
   * @param {string} [topic] Words to recall around, else their own situation.
   * @returns {Promise<{matter: string, objectives: string[], recall?: string[]}>} Context.
   */
  async mindContext(agent = null, topic = '') {
    const c = this.council;
    const ctx = { matter: c.busy && c.session ? c.session.proposal.title : '', objectives: this.envelope.objectives().map((o) => o.text) };
    if (agent) {
      const query = `${topic || `${agent.think} ${agent.verb} ${agent.pressing ? agent.pressing.key : ''}`} ${ctx.matter}`;
      ctx.recall = await this.memory.recall(query, { who: agent.id, now: this.society.elapsed });
    }
    return ctx;
  }

  /**
   * What the words carry: the classifier (or the lexicon) reads a thought or a
   * reply, and an emotion the speaker's own word did not name moves them a
   * little more. Fire-and-forget: the first call downloads a model.
   * @param {Object} agent The speaker. @param {string} text Their words.
   * @param {string} named The feeling they named themselves. @param {number} weight How far to move.
   * @returns {void}
   */
  feel(agent, text, named, weight) {
    if (!text) return;
    const own = lookupFeeling(named);
    classify(text)
      .then((r) => r || lexiconEmotion(text))
      .then((r) => { if (r && r.score >= 0.5 && (!own || own.emotion !== r.emotion) && this.society.agents.includes(agent)) applyFeeling(agent, r.word, weight); })
      .catch(() => {});
  }

  /** Begin stepping, and warm the classifier so the first thought does not wait on a download. @returns {void} */
  start() {
    if (this.timer) return;
    this.last = Date.now();
    this.timer = setInterval(() => this.tick(), TICK_MS);
    classify('The valley wakes.').catch(() => {});
  }

  /** Stop stepping, save, and close every stream. @returns {void} */
  stop() {
    if (this.timer) { clearInterval(this.timer); this.timer = null; }
    this.save();
    for (const x of this.extras) { try { x.stop(); } catch { /* the world still stops */ } }
    this.hub.closeAll();
  }

  /**
   * One real-time step. Nothing here may throw the world away: a fault is
   * counted and the next step runs.
   * @param {number} [now] Epoch milliseconds, injectable for headless checks.
   * @returns {void}
   */
  tick(now = Date.now()) {
    const dt = Math.max(0, Math.min(2, (now - this.last) / 1000));
    this.last = now;
    try {
      const phase = this.simPhase();
      this.phase = phase;
      this.society.update(dt, phase);
      this.minds.update(dt);
      const scaled = dt * TIME_SCALE;
      this.council.update(scaled);
      this.envelope.update(scaled);
      this.townhall.update();
      this.assembly.update(phase, scaled);
      this.ledger.update(scaled);
      this.town.update(dt, scaled);
      this.resolver.update(scaled);
      this.keepGround(dt);
      this.stream(dt);
      this.hub.pulse(dt);
      for (const x of this.extras) x.tick(dt);
      this.clocks.save -= dt;
      if (this.clocks.save <= 0) { this.clocks.save = AUTOSAVE_SECONDS; this.save(); }
    } catch (err) {
      this.errors += 1;
      if (this.errors <= 5) this.say(`Host step failed: ${err && err.message ? err.message : err}`);
    }
  }

  /**
   * Terrain exists wherever anyone walks; nothing is ever pruned.
   * @param {number} dt Real seconds.
   * @returns {void}
   */
  keepGround(dt) {
    this.clocks.ground -= dt;
    if (this.clocks.ground > 0) return;
    this.clocks.ground = EVERY.ground;
    for (const a of this.society.agents) this.world.ensureAround(a.position.x, a.position.z, 1);
  }

  /**
   * Drain the outboxes and send the clocked events.
   * @param {number} dt Real seconds.
   * @returns {void}
   */
  stream(dt) {
    const c = this.clocks;
    const live = this.hub.size > 0;
    if (this.outbox.log.length) { const entries = this.outbox.log.splice(0); if (live) this.hub.broadcast('log', { entries }); }
    if (this.outbox.edits.length) { const cells = this.outbox.edits.splice(0); if (live) this.hub.broadcast('edits', { cells }); }
    c.tick -= dt; c.vitals -= dt; c.state -= dt;
    if (c.tick <= 0) { c.tick = EVERY.tick; if (live) this.hub.broadcast('tick', this.tickView()); }
    if (c.vitals <= 0) { c.vitals = EVERY.vitals; if (live) this.hub.broadcast('vitals', vitalsView(this)); }
    if (c.state <= 0) { c.state = EVERY.state; if (live) this.hub.broadcast('state', this.stateView()); }
  }

  /** @returns {Object} The half-second row set. */
  tickView() { return tickView(this); }

  /** @returns {Object} The minute's full layer state. */
  stateView() { return stateView(this); }

  /** @returns {Object|null} The open sitting as plain data, members included by name. */
  sessionView() { return sessionView(this.council); }

  /** The council moved: tell every viewer at once. @returns {void} */
  sessionChanged() {
    this.hub.broadcast('council', { session: this.sessionView(), standing: this.council.standing });
  }

  /** @returns {Object} The `hello` payload for a new stream. */
  hello() { return hello(this); }

  /** @returns {Object} Public facts for `/api/world`. */
  info() { return info(this); }

  /**
   * The save payload as JSON text, rebuilt at most every few seconds.
   * @returns {string} JSON.
   */
  snapshotText() {
    const now = Date.now();
    if (now - this.snapshotCache.at > EVERY.snapshot * 1000) this.snapshotCache = { at: now, text: JSON.stringify(buildSave(this.state)) };
    return this.snapshotCache.text;
  }

  /** Write the world to disk. @returns {boolean} Whether it was written. */
  save() {
    try { return this.store.save(buildSave(this.state)); } catch { this.errors += 1; return false; }
  }
}
