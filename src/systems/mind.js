/**
 * @file The model-backed mind of an inhabitant, over the local autopilot.
 *
 * Every few seconds one inhabitant gets a turn: their whole situation goes to
 * `/api/mind` and comes back as a thought in their own voice, an intent the
 * scorer will lean toward, perhaps a note about someone, perhaps a proposal for
 * the envelope. Round-robin, so cost is flat whatever the population. Nothing
 * here throws, waits, or is required: with the server off the local thoughts
 * carry on exactly as before.
 *
 * @module systems/mind
 */

import { NEEDS } from '../agents/needs.js';
import { FEELINGS } from '../agents/affect.js';
import { applyFeeling } from '../agents/feelings.js';
import { noteCue } from '../agents/relations.js';

/** Real seconds between mind turns: each of eighteen thinks every six minutes, ~4,300 turns a day. @type {number} */
const INTERVAL = 20;
/** Request timeout, ms. @type {number} */
const TIMEOUT = 25000;
/** In-game seconds an intent leans the scorer. @type {number} */
const INTENT_HOLD = 140;
/** Notes kept per inhabitant. @type {number} */
const NOTE_LIMIT = 24;

let available = true;
let strikes = 0;
/** A direct route for the host, which is the server: no HTTP to itself. @type {?function(string, Object): Promise<Object|null>} */
let transport = null;

/**
 * Route `post` through a function instead of `fetch`. The always-on host uses
 * this so talk and town-hall calls run the model in-process.
 * @param {?function(string, Object): Promise<Object|null>} fn The route, or null to use `fetch`.
 * @returns {void}
 */
export function setTransport(fn) {
  transport = typeof fn === 'function' ? fn : null;
  available = true;
  strikes = 0;
}

/**
 * A short worded sketch of traits, so no numeric model of a person leaves the client.
 * @param {Object} t Traits.
 * @returns {string} Sketch.
 */
function sketch(t) {
  const w = [];
  if (t.grit > 0.8) w.push('fearless'); else if (t.grit < 0.25) w.push('timid');
  if (t.diligence > 0.85) w.push('tireless'); else if (t.diligence < 0.25) w.push('work-shy');
  if (t.deference > 0.85) w.push('quick to agree with authority'); else if (t.deference < 0.2) w.push('unimpressed by authority');
  if (t.conviction > 0.85) w.push('immovable once decided');
  if (t.warmth > 0.85) w.push('warm'); else if (t.warmth < 0.2) w.push('cold');
  if (t.curiosity > 0.85) w.push('insatiably curious');
  if (t.volatility > 0.75) w.push('quick to swing');
  if (t.guile > 0.85) w.push('calculating');
  return w.join(', ');
}

/**
 * Everything the model needs to be this person right now.
 * @param {import('../agents/agent.js').Agent} agent The inhabitant.
 * @param {import('../agents/society.js').Society} society The population.
 * @param {Object} extra { matter?: string, objectives?: string[] }.
 * @returns {Object} Payload for `/api/mind`.
 */
export function buildMindPayload(agent, society, extra = {}) {
  const log = society.log;
  const needs = {}; for (const k of NEEDS) needs[k] = agent.needs[k];
  const feelings = {}; for (const k of FEELINGS) feelings[k] = agent.affect[k];
  const opinions = Object.entries(agent.opinions).sort((a, b) => Math.abs(b[1]) - Math.abs(a[1])).slice(0, 4);
  const near = society.agents.filter((o) => o !== agent && o.position.distanceToSquared(agent.position) < 144).slice(0, 3);
  const ids = new Set();
  const others = [];
  for (const [id, v] of opinions) { const o = society.byId(id); if (o && !ids.has(id)) { ids.add(id); others.push({ id, name: o.name, verb: o.verb, opinion: v, note: lastNote(agent, id) }); } }
  for (const o of near) if (!ids.has(o.id) && others.length < 6) { ids.add(o.id); others.push({ id: o.id, name: o.name, verb: o.verb, opinion: agent.opinions[o.id] || 0, note: lastNote(agent, o.id) }); }
  const t = society.elapsed;
  return {
    agent: {
      id: agent.id, name: agent.name, epithet: agent.persona.epithet, role: agent.role, pronouns: agent.persona.pronouns,
      bio: agent.persona.bio, traits: sketch(agent.traits), needs, feelings,
      verb: agent.verb, think: agent.think, mood: agent.mood,
      carrying: agent.carrying ? `${agent.carrying.amount} ${agent.carrying.key}` : '',
      leaderSaid: agent.leaderSaid || '',
      thoughts: log.recent({ who: agent.id, kind: 'thought', limit: 6 }).map((e) => e.text).reverse(),
      others,
    },
    world: {
      day: Math.floor(t / log.daySeconds) + 1, hour: log.stamp(t).split('· ')[1], night: society.night,
      stock: { ...society.settlement.stock },
      building: society.settlement.currentBlueprint ? society.settlement.currentBlueprint.label : '',
      matter: extra.matter || '', population: society.agents.length,
      events: log.recent({ limit: 30 }).filter((e) => e.kind !== 'thought' && e.who !== agent.id).slice(0, 8).map((e) => e.text).reverse(),
      objectives: extra.objectives || [],
      // What the host's memory judged relevant to this moment (see server/sim/memory.js).
      recall: Array.isArray(extra.recall) ? extra.recall.slice(0, 6) : [],
      people: society.agents.map((a) => a.id),
    },
  };
}

/**
 * The last note this agent made about someone.
 * @param {Object} agent The agent. @param {string} id The someone.
 * @returns {string} Note text or empty.
 */
function lastNote(agent, id) {
  for (let i = agent.notes.length - 1; i >= 0; i -= 1) if (agent.notes[i].about === id) return agent.notes[i].text;
  return '';
}

/**
 * POST to a same-origin mind route. Never throws; null on any failure.
 * @param {string} url Route.
 * @param {Object} payload Body.
 * @returns {Promise<Object|null>} Parsed JSON or null.
 */
export async function post(url, payload) {
  if (transport) { try { return await transport(url, payload); } catch { return null; } }
  if (!available || typeof fetch !== 'function') return null;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT);
  try {
    const res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload), signal: controller.signal, credentials: 'same-origin' });
    if (res.status === 503 || res.status === 404) { available = false; return null; }
    if (!res.ok) { strikes += 1; if (strikes > 6) available = false; return null; }
    strikes = 0;
    const data = await res.json();
    return data && typeof data === 'object' ? data : null;
  } catch {
    strikes += 1;
    if (strikes > 6) available = false;
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/** @returns {boolean} Whether the mind service is still believed reachable. */
export const mindsAvailable = () => available;

/**
 * Apply a mind reply to the inhabitant.
 * @param {import('../agents/agent.js').Agent} agent The inhabitant.
 * @param {Object} reply Parsed `/api/mind` result.
 * @param {import('../agents/society.js').Society} society The population.
 * @param {Object} hooks { onProposal(agent, proposal) }.
 * @returns {void}
 */
export function applyMind(agent, reply, society, hooks = {}) {
  if (!reply) return;
  const log = society.log;
  if (reply.thought) {
    agent.mindThought = reply.thought;
    log.record('thought', agent.id, reply.thought, { phase: 'mind', feeling: reply.feeling || agent.feeling, intent: reply.intent });
    agent.remember(reply.thought.length > 90 ? `${reply.thought.slice(0, 88)}…` : reply.thought);
  }
  // The feeling they named moves them: a full mind turn carries its whole weight.
  applyFeeling(agent, reply.feeling);
  if (reply.intent) agent.intent = { action: reply.intent, until: society.elapsed + INTENT_HOLD };
  if (reply.note) {
    const other = society.byId(reply.note.about);
    if (other) {
      agent.notes.push({ about: other.id, text: reply.note.text, t: society.elapsed });
      if (agent.notes.length > NOTE_LIMIT) agent.notes.shift();
      log.record('social', agent.id, `${agent.name}, of ${other.name}: ${reply.note.text}`, { about: other.id, phase: 'note' });
      // A note is an opinion written down: the wording cools or warms it.
      const cue = noteCue(reply.note.text);
      if (cue) agent.bond(other, cue);
    }
  }
  if (reply.proposal && hooks.onProposal) hooks.onProposal(agent, reply.proposal);
}

export class MindLoop {
  /**
   * @param {import('../agents/society.js').Society} society The population.
   * @param {Object} hooks { context(): {matter, objectives}, onProposal(agent, proposal) }.
   */
  constructor(society, hooks = {}) {
    this.society = society;
    this.hooks = hooks;
    this.timer = 6;
    this.index = 0;
    this.inFlight = false;
    this.turns = 0;
  }

  /**
   * Give the next inhabitant a turn when the interval is up.
   * @param {number} dt Real seconds.
   * @returns {void}
   */
  update(dt) {
    if (!available || this.inFlight) return;
    this.timer -= dt;
    if (this.timer > 0) return;
    this.timer = INTERVAL;
    const agents = this.society.agents;
    if (!agents.length) return;
    let agent = null;
    for (let n = 0; n < agents.length; n += 1) {
      const candidate = agents[(this.index + n) % agents.length];
      if (!candidate.possessed) { agent = candidate; this.index = (this.index + n + 1) % agents.length; break; }
    }
    if (!agent) return;
    this.inFlight = true;
    const extra = this.hooks.context ? this.hooks.context() : {};
    post('/api/mind', buildMindPayload(agent, this.society, extra))
      .then((reply) => { this.turns += 1; applyMind(agent, reply, this.society, this.hooks); })
      .finally(() => { this.inFlight = false; });
  }
}
