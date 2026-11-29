/**
 * @file Forwards the Leader-facing verbs to the host when the world lives
 * there. The panels keep calling the same methods on the same objects; in
 * remote mode those objects are mirrors, so their verbs become requests and
 * the answers come back down the stream. Anyone who is not a member gets a
 * line saying where the code comes from instead.
 * @module net/bind
 */

import { rememberTurn } from '../systems/talk.js';
import { MEMBERS_MESSAGE } from './session.js';

/** What a member who is not the Leader hears. @type {string} */
const LEADER_ONLY = 'Only the Leader can do that. Watch how it lands.';

/**
 * Bind the live objects to the wire.
 * @param {Object} deps Live objects.
 * @param {Object} deps.layer The society layer handle.
 * @param {import('./remote.js').Remote} deps.remote The wire.
 * @param {import('./session.js').Session} deps.session Who you are.
 * @param {Object} [deps.hud] The HUD, for status lines.
 * @returns {{send: Function, canEdit: Function, unbind: Function}} Handle.
 */
export function bindRemote({ layer, remote, session, hud }) {
  const say = (text) => { if (hud && hud.setStatus) hud.setStatus(text); };
  const { council, systems, town, society } = layer;
  const { envelope, townhall } = systems;
  const originals = new Map();
  const swap = (target, name, fn) => { originals.set(`${name}`, [target, name, target[name]]); target[name] = fn; };

  /** Whether this person may do this. @param {boolean} leader Owner-only. @returns {boolean} Allowed. */
  const gate = (leader) => {
    if (!session.member) { say(MEMBERS_MESSAGE); return false; }
    if (leader && !session.owner) { say(LEADER_ONLY); return false; }
    return true;
  };
  /** Send an owner act and report the outcome. @param {string} type Act. @param {Object} [fields] Fields. @returns {null} Nothing, the stream answers. */
  const lead = (type, fields) => {
    if (!gate(true)) return null;
    remote.act(type, fields).then((r) => { if (!r.ok) say(r.error || 'The valley did not take that.'); });
    return null;
  };
  /**
   * An envelope decision: settle the mirror at once so the row clears under
   * the click, then tell the host. The host's state event confirms or corrects.
   * @param {string} type `approve` or `decline`. @param {string} id Item id.
   * @returns {Object|null} The locally settled item, or null when refused.
   */
  const decide = (type, id) => {
    if (!gate(true)) return null;
    const local = originals.get(type)[2].call(envelope, id);
    remote.act(type, { id }).then((r) => { if (!r.ok) say(r.error || 'The valley did not take that.'); });
    return local;
  };

  swap(council, 'castLeaderVote', (option) => lead('vote', { option }));
  swap(council, 'resolveDissent', (action) => lead('dissent', { action }));
  swap(envelope, 'approve', (id) => decide('approve', id));
  swap(envelope, 'decline', (id) => decide('decline', id));
  swap(townhall, 'summon', () => { if (session.owner) lead('summon'); return society.summons; });
  swap(townhall, 'dismiss', () => { if (session.owner) lead('dismiss'); });
  swap(townhall, 'ask', async (text) => {
    if (!gate(false)) return null;
    const r = await remote.act('ask', { text });
    if (!r.ok) { say(r.error || 'The hall did not answer.'); return null; }
    townhall.lastQuestion = text;
    townhall.lastLines = r.lines || {};
    return townhall.lastLines;
  });
  swap(town, 'pardon', (id) => lead('pardon', { id }));

  return {
    /**
     * Say something to one inhabitant through the host.
     * @param {Object} agent The inhabitant. @param {string} text The words.
     * @returns {Promise<Object|null>} Talk result, or null when refused.
     */
    async send(agent, text) {
      if (!gate(false)) return null;
      const r = await remote.act('talk', { id: agent.id, text });
      if (!r.ok) { say(r.error || 'No answer came back.'); return null; }
      rememberTurn(agent, 'leader', text);
      rememberTurn(agent, 'them', r.reply);
      return { reply: r.reply, feeling: r.feeling || agent.feeling, regard: 0, local: Boolean(r.local) };
    },
    /** @returns {boolean} Whether this person may shape the ground. */
    canEdit: () => session.owner,
    /** Put the verbs back. @returns {void} */
    unbind() {
      for (const [target, name, fn] of originals.values()) target[name] = fn;
      originals.clear();
    },
  };
}
