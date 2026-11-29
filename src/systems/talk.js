/**
 * @file The Leader speaks to one inhabitant, and they answer as themselves.
 *
 * A talk turn reuses the mind payload — who they are, how they are, what has
 * been happening — adds the Leader's words and the last few turns between them,
 * and posts it to `/api/talk`. The reply lands in the chronicle, in their
 * memory, in how they regard the Leader, and resets the clock on "since the
 * Leader last spoke to me". With the server off, a line from their own quips
 * answers instead, so the conversation never dead-ends and nothing here throws.
 *
 * @module systems/talk
 */

import { buildMindPayload, post } from './mind.js';
import { spark } from '../agents/affect.js';
import { applyFeeling } from '../agents/feelings.js';

/** Turns of conversation kept per inhabitant. @type {number} */
export const HISTORY_LIMIT = 6;
/** How much of a named feeling's nudge a spoken reply carries, against a full mind turn. @type {number} */
const TALK_FEELING = 0.6;
/** Characters of the Leader's message sent to the server. @type {number} */
const MESSAGE_LIMIT = 300;
/** How far one talk turn moves their regard for the Leader, per unit of regard. @type {number} */
const REGARD_STEP = 0.05;
/** How much being spoken to lifts them. @type {number} */
const TALK_SPARK = 0.12;

/**
 * A stable hash of a string, for deterministic picks.
 * @param {string} salt Any text.
 * @returns {number} Non-negative integer.
 */
function hashOf(salt) {
  let h = 2166136261;
  for (let i = 0; i < salt.length; i += 1) {
    h ^= salt.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return Math.abs(h);
}

/**
 * One of their own fallback lines, chosen deterministically from the salt so
 * the same question gets the same answer and a different one gets another.
 * @param {import('../agents/agent.js').Agent} agent The speaker.
 * @param {string} salt Stable key, usually the message.
 * @returns {string} A line in their voice.
 */
export function pickQuip(agent, salt) {
  const quips = agent.persona && Array.isArray(agent.persona.quips) && agent.persona.quips.length
    ? agent.persona.quips
    : ['…'];
  return quips[hashOf(`${agent.id}:${salt}`) % quips.length];
}

/**
 * Their conversation so far with the Leader, creating the list on first use.
 * @param {import('../agents/agent.js').Agent} agent The inhabitant.
 * @returns {Array<{who: 'leader'|'them', text: string}>} Turns, oldest first.
 */
export function historyOf(agent) {
  if (!Array.isArray(agent.talkHistory)) agent.talkHistory = [];
  return agent.talkHistory;
}

/**
 * Append one turn and keep only the last {@link HISTORY_LIMIT}.
 * @param {import('../agents/agent.js').Agent} agent The inhabitant.
 * @param {'leader'|'them'} who Who spoke.
 * @param {string} text What was said.
 * @returns {void}
 */
export function rememberTurn(agent, who, text) {
  const history = historyOf(agent);
  history.push({ who: who === 'leader' ? 'leader' : 'them', text });
  while (history.length > HISTORY_LIMIT) history.shift();
}

/**
 * The `/api/talk` body: the mind payload plus the message and recent turns.
 * @param {import('../agents/agent.js').Agent} agent The inhabitant.
 * @param {string} message The Leader's words.
 * @param {import('../agents/society.js').Society} society The population.
 * @param {Object} [extra] { matter?: string, objectives?: string[] }.
 * @returns {Object} { agent, world, message, history }.
 */
export function buildTalkPayload(agent, message, society, extra = {}) {
  const base = buildMindPayload(agent, society, extra);
  return {
    agent: base.agent,
    world: base.world,
    message: String(message).slice(0, MESSAGE_LIMIT),
    history: historyOf(agent).slice(-HISTORY_LIMIT).map((h) => ({ who: h.who, text: h.text })),
  };
}

/**
 * Whether a server reply is usable.
 * @param {*} reply Parsed `/api/talk` result.
 * @returns {boolean} True when it carries a non-empty reply string.
 */
const usable = (reply) => Boolean(reply && typeof reply.reply === 'string' && reply.reply.trim().length > 0);

/**
 * Say something to an inhabitant and get their answer.
 *
 * The Leader's line is logged at once so the transcript shows it while the
 * reply is in flight. Never throws and never returns null for a real message:
 * with the server unavailable a deterministic quip answers instead.
 *
 * @param {import('../agents/agent.js').Agent} agent The inhabitant.
 * @param {string} message The Leader's words.
 * @param {import('../agents/society.js').Society} society The population.
 * @param {Object} [extra] { matter?: string, objectives?: string[] } for the mind payload.
 * @returns {Promise<{reply: string, feeling: string, regard: number, local: boolean}|null>}
 *   The answer, or null for an empty message.
 */
export async function talkTo(agent, message, society, extra = {}) {
  const text = typeof message === 'string' ? message.trim().slice(0, MESSAGE_LIMIT) : '';
  if (!agent || !society || !text) return null;
  const log = society.log;

  // A member of the Leader's circle speaks in their own name; the Leader as the Leader.
  const visitor = typeof extra.speaker === 'string' && extra.speaker.trim() ? extra.speaker.trim().slice(0, 24) : '';
  const who = visitor || 'The Leader';
  let payload = null;
  try { payload = buildTalkPayload(agent, text, society, extra); if (visitor) payload.speaker = visitor; } catch { payload = null; }

  log.record('social', agent.id, `${who}, to ${agent.name}: ${text}`, { phase: 'talk', speaker: visitor ? 'visitor' : 'leader', name: visitor || undefined });
  rememberTurn(agent, 'leader', visitor ? `${visitor}: ${text}` : text);
  if (!visitor) { agent.leaderSaid = text; agent.lastLeaderContact = society.elapsed; }

  let reply = null;
  try { reply = payload ? await post('/api/talk', payload) : null; } catch { reply = null; }

  const local = !usable(reply);
  const result = local
    ? { reply: pickQuip(agent, text), feeling: agent.feeling, regard: 0, local: true }
    : {
      reply: reply.reply.trim().slice(0, 640),
      feeling: typeof reply.feeling === 'string' && reply.feeling ? reply.feeling.slice(0, 24) : agent.feeling,
      regard: reply.regard === 1 || reply.regard === -1 ? reply.regard : 0,
      local: false,
    };
  // The feeling they named colours them, a little less than a thought of their own would.
  applyFeeling(agent, result.feeling, TALK_FEELING);

  log.record('social', agent.id, `${agent.name}: ${result.reply}`, { phase: 'talk', speaker: 'them', feeling: result.feeling, local });
  rememberTurn(agent, 'them', result.reply);
  try {
    if (!visitor) agent.regardLeader(result.regard * REGARD_STEP);
    agent.remember(`${who} spoke to me: “${text.length > 60 ? `${text.slice(0, 58)}…` : text}”`);
    spark(agent, TALK_SPARK);
  } catch {
    // A missing hook on a stub agent must not lose the reply.
  }
  return result;
}
