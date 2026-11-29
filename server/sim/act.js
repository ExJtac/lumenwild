/**
 * @file What a person may do to the living world. Anyone watches; a member
 * talks to inhabitants and puts questions to the town hall; the owner — the
 * Leader — directs the council, decides the envelope, pardons, sets aims and
 * lays a hand on the ground. Rate limits keep the model bill flat.
 * @module server/sim/act
 */

import { talkTo } from '../../src/systems/talk.js';
import { MAT_COUNT, CHUNK_Y } from '../../src/core/constants.js';

/** Ceilings: per member per hour for talk and ask, for everyone per hour, and model calls per UTC day. @readonly */
export const LIMITS = Object.freeze({ talk: 20, ask: 3, talkAll: 120, askAll: 12, daily: 1500 });
/** Acts only the owner may perform. @type {ReadonlySet<string>} */
export const OWNER_ONLY = new Set(['summon', 'dismiss', 'vote', 'dissent', 'approve', 'decline', 'pardon', 'objective', 'edit', 'report', 'codes', 'ticker']);
/** Where a member finds a code. @type {string} */
export const MEMBERS_ONLY = 'Members only. Access codes come from Danks in the members lives and the Club Vatra community.';

const HOUR = 3600_000;

/**
 * A short, trimmed string field.
 * @param {*} v Untrusted value. @param {number} max Longest kept.
 * @returns {string} Clean text, possibly empty.
 */
const text = (v, max) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, max) : '');

export class Acts {
  /**
   * @param {import('./host.js').Host} host The world.
   */
  constructor(host, dailyCap = LIMITS.daily, deps = {}) {
    this.host = host;
    /** Sliding windows keyed by `${who}:${kind}`. @type {Map<string, number[]>} */
    this.windows = new Map();
    this.dailyCap = dailyCap;
    /** The audit log and the accounts, when the host has them. */
    this.audit = deps.audit || null;
    this.users = deps.users || null;
    /** Model calls spent in the current UTC day. */
    this.day = { key: 0, calls: 0 };
  }

  /**
   * Spend one model call from the day's budget, if any is left.
   * @param {number} [now] Epoch ms.
   * @returns {boolean} False once the day's ceiling is reached.
   */
  spend(now = Date.now()) {
    const key = Math.floor(now / HOUR / 24);
    if (key !== this.day.key) this.day = { key, calls: 0 };
    if (this.day.calls >= this.dailyCap) return false;
    this.day.calls += 1;
    return true;
  }

  /**
   * Record a hit and say whether it fits under the ceiling.
   * @param {string} key Window key. @param {number} max Hits per hour. @param {number} [now] Epoch ms.
   * @returns {boolean} Allowed.
   */
  allow(key, max, now = Date.now()) {
    const kept = (this.windows.get(key) || []).filter((t) => t > now - HOUR);
    if (kept.length >= max) { this.windows.set(key, kept); return false; }
    kept.push(now);
    this.windows.set(key, kept);
    return true;
  }

  /**
   * Perform one act for one user.
   * @param {{name: string, member: boolean, owner: boolean}|null} user Who, or null for a stranger.
   * @param {*} act Untrusted body `{ type, … }`.
   * @returns {Promise<Object>} `{ ok, status?, error?, … }`.
   */
  async apply(user, act) {
    const type = act && typeof act === 'object' ? text(act.type, 16) : '';
    const result = await this.perform(user, type, act || {});
    if (this.audit) this.audit.record('act', { type, user: user ? user.name : undefined, ok: Boolean(result.ok), status: result.status || 200, error: result.error });
    return result;
  }

  /**
   * The act itself, after the audit wrapper.
   * @param {Object|null} user Who. @param {string} type Act type. @param {Object} act Fields.
   * @returns {Promise<Object>} `{ ok, status?, error?, … }`.
   */
  async perform(user, type, act) {
    if (!user) return { ok: false, status: 401, error: 'Sign in first.' };
    if (!user.member) return { ok: false, status: 403, error: MEMBERS_ONLY };
    if (OWNER_ONLY.has(type) && !user.owner) return { ok: false, status: 403, error: 'Only the Leader can do that.' };
    const h = this.host;
    switch (type) {
      case 'report': return h.observatory ? { ok: true, ...(await h.observatory.daily.runNow()) } : { ok: false, status: 503, error: 'No observatory on this host.' };
      case 'codes': return this.users ? { ok: true, codes: this.users.mint(Math.max(1, Math.min(20, Number(act.count) || 5)), 1) } : { ok: false, status: 503, error: 'No accounts here.' };
      case 'talk': return this.talk(user, act);
      case 'ask': return this.ask(user, act);
      case 'summon': h.townhall.summon(); return { ok: true, active: h.townhall.active };
      case 'dismiss': h.townhall.dismiss(); return { ok: true, active: h.townhall.active };
      case 'vote': return { ok: Boolean(h.council.castLeaderVote(text(act.option, 40))) };
      case 'dissent': return { ok: Boolean(h.council.resolveDissent(text(act.action, 24))) };
      case 'approve': return { ok: Boolean(h.envelope.approve(text(act.id, 64))) };
      case 'decline': return { ok: Boolean(h.envelope.decline(text(act.id, 64))) };
      case 'pardon': { const id = text(act.id, 40); h.ledger.onPardon(id, 'leader'); return { ok: Boolean(h.town.pardon(id)) }; }
      case 'objective': return this.objective(act);
      case 'ticker': { const line = text(act.text, 240); this.host.ticker = line; return { ok: true, text: line }; }
      case 'edit': return this.edit(act);
      default: return { ok: false, status: 400, error: 'Unknown act.' };
    }
  }

  /**
   * Say something to one inhabitant, in the member's own name.
   * @param {Object} user The member. @param {Object} act `{ id, text }`.
   * @returns {Promise<Object>} `{ ok, reply, feeling, local }`.
   */
  async talk(user, act) {
    const agent = this.host.society.byId(text(act.id, 40));
    const line = text(act.text, 300);
    if (!agent || !line) return { ok: false, status: 400, error: 'Say something to someone.' };
    if (!user.owner && !this.allow(`${user.name}:talk`, LIMITS.talk)) return { ok: false, status: 429, error: 'You have talked a lot this hour. Let them work.' };
    if (!this.allow('all:talk', LIMITS.talkAll)) return { ok: false, status: 429, error: 'The valley is busy talking. Try again soon.' };
    if (!this.spend()) return { ok: false, status: 429, error: 'The valley has talked its fill for today. Tomorrow.' };
    // Memory is recalled around what was said, so the answer can reach back.
    const context = await this.host.mindContext(agent, line);
    const result = await talkTo(agent, line, this.host.society, { ...context, speaker: user.owner ? '' : user.name });
    if (!result) return { ok: false, status: 400, error: 'Nothing to say.' };
    this.host.feel(agent, result.reply, result.feeling, 0.3);
    return { ok: true, reply: result.reply, feeling: result.feeling, local: result.local };
  }

  /**
   * Put a question to the town hall.
   * @param {Object} user The member. @param {Object} act `{ text }`.
   * @returns {Promise<Object>} `{ ok, lines }`.
   */
  async ask(user, act) {
    const question = text(act.text, 220);
    if (!question) return { ok: false, status: 400, error: 'Ask something.' };
    if (!user.owner && !this.allow(`${user.name}:ask`, LIMITS.ask)) return { ok: false, status: 429, error: 'Three questions an hour for the hall. Talk to someone instead.' };
    if (!this.allow('all:ask', LIMITS.askAll)) return { ok: false, status: 429, error: 'The hall has heard enough this hour.' };
    if (!this.spend()) return { ok: false, status: 429, error: 'The hall is closed for today. Tomorrow.' };
    const hall = this.host.townhall;
    if (user.owner && !hall.active) hall.summon();
    const lines = await hall.ask(question, user.owner ? '' : user.name);
    return { ok: true, lines: lines || {} };
  }

  /**
   * The Leader posts a standing aim.
   * @param {Object} act `{ text }`.
   * @returns {Object} `{ ok }`.
   */
  objective(act) {
    const aim = text(act.text, 120);
    if (!aim) return { ok: false, status: 400, error: 'An aim needs words.' };
    const h = this.host;
    h.envelope.post({ id: `aim-${Date.now().toString(36)}`, title: aim, detail: '', from: 'leader' });
    h.ledger.onAim(aim);
    h.society.log.record('council', null, `The Leader sets an aim: ${aim}`, { phase: 'objective', speaker: 'leader' });
    return { ok: true };
  }

  /**
   * The Leader's hand on one cell.
   * @param {Object} act `{ x, y, z, id }`.
   * @returns {Object} `{ ok }`.
   */
  edit(act) {
    const n = (v) => (Number.isInteger(v) ? v : NaN);
    const x = n(act.x), y = n(act.y), z = n(act.z), id = n(act.id);
    if ([x, y, z, id].some(Number.isNaN) || y < 0 || y >= CHUNK_Y || id < 0 || id >= MAT_COUNT || Math.abs(x) > 4000 || Math.abs(z) > 4000) return { ok: false, status: 400, error: 'Bad cell.' };
    return { ok: this.host.world.setBlock(x, y, z, id) };
  }
}
