/**
 * @file The envelope: the Leader's inbox of proposals, and the chief of staff.
 *
 * Inhabitants' minds put proposals here. Routine ones the chief of staff
 * clears on their own and they become objectives — ideas the scorer leans
 * toward, not orders. Major ones wait for the Leader; if a whole day passes
 * unanswered the chief decides in the Leader's absence, in character. Every
 * approval warms the proposer, every decline sours them, and how often the
 * Leader has answered someone is most of what their morale is made of.
 *
 * Nothing here blocks on the Leader and nothing here touches the network.
 *
 * @module council/envelope
 */

import { spark, grudge } from '../agents/affect.js';
import { DAY, inferAction, sameTitle, makeObjective } from './objectives.js';

export { DAY, inferAction };

/** Routine items are cleared by the chief after this many in-game seconds. @type {number} */
const ROUTINE_HOLD = 40;
/** Major items are decided by the chief after this many in-game seconds unanswered. @type {number} */
const MAJOR_HOLD = DAY;
/** Settled items kept in memory. @type {number} */
const SETTLED_KEPT = 40;
/** Live objectives kept at once. @type {number} */
const OBJECTIVE_CAP = 8;
/** Spark and grudge sizes for a chief's decision, the Leader's being absent. @type {number} */
const CHIEF_WEIGHT = 0.5;

/** Item statuses. @readonly @enum {string} */
export const STATUS = Object.freeze({ OPEN: 'open', APPROVED: 'approved', DECLINED: 'declined', CLEARED: 'cleared', EXPIRED: 'expired' });

const clamp = (n) => Math.max(0, Math.min(1, n));

export class Envelope {
  /**
   * @param {import('../agents/society.js').Society} society The population.
   * @param {Object} [hooks] Callbacks: { onItem(item), onSettled(item), onObjective(objective) }.
   */
  constructor(society, hooks = {}) {
    this.society = society;
    this.hooks = hooks;
    /** Every item, oldest first. @type {Array<Object>} */
    this.items = [];
    /** Every objective posted, oldest first; see {@link Envelope#objectives} for the live ones. @type {Array<Object>} */
    this.posted = [];
    this.seq = 0;
    this.chief = null;
    this.chiefAt = -Infinity;
  }

  /** @returns {number} Current in-game seconds. */
  get now() { return this.society.elapsed; }

  /** @returns {Array<Object>} Open items, newest first. */
  get open() {
    const out = [];
    for (let i = this.items.length - 1; i >= 0; i -= 1) if (this.items[i].status === STATUS.OPEN) out.push(this.items[i]);
    return out;
  }

  /** @returns {Array<Object>} The last twelve settled items, newest first. */
  get settled() {
    const out = [];
    for (let i = this.items.length - 1; i >= 0 && out.length < 12; i -= 1) if (this.items[i].status !== STATUS.OPEN) out.push(this.items[i]);
    return out;
  }

  /**
   * The council member best suited to hold the seat: deferential enough to act
   * for the Leader, diligent enough to do it, and regarded well enough to be
   * obeyed. Recomputed at most once per in-game day.
   * @returns {import('../agents/agent.js').Agent|null} The chief of staff.
   */
  get chiefOfStaff() {
    if (this.chief && this.now - this.chiefAt < DAY && this.society.byId(this.chief.id)) return this.chief;
    const agents = this.society.agents;
    let best = null;
    let bestScore = -Infinity;
    for (const member of this.society.council) {
      let regard = 0;
      let n = 0;
      for (const other of agents) { if (other === member) continue; regard += other.opinions[member.id] || 0; n += 1; }
      const score = member.traits.deference * 0.4 + member.traits.diligence * 0.4 + (n ? regard / n : 0) * 0.2;
      if (score > bestScore) { bestScore = score; best = member; }
    }
    if (best && best !== this.chief) this.society.log.record('council', best.id, `${best.name} holds the chief-of-staff seat.`, { phase: 'envelope', event: 'chief', chief: best.id });
    this.chief = best;
    this.chiefAt = this.now;
    return best;
  }

  /**
   * Put a proposal in the envelope.
   * @param {import('../agents/agent.js').Agent} agent The proposer.
   * @param {{title:string, detail?:string, major?:boolean}} proposal What they propose.
   * @returns {Object|null} The item, or null when it duplicates a recent one.
   */
  propose(agent, proposal) {
    if (!agent || !proposal || typeof proposal.title !== 'string' || !proposal.title.trim()) return null;
    const since = this.now - DAY;
    for (const item of this.items) if (item.from === agent.id && item.at >= since && sameTitle(item.title, proposal.title)) return null;
    const item = {
      id: `e${this.seq += 1}`, from: agent.id, title: proposal.title.trim().slice(0, 120),
      detail: String(proposal.detail || '').trim().slice(0, 400), major: Boolean(proposal.major),
      at: this.now, status: STATUS.OPEN, by: null, decidedAt: null,
    };
    this.items.push(item);
    this.trim();
    this.society.log.record('council', agent.id, `${agent.name} proposes: ${item.title}${item.major ? ' (major)' : ''}`, { phase: 'envelope', event: 'propose', item: item.id, major: item.major });
    if (this.hooks.onItem) this.hooks.onItem(item);
    return item;
  }

  /**
   * Age open items: the chief clears routine ones and, after a day, decides
   * major ones in the Leader's absence. Dead objectives fall away.
   * @param {number} dt Elapsed in-game seconds.
   * @returns {void}
   */
  update(dt) {
    if (!(dt > 0)) return;
    const now = this.now;
    for (const item of this.items) {
      if (item.status !== STATUS.OPEN) continue;
      const age = now - item.at;
      if (!item.major && age > ROUTINE_HOLD) this.chiefClears(item);
      else if (item.major && age > MAJOR_HOLD) this.chiefDecides(item);
    }
    if (this.posted.length && this.posted[0].until <= now) this.posted = this.posted.filter((o) => o.until > now);
  }

  /**
   * The Leader approves an open item.
   * @param {string} id Item id.
   * @returns {Object|null} The item, or null when it was not open.
   */
  approve(id) { return this.leaderDecides(id, STATUS.APPROVED); }

  /**
   * The Leader declines an open item.
   * @param {string} id Item id.
   * @returns {Object|null} The item, or null when it was not open.
   */
  decline(id) { return this.leaderDecides(id, STATUS.DECLINED); }

  /**
   * @param {string} id Item id.
   * @param {string} status APPROVED or DECLINED.
   * @returns {Object|null} The item.
   */
  leaderDecides(id, status) {
    const item = this.items.find((i) => i.id === id && i.status === STATUS.OPEN);
    if (!item) return null;
    const proposer = this.society.byId(item.from);
    if (proposer) {
      proposer.lastLeaderContact = this.now;
      if (status === STATUS.APPROVED) { spark(proposer, 0.3); proposer.regardLeader(0.06); proposer.remember(`The Leader approved my proposal: ${item.title}.`); }
      else { grudge(proposer, 0.25); proposer.regardLeader(-0.04); proposer.remember(`The Leader declined my proposal: ${item.title}.`); }
    }
    const verb = status === STATUS.APPROVED ? 'approved' : 'declined';
    this.settle(item, status, 'leader', `The Leader ${verb} ${proposer ? `${proposer.name}'s` : 'a'} proposal: ${item.title}.`);
    return item;
  }

  /**
   * A routine item is cleared by the chief and becomes an objective.
   * @param {Object} item The item.
   * @returns {void}
   */
  chiefClears(item) {
    const chief = this.chiefOfStaff;
    if (!chief) { this.settle(item, STATUS.EXPIRED, null, `Nobody held the seat; "${item.title}" lapsed.`); return; }
    const proposer = this.society.byId(item.from);
    this.settle(item, STATUS.CLEARED, 'chief', `${chief.name} cleared ${proposer ? `${proposer.name}'s` : 'a'} routine proposal: ${item.title}.`);
  }

  /**
   * A major item the Leader never answered is decided by the chief.
   * @param {Object} item The item.
   * @returns {void}
   */
  chiefDecides(item) {
    const chief = this.chiefOfStaff;
    if (!chief) { this.settle(item, STATUS.EXPIRED, null, `Nobody held the seat; "${item.title}" lapsed.`); return; }
    const approved = chief.traits.deference > 0.5;
    const proposer = this.society.byId(item.from);
    if (proposer && proposer !== chief) {
      if (approved) spark(proposer, 0.3 * CHIEF_WEIGHT); else grudge(proposer, 0.25 * CHIEF_WEIGHT);
    }
    const text = `In the Leader's absence, ${chief.name} ${approved ? 'approved' : 'declined'} ${proposer ? `${proposer.name}'s` : 'a'} major proposal: ${item.title}.`;
    this.settle(item, approved ? STATUS.APPROVED : STATUS.DECLINED, 'chief', text);
  }

  /**
   * Close an item, log it, and post an objective when it carried.
   * @param {Object} item The item.
   * @param {string} status Final status.
   * @param {'leader'|'chief'|null} by Who decided.
   * @param {string} text The chronicle line.
   * @returns {void}
   */
  settle(item, status, by, text) {
    item.status = status;
    item.by = by;
    item.decidedAt = this.now;
    this.society.log.record('council', item.from, text, { phase: 'envelope', event: status, item: item.id, by, major: item.major });
    if (status === STATUS.APPROVED || status === STATUS.CLEARED) this.post(item);
    if (this.hooks.onSettled) this.hooks.onSettled(item);
  }

  /**
   * Turn a carried item into a live objective.
   * @param {Object} item The item.
   * @returns {Object} The objective.
   */
  post(item) {
    const objective = makeObjective(item, this.now);
    this.posted.push(objective);
    while (this.posted.length > OBJECTIVE_CAP) this.posted.shift();
    if (this.hooks.onObjective) this.hooks.onObjective(objective);
    return objective;
  }

  /** @returns {Array<Object>} Objectives still in force, newest first. */
  objectives() {
    const now = this.now;
    return this.posted.filter((o) => o.until > now).reverse();
  }

  /**
   * How much a live objective leans the action scorer toward an action.
   * @param {string} actionId Action id.
   * @returns {number} 0.5 when an objective names it, else 0.
   */
  objectiveBias(actionId) {
    const now = this.now;
    for (const o of this.posted) if (o.action === actionId && o.until > now) return 0.5;
    return 0;
  }

  /**
   * Items of one status from one proposer.
   * @param {import('../agents/agent.js').Agent} agent The proposer.
   * @param {string} status Status to count.
   * @returns {number} Count.
   */
  countFor(agent, status) {
    let n = 0;
    for (const item of this.items) if (item.from === agent.id && item.status === status) n += 1;
    return n;
  }

  /**
   * Morale, 0..1: approved work lifts it, declined work and silence from the
   * Leader wear it down, belonging steadies it.
   * @param {import('../agents/agent.js').Agent} agent The inhabitant.
   * @returns {number} Morale.
   */
  morale(agent) {
    // Mostly their own life — company, rest, contentment, the settlement's
    // mood — with the envelope's verdicts on top. A silent Leader costs a
    // little over three days, never the bottom of the scale: the Leader watches.
    const days = Math.min(3, Math.max(0, (this.now - (agent.lastLeaderContact || 0)) / DAY));
    const affect = agent.affect || {};
    const town = this.society.settlement ? this.society.settlement.morale : 0.5;
    return clamp(0.5 + 0.1 * this.countFor(agent, STATUS.APPROVED) - 0.12 * this.countFor(agent, STATUS.DECLINED) - 0.05 * days
      + 0.25 * ((agent.needs.belonging || 0) - 0.5) + 0.2 * ((agent.needs.energy || 0) - 0.5) + 0.15 * ((affect.contentment || 0.5) - 0.5) + 0.1 * (town - 0.5));
  }

  /** Drop the oldest settled items past the cap. @returns {void} */
  trim() {
    let settled = 0;
    for (const item of this.items) if (item.status !== STATUS.OPEN) settled += 1;
    if (settled <= SETTLED_KEPT) return;
    const drop = settled - SETTLED_KEPT;
    let dropped = 0;
    this.items = this.items.filter((item) => { if (dropped < drop && item.status !== STATUS.OPEN) { dropped += 1; return false; } return true; });
  }

  /** @returns {Object} Serialisable state. */
  serialize() {
    return { seq: this.seq, items: this.items.slice(-60), objectives: this.objectives(), chief: this.chief ? this.chief.id : null, chiefAt: this.chiefAt };
  }

  /**
   * Restore saved state.
   * @param {Object} raw Previously serialised state.
   * @returns {void}
   */
  restore(raw) {
    if (!raw || typeof raw !== 'object') return;
    if (typeof raw.seq === 'number') this.seq = raw.seq;
    if (Array.isArray(raw.items)) this.items = raw.items.filter((i) => i && typeof i.id === 'string' && typeof i.title === 'string');
    if (Array.isArray(raw.objectives)) this.posted = raw.objectives.filter((o) => o && typeof o.text === 'string').reverse();
    const chief = raw.chief ? this.society.byId(raw.chief) : null;
    this.chief = chief || null;
    this.chiefAt = chief && typeof raw.chiefAt === 'number' ? raw.chiefAt : -Infinity;
  }
}
