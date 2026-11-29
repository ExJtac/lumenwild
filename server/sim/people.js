/**
 * @file Every person, individually, for the day's dossier: how they are,
 * what they did, who they are close to, what they wrote about others, and
 * a few lines in their own words.
 * @module server/sim/people
 */

import { NEEDS } from '../../src/agents/needs.js';
import { FEELINGS } from '../../src/agents/affect.js';

/** Quotes kept per person. @type {number} */
const QUOTES = 6;
/** Events kept per person. @type {number} */
const EVENTS = 8;

/** @param {number} x Number. @returns {number} Two decimals. */
const two = (x) => Math.round((Number(x) || 0) * 100) / 100;

/**
 * One person's day.
 * @param {import('./host.js').Host} host The world.
 * @param {Object} a The agent.
 * @param {Object[]} entries The day's log entries.
 * @returns {Object} The record.
 */
export function personDay(host, a, entries) {
  const mine = entries.filter((e) => e.who === a.id);
  const thoughts = mine.filter((e) => e.kind === 'thought');
  const minded = thoughts.filter((e) => e.data && e.data.phase === 'mind');
  const quotes = (minded.length >= QUOTES ? minded : thoughts).slice(-QUOTES).map((e) => e.text);
  const rel = host.society.relations;
  const partner = rel ? rel.partnerOf(a) : null;
  const friend = rel ? rel.bestFriend(a) : null;
  const rivals = rel ? rel.rivalsOf(a) : [];
  const envelope = host.envelope;
  const needs = {}; for (const k of NEEDS) needs[k] = two(a.needs[k]);
  const affect = {}; for (const k of FEELINGS) affect[k] = two(a.affect[k]);
  const name = (p) => (p && p.name ? p.name : null);
  return {
    id: a.id, name: a.name, role: a.role, council: Boolean(a.council), epithet: a.persona ? a.persona.epithet : '',
    mood: a.mood, feeling: a.feeling, verb: a.verb, health: two(a.health), morale: envelope && typeof envelope.morale === 'function' ? two(envelope.morale(a)) : two(a.needs.belonging),
    opinionOfLeader: two(a.opinionOfLeader), jailed: Boolean(a.jailed), exiled: Boolean(a.exiled),
    needs, affect,
    contribution: { ...(a.contribution || {}) },
    relationships: { partner: name(partner), bestFriend: name(friend), rivals: (rivals || []).map(name).filter(Boolean), reputation: rel ? two(rel.reputation(a)) : 0 },
    notesToday: mine.filter((e) => e.kind === 'social' && e.data && e.data.phase === 'note').map((e) => e.text).slice(-4),
    thoughts: thoughts.length, mindThoughts: minded.length, quotes,
    talks: mine.filter((e) => e.kind === 'social' && e.data && e.data.phase === 'talk').length,
    events: mine.filter((e) => e.kind !== 'thought').slice(-EVENTS).map((e) => e.text),
  };
}

/**
 * Everyone's day.
 * @param {import('./host.js').Host} host The world.
 * @param {Object[]} entries The day's log entries.
 * @returns {Object[]} One record per inhabitant, roster order.
 */
export function peopleDay(host, entries) {
  return host.society.agents.map((a) => personDay(host, a, entries));
}
