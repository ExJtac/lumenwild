/**
 * @file The director's chair: which shot comes next.
 *
 * Two beats, always alternating. A *person* beat: fly in on someone and
 * stay with them twenty to thirty seconds, over the shoulder or circling,
 * sometimes ending through their eyes. A *valley* beat: pull out and turn a
 * slow 360 for twenty to thirty seconds — over the hearth, over the spot the
 * person was at, or a dolly out to a named place. Breaking moments cut in
 * as a person beat; the council's sitting is the valley beat. The person is
 * whoever the narrator is talking about, else whoever has earned the lens
 * least recently. Pure decisions over `interest.js`; nothing here touches a
 * camera.
 *
 * @module broadcast/planner
 */

import { SHOT, WIDE, makeShot } from './shots.js';
import { BREAKING, asleep } from './interest.js';
import { raveLive, STAGES, spotAt } from '../agents/rave.js';
import { isSolid, SEA_LEVEL } from '../core/constants.js';
import { solidTop } from '../world/places.js';

/** Real seconds between visits to a sitting council. @type {number} */
const COUNCIL_EVERY = 60;
/** Least real seconds a shot holds before a breaking moment may cut it. @type {number} */
export const MIN_HOLD = 3;
/** Share of the population asleep past which the valley is treated as night. @type {number} */
const NIGHT_SHARE = 0.6;
/** Chance a person beat ends through their eyes. @type {number} */
const POV_CHANCE = 0.35;
/** Beats a person stays off screen after being shown. @type {number} */
export const REST_BEATS = 3;

/**
 * Whether someone stands under a roof: a solid cell within a few above
 * their head. The world may be missing (a suite's stub), which reads as open sky.
 * @param {Object|null} world The world.
 * @param {Object} agent An inhabitant.
 * @returns {boolean} True indoors.
 */
export function roofed(world, agent) {
  if (!world || typeof world.getBlock !== 'function' || !agent || !agent.position) return false;
  const x = Math.floor(agent.position.x), z = Math.floor(agent.position.z), y = Math.floor(agent.position.y);
  for (let dy = 2; dy <= 6; dy += 1) if (isSolid(world.getBlock(x, y + dy, z))) return true;
  return false;
}

/**
 * Whether there is anything to see if the lens goes to this person: they
 * must be above the sea, not sunk under the ground, not sealed inside a
 * cell, and not under a roof. Somebody the sim has glitched under the map
 * is simply not shown, so the stream never stares into the dark.
 * @param {Object|null} world The world.
 * @param {Object} agent An inhabitant.
 * @param {boolean} [allowRoof] Let a roof pass: a bedside shot goes inside.
 * @returns {boolean} True when they can be filmed.
 */
export function viewable(world, agent, allowRoof = false) {
  if (!agent || !agent.position) return false;
  if (agent.position.y < SEA_LEVEL) return false;
  if (!world || typeof world.getBlock !== 'function') return true;
  const x = Math.floor(agent.position.x), z = Math.floor(agent.position.z), y = Math.floor(agent.position.y);
  if (isSolid(world.getBlock(x, y, z)) && isSolid(world.getBlock(x, y + 1, z))) return false;
  // Scan from their own feet, not from the sky: a roof overhead is the first
  // solid thing above an indoor sleeper and would read as the ground they
  // are buried under.
  const ground = solidTop(world, x, z, y, SEA_LEVEL);
  if (agent.position.y < ground - 1.5) return false;
  return allowRoof || !roofed(world, agent);
}

/**
 * A small deterministic generator so a suite can replay a plan.
 * @param {number} seed Any integer.
 * @returns {() => number} Uniform 0..1.
 */
export function makeRandom(seed) {
  let s = (seed >>> 0) || 1;
  return () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s / 4294967296; };
}

export class Planner {
  /**
   * @param {Object} deps Live objects.
   * @param {import('./interest.js').Interest} deps.interest The rankings.
   * @param {import('../agents/society.js').Society} deps.society The people.
   * @param {Object} [deps.council] The council, for `session`.
   * @param {() => Array<Object>} deps.places Named places with `id, name, kind, x, z, y`.
   * @param {() => (Object|null)} [deps.story] The narrator's latest update `{ who, text }`, or null.
   * @param {() => (Object|null)} [deps.guests] The guest crowd (`groups()`, `persona(i)`), or null.
   * @param {() => number} [deps.random] Uniform generator.
   */
  constructor({ interest, society, council = null, places, story = () => null, guests = () => null, random = makeRandom(Date.now()) }) {
    this.interest = interest;
    this.society = society;
    this.council = council;
    this.places = places;
    this.story = story;
    this.guests = guests;
    this.random = random;
    this.personBeats = 0;
    this.lastCouncil = -Infinity;
    this.wideTurn = 0;
    this.beat = 0;
    /** Beat number each person was last shown. @type {Map<string, number>} */
    this.shownAt = new Map();
    /** @type {Object|null} */
    this.prev = null;
    /** The eyes shot queued to end a person beat, if any. @type {Object|null} */
    this.pending = null;
  }

  /** @returns {boolean} Whether most of the valley is asleep. */
  get night() { return this.interest.sleepingShare() > NIGHT_SHARE; }

  /**
   * A place by id, or the hearth.
   * @param {string} id Place id.
   * @returns {Object} The place.
   */
  place(id) {
    const all = this.places();
    return all.find((p) => p.id === id) || all[0] || { id: 'hearth', name: 'the hearth', x: 0, y: 0, z: 0 };
  }

  /** Vary a duration a little either way. @param {number} d Seconds. @returns {number} Seconds. */
  vary(d) { return Math.round(d * (0.85 + this.random() * 0.3)); }

  /** Where the sky-facing focus of a place sits. @param {Object} p Place. @returns {{x:number,y:number,z:number}} Focus. */
  above(p) { return { x: p.x, y: (p.y ?? this.society.settlement.hearth.y) + 3, z: p.z }; }

  /**
   * Whether a fresh moment should cut the current shot short.
   * @param {Object} moment A moment from the interest tracker.
   * @param {Object|null} current The shot playing.
   * @param {number} held Real seconds the current shot has run.
   * @returns {boolean} True to cut now.
   */
  shouldCut(moment, current, held) {
    if (!moment || moment.weight < BREAKING || held < MIN_HOLD) return false;
    if (current && moment.who.some((id) => current.ids.includes(id))) return false;
    return true;
  }

  /**
   * Choose the next shot.
   * @param {number} now Real seconds.
   * @returns {Object} A shot record.
   */
  next(now) {
    const shot = this.pick(now);
    if (shot.kind !== SHOT.POV) shot.duration = this.vary(shot.duration);
    for (const id of shot.ids) this.shownAt.set(id, this.beat);
    if (shot.kind !== SHOT.POV) this.beat += 1;
    this.prev = shot;
    return shot;
  }

  /**
   * The decision itself.
   * @param {number} now Real seconds.
   * @returns {Object} A shot record.
   */
  pick(now) {
    const prev = this.prev;
    const personLast = prev && !WIDE.includes(prev.kind);
    const moment = this.interest.topMoment(now);
    // A moment is a person beat: it may only follow a valley beat, unless it
    // is breaking. Otherwise a busy night (fifty guests, a rave) would be
    // one close shot after another and the valley would never come back.
    if (moment && (!personLast || moment.weight >= BREAKING) && !(prev && moment.who.some((id) => prev.ids.includes(id)))) {
      // Something happened: the eyes queued for this beat are dropped for it.
      this.pending = null;
      moment.covered = true;
      const [a, b] = moment.who.map((id) => this.society.byId(id)).filter((p) => p && viewable(this.society.world, p));
      if (a && b && a.position.distanceTo(b.position) < 16) {
        return makeShot(SHOT.TWO, { subject: a.id, other: b.id, ids: [a.id, b.id], why: moment.text, label: `${a.name} and ${b.name}` });
      }
      if (a) return makeShot(SHOT.CIRCLE, { subject: a.id, ids: [a.id], why: moment.text, label: a.name });
    }

    // A person beat may end through their eyes; that is still the same beat.
    if (this.pending) { const eyes = this.pending; this.pending = null; return eyes; }

    if (personLast || !prev) return this.valley(now, prev);
    return this.person(now);
  }

  /**
   * The valley beat: the council if it sits, else a slow 360 or a dolly.
   * @param {number} now Real seconds.
   * @param {Object|null} prev The person beat just ended.
   * @returns {Object} A shot record.
   */
  valley(now, prev) {
    const sitting = this.council && this.council.session && this.council.session.phase !== 'resolved';
    if ((sitting || this.society.summons) && now - this.lastCouncil > COUNCIL_EVERY) {
      this.lastCouncil = now;
      const title = sitting && this.council.session.proposal ? this.council.session.proposal.title : 'The valley is summoned';
      return makeShot(SHOT.CROWD, { focus: this.above(this.place('hall')), why: sitting ? `The council sits: ${title}` : title, label: 'At the council hall' });
    }
    this.wideTurn += 1;
    const hearth = this.place('hearth');
    // The rave: three valley beats in four stay on the party — over the
    // floor, then low through the crowd — and the fourth is the 360.
    if (raveLive(this.society, this.society.phase) && this.wideTurn % 4 !== 0) {
      const stage = this.liveStage();
      const floor = spotAt(this.society.settlement.hearth, stage.floor);
      const low = this.wideTurn % 2 === 0;
      return makeShot(SHOT.CROWD, { focus: { x: floor.x, y: floor.y + (low ? 1.2 : 2), z: floor.z }, dist: low ? 7 : 12 + stage.floor.radius * 2, pitch: low ? -0.12 : -0.42, yawRate: Math.PI * 2 / (low ? 60 : 80), why: low ? `Through the crowd at the ${stage.label}` : `The rave is on at the ${stage.label}`, label: stage.label });
    }
    const turn = this.wideTurn % 3;
    const subject = prev && prev.subject ? this.society.byId(prev.subject) : null;
    if (turn === 1 && subject) {
      // Pull straight up and out from where they are: one continuous move.
      return makeShot(SHOT.ORBIT, { focus: { x: subject.position.x, y: subject.position.y + 3, z: subject.position.z }, dist: 34, pitch: -0.56, why: `Over ${subject.name.split(' ')[0]}'s corner of the valley`, label: 'Over the valley' });
    }
    if (turn === 2) {
      // Never out over the water, and at night only to somewhere built.
      const night = raveLive(this.society, this.society.phase);
      const all = this.places().filter((p) => p.id !== 'hearth' && p.kind !== 'shore' && (!night || (p.kind !== 'grove' && p.kind !== 'cairn' && p.kind !== 'clearing')));
      const far = all.length ? all[Math.floor(this.random() * all.length)] : hearth;
      return makeShot(SHOT.DOLLY, { focus: this.above(hearth), to: this.above(far), why: `Out to ${far.name}`, label: far.name });
    }
    return makeShot(SHOT.ESTABLISH, { focus: this.above(hearth), why: this.night ? 'Night over the valley' : 'The valley, turning', label: 'Over the valley' });
  }

  /**
   * The person beat: the narrator's subject if fresh, else the best-ranked
   * awake person who has rested off screen.
   * @param {number} now Real seconds.
   * @returns {Object} A shot record.
   */
  person(now) {
    const rested = (id) => this.beat - (this.shownAt.get(id) ?? -Infinity) > REST_BEATS;
    this.personBeats += 1;
    if (raveLive(this.society, this.society.phase) && this.personBeats % 3 === 0) {
      const group = this.guestGroup();
      if (group) return group;
    }
    // A sleeping valley is worth watching too: go to a bedside, inside the room.
    if (this.night && this.personBeats % 2 === 0) {
      const bed = this.bedside(now);
      if (bed) return bed;
    }
    const tale = this.story();
    let agent = tale && tale.who && rested(tale.who) ? this.society.byId(tale.who) : null;
    let why = agent ? tale.text : '';
    if (agent && !viewable(this.society.world, agent)) agent = null;
    if (!agent) {
      // Only people the lens can actually see: not indoors, not buried, not at sea.
      const ranked = this.interest.rank(now).filter((c) => viewable(this.society.world, c.agent));
      const awake = ranked.filter((c) => !(c.agent.plan && c.agent.plan.sleep));
      const best = awake.find((c) => rested(c.id)) || awake[0] || ranked.find((c) => rested(c.id)) || ranked[0];
      if (!best) return this.valley(now, null);
      agent = best.agent; why = best.why;
    }
    const kind = this.random() < 0.5 ? SHOT.FOLLOW : SHOT.CIRCLE;
    const asleep = Boolean(agent.plan && agent.plan.sleep);
    if (!asleep && !this.night && this.random() < POV_CHANCE) {
      this.pending = makeShot(SHOT.POV, { subject: agent.id, ids: [agent.id], why: `Through ${agent.name.split(' ')[0]}'s eyes`, label: agent.name });
    }
    return makeShot(kind, { subject: agent.id, ids: [agent.id], why, label: agent.name });
  }

  /**
   * Somebody asleep, filmed from beside their bed rather than from above
   * the roof. Sleepers are passed over by the ranking on purpose, so this
   * is the one path that reaches them.
   * @param {number} now Real seconds.
   * @returns {Object|null} A shot, or null when nobody is asleep in reach.
   */
  bedside(now) {
    const world = this.society.world;
    const rested = (id) => this.beat - (this.shownAt.get(id) ?? -Infinity) > REST_BEATS;
    const beds = this.society.agents.filter((a) => asleep(a) && viewable(world, a, true));
    if (!beds.length) return null;
    const pick = beds.find((a) => rested(a.id)) || beds[Math.floor(this.random() * beds.length)];
    if (!pick) return null;
    return makeShot(SHOT.BEDSIDE, { subject: pick.id, ids: [pick.id], why: `${pick.name} is asleep`, label: pick.name });
  }

  /**
   * Which stage to shoot: the one with people on its floor, else the main.
   * @returns {Object} A stage from {@link STAGES}.
   */
  liveStage() {
    const hearth = this.society.settlement.hearth;
    const crowd = this.guests();
    const count = (stage) => {
      const f = spotAt(hearth, stage.floor);
      let n = 0;
      for (const a of this.society.agents) if (Math.hypot(a.position.x - f.x, a.position.z - f.z) < stage.floor.radius + 3) n += 1;
      if (crowd && crowd.x && crowd.state) for (let i = 0; i < (crowd.present || 0); i += 1) if (crowd.state[i] !== 5 && Math.hypot(crowd.x[i] - f.x, crowd.z[i] - f.z) < stage.floor.radius + 3) n += 1;
      return n;
    };
    let best = STAGES[0], bestN = -1;
    for (const stage of STAGES) { const n = count(stage) + (stage === STAGES[0] ? 2 : 0); if (n > bestN) { bestN = n; best = stage; } }
    return best;
  }

  /**
   * A beat on a group of guests: a slow circle of where they stand, with
   * their names and where they came in from for the card.
   * @returns {Object|null} A shot, or null when there are no groups.
   */
  guestGroup() {
    const crowd = this.guests();
    if (!crowd || typeof crowd.groups !== 'function' || typeof crowd.persona !== 'function') return null;
    const groups = crowd.groups().filter((g) => g.members && g.members.length);
    if (!groups.length) return null;
    const g = groups[Math.floor(this.random() * groups.length)];
    const personas = g.members.slice(0, 2).map((id) => crowd.persona(typeof id === 'number' ? id : Number(String(id).replace(/\D/g, '')))).filter(Boolean);
    if (!personas.length) return null;
    const ground = this.society.settlement.hearth.y;
    const lead = personas[0];
    // A circle, so it counts as a person beat and the valley follows it.
    return makeShot(SHOT.CIRCLE, { focus: { x: g.x, y: (g.y ?? ground) + 1.2, z: g.z }, dist: 8.5, pitch: -0.24, yawRate: Math.PI * 2 / 45, why: `${lead.name} and ${Math.max(0, g.members.length - 1)} friends in from ${lead.from}, at ${g.spot || 'the party'}`, label: g.spot || 'guests', guests: personas, spot: g.spot || '' });
  }
}
