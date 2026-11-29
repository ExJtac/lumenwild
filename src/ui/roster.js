/**
 * @file The settlement roster and the chronicle feed.
 *
 * The roster is the Leader's main instrument: every inhabitant, what they are
 * doing right now, how they are holding up, and one click to watch them or take
 * them over. Rows are built once and only their volatile text is rewritten each
 * refresh, so eighteen live rows cost almost nothing per frame.
 *
 * @module ui/roster
 */

import { NEEDS } from '../agents/needs.js';
import { MODE } from '../camera/director.js';
import { el } from './dom.js';
import { makeFloating } from './float.js';
import { longDate } from '../systems/calendar.js';
import { portraitNode } from './portrait.js';

/** Avatar edge on a roster row, in CSS pixels. @type {number} */
const AVATAR_PX = 28;

export class Roster {
  /**
   * @param {HTMLElement} root Container to mount into.
   * @param {import('../agents/society.js').Society} society The population.
   * @param {Object} hooks Callbacks: { onWatch(id), onPossess(id), onLife(id), onMode(mode), onCouncil() }.
   */
  constructor(root, society, hooks) {
    this.society = society;
    this.hooks = hooks || {};
    /** @type {Map<string, Object>} */
    this.rows = new Map();

    this.node = el('aside', 'roster');
    this.node.setAttribute('aria-label', 'Settlement roster');

    const head = el('header', 'roster-head');
    head.append(el('h2', 'roster-title', 'The Lumenwild'));
    this.summary = el('p', 'roster-summary', '');
    head.append(this.summary);

    this.modes = el('div', 'roster-modes');
    for (const [mode, label, hint] of [
      [MODE.OVERSEER, 'Oversee', 'Detached view of the settlement'],
      [MODE.THIRD, 'Watch', 'Follow one inhabitant'],
      [MODE.FIRST, 'Inhabit', 'See through their eyes'],
    ]) {
      const button = el('button', 'roster-mode', label);
      button.type = 'button';
      button.title = hint;
      button.dataset.mode = mode;
      button.addEventListener('click', () => this.hooks.onMode && this.hooks.onMode(mode));
      this.modes.append(button);
    }
    head.append(this.modes);

    this.councilButton = el('button', 'roster-council', 'Council chamber');
    this.councilButton.type = 'button';
    this.councilButton.addEventListener('click', () => this.hooks.onCouncil && this.hooks.onCouncil());
    head.append(this.councilButton);


    this.list = el('div', 'roster-list');
    for (const agent of society.agents) this.list.append(this.buildRow(agent));

    /** The chronicle view mounts here. */
    this.chronicleSlot = el('div', 'roster-chronicle');

    this.node.append(head, this.list, this.chronicleSlot);
    root.append(this.node);
    // The roster floats like every card: drag it off the valley, fold it to a bar.
    this.floating = makeFloating(this.node, { key: 'roster', title: 'Roster' });
  }

  /**
   * Build one roster row and cache its volatile nodes.
   * @param {import('../agents/agent.js').Agent} agent The inhabitant.
   * @returns {HTMLElement} The row.
   */
  buildRow(agent) {
    const row = el('article', 'roster-row');
    row.dataset.agent = agent.id;
    if (agent.council) row.classList.add('is-council');
    row.style.setProperty('--accent', `#${agent.persona.palette[1].toString(16).padStart(6, '0')}`);

    const identity = el('button', 'roster-identity');
    identity.type = 'button';
    const who = el('span', 'roster-who');
    who.append(
      el('strong', 'roster-name', agent.name),
      el('span', 'roster-role', agent.council ? `${agent.role} · council` : agent.role),
    );
    identity.append(portraitNode(agent, AVATAR_PX), who);
    identity.addEventListener('click', () => this.hooks.onWatch && this.hooks.onWatch(agent.id));

    const doing = el('span', 'roster-doing', '');
    const mood = el('span', 'roster-mood', '');

    const bars = el('div', 'roster-bars');
    const fills = {};
    for (const key of NEEDS) {
      const bar = el('div', 'roster-bar');
      bar.title = key;
      bar.dataset.need = key;
      const fill = el('i');
      bar.append(fill);
      fills[key] = fill;
      bars.append(bar);
    }

    const possess = el('button', 'roster-possess', 'Inhabit');
    possess.type = 'button';
    possess.title = `See through ${agent.name}'s eyes`;
    possess.addEventListener('click', () => this.hooks.onPossess && this.hooks.onPossess(agent.id));

    const life = el('button', 'roster-life', 'Life');
    life.type = 'button';
    life.title = `${agent.name}'s thoughts, needs and history`;
    life.addEventListener('click', () => this.hooks.onLife && this.hooks.onLife(agent.id));

    row.append(identity, doing, mood, bars, life, possess);
    this.rows.set(agent.id, { row, doing, mood, fills });
    return row;
  }

  /**
   * Refresh volatile text. Cheap enough to call a few times a second.
   * @param {Object} state Extra state: { mode, subjectId, standing }.
   * @returns {void}
   */
  refresh(state = {}) {
    const society = this.society;
    const stock = society.settlement.stock;
    this.summary.textContent =
      `${longDate(society.elapsed, society.log.daySeconds)}\n${society.agents.length} souls · forage ${stock.forage} · timber ${stock.timber} · stone ${stock.stone} · lumen ${stock.lumen}`
      + ['eggs', 'grain', 'meat', 'fish', 'milk', 'wool', 'hide'].map((k) => (stock[k] ? ` · ${k} ${stock[k]}` : '')).join('')
      + (state.fauna ? ` · ${state.fauna}` : '')
      + ` · ${society.night ? 'night' : 'day'}`;

    for (const button of this.modes.children) {
      button.classList.toggle('is-active', button.dataset.mode === state.mode);
    }

    for (const agent of society.agents) {
      const cached = this.rows.get(agent.id);
      if (!cached) continue;
      cached.doing.textContent = agent.carrying ? `${agent.verb} (${agent.carrying.amount})` : agent.verb;
      cached.mood.textContent = `${agent.mood} · ${agent.feeling}`;
      cached.row.classList.toggle('is-subject', agent.id === state.subjectId);
      cached.row.classList.toggle('is-possessed', agent.possessed);
      for (const key of NEEDS) {
        const value = Math.max(0, Math.min(1, agent.needs[key]));
        const fill = cached.fills[key];
        fill.style.width = `${Math.round(value * 100)}%`;
        fill.dataset.level = value < 0.12 ? 'critical' : value < 0.28 ? 'low' : 'ok';
      }
    }

  }


  /** Remove the roster. @returns {void} */
  dispose() {
    this.rows.clear();
    this.node.remove();
  }
}
