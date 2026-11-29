/**
 * @file The cast card: who the lens is on, read at a glance. One or two
 * people at once — face, name, epithet, role, mood, health, needs, the six
 * feelings, what they are doing and carrying, their latest thought, their
 * partner or rivals, what they have brought in, and their notes on others.
 * Nothing here is clickable; nodes are built once per person and only the
 * volatile text and bar widths are rewritten, and only when they change.
 *
 * CSS contract — `src/ui/broadcastPanels.css` owns: .cast .is-on .cast-person
 * .cast-head .cast-face .cast-name .cast-epithet .cast-role .cast-mood
 * .cast-health .cast-bar .cast-bar-fill .cast-bar-label .cast-needs
 * .cast-feelings .cast-doing .cast-thought .cast-bond .cast-brought
 * .cast-notes .cast-note .cast-between [data-key].
 *
 * @module broadcast/castCard
 */

import { el } from '../ui/dom.js';
import { portraitNode } from '../ui/portrait.js';
import { NEEDS } from '../agents/needs.js';
import { FEELINGS } from '../agents/affect.js';
import { rivalsOf } from '../agents/relationsQuery.js';

/** Portrait edge in CSS pixels. @type {number} */
const FACE_PX = 112;
/** Notes and contributions shown per person. @type {number} */
const NOTE_LIMIT = 3, BROUGHT_LIMIT = 3;

/**
 * A labelled bar.
 * @param {string} key Data key.
 * @param {string} label Text.
 * @returns {{node: HTMLElement, fill: HTMLElement}} Bar and its fill.
 */
function bar(key, label) {
  const node = el('div', 'cast-bar');
  node.dataset.key = key;
  const fill = el('i', 'cast-bar-fill');
  node.append(fill, el('span', 'cast-bar-label', label));
  return { node, fill };
}

export class CastCard {
  /**
   * @param {HTMLElement} root Where to mount.
   * @param {import('../agents/society.js').Society} society The people.
   * @param {Object} [deps] `{ relations?: () => Relations|null }`.
   */
  constructor(root, society, deps = {}) {
    this.society = society;
    this.deps = deps;
    this.node = el('section', 'cast');
    this.node.setAttribute('aria-label', 'On camera');
    this.between = el('p', 'cast-between', '');
    root.append(this.node);
    /** Built cards by agent id. @type {Map<string, Object>} */
    this.cards = new Map();
    /** Ids currently shown, in order. @type {string[]} */
    this.ids = [];
    /** Last written text per node, so nothing is rewritten needlessly. @type {Map<HTMLElement, string>} */
    this.text = new Map();
  }

  /**
   * Write text only when it changed.
   * @param {HTMLElement} target The node.
   * @param {string} value New text.
   * @returns {void}
   */
  set(target, value) {
    if (this.text.get(target) === value) return;
    this.text.set(target, value);
    target.textContent = value;
  }

  /**
   * Set a bar's width only when it changed.
   * @param {HTMLElement} fill The fill node.
   * @param {number} value 0..1.
   * @returns {void}
   */
  width(fill, value) {
    const pct = `${Math.round(Math.max(0, Math.min(1, value || 0)) * 100)}%`;
    if (this.text.get(fill) === pct) return;
    this.text.set(fill, pct);
    fill.style.width = pct;
  }

  /**
   * Build one person's card, once.
   * @param {import('../agents/agent.js').Agent} agent The inhabitant.
   * @returns {Object} The card record.
   */
  build(agent) {
    const node = el('article', 'cast-person');
    node.dataset.id = agent.id;
    const head = el('header', 'cast-head');
    const face = el('div', 'cast-face');
    face.append(portraitNode(agent, FACE_PX));
    const titles = el('div', 'cast-titles');
    const name = el('h3', 'cast-name', agent.name);
    const epithet = el('p', 'cast-epithet', agent.persona && agent.persona.epithet ? agent.persona.epithet : '');
    const role = el('p', 'cast-role', agent.role || '');
    const mood = el('p', 'cast-mood', '');
    titles.append(name, epithet, role, mood);
    head.append(face, titles);

    const health = bar('health', 'health');
    health.node.classList.add('cast-health');
    const needs = el('div', 'cast-needs');
    const needBars = {};
    for (const key of NEEDS) { const b = bar(key, key); needBars[key] = b.fill; needs.append(b.node); }
    const feelings = el('div', 'cast-feelings');
    const feelBars = {};
    for (const key of FEELINGS) { const b = bar(key, key); feelBars[key] = b.fill; feelings.append(b.node); }
    const doing = el('p', 'cast-doing', '');
    const thought = el('p', 'cast-thought', '');
    const bond = el('p', 'cast-bond', '');
    const brought = el('p', 'cast-brought', '');
    const notes = el('ul', 'cast-notes');
    const noteRows = [];
    for (let i = 0; i < NOTE_LIMIT; i += 1) { const li = el('li', 'cast-note', ''); li.hidden = true; noteRows.push(li); notes.append(li); }
    node.append(head, health.node, needs, feelings, doing, thought, bond, brought, notes);
    return { agent, node, mood, health: health.fill, healthNode: health.node, needBars, feelBars, doing, thought, bond, brought, noteRows };
  }

  /**
   * Put up to two people on the card.
   * @param {string[]} ids Agent ids; empty hides the card.
   * @param {string} [relationText] A line between two people.
   * @returns {void}
   */
  show(ids, relationText = '') {
    const wanted = (ids || []).filter((id) => this.society.byId(id)).slice(0, 2);
    const same = wanted.length === this.ids.length && wanted.every((id, i) => id === this.ids[i]);
    if (!same) {
      this.ids = wanted;
      this.node.replaceChildren();
      wanted.forEach((id, i) => {
        let card = this.cards.get(id);
        if (!card) { card = this.build(this.society.byId(id)); this.cards.set(id, card); }
        if (i === 1) this.node.append(this.between);
        this.node.append(card.node);
      });
    }
    this.set(this.between, wanted.length === 2 ? relationText || '' : '');
    this.node.classList.toggle('is-on', wanted.length > 0);
    this.refresh(0);
  }

  /**
   * The partner or rivals line.
   * @param {import('../agents/agent.js').Agent} agent The inhabitant.
   * @returns {string} A line, or empty.
   */
  bondLine(agent) {
    const rel = this.deps.relations ? this.deps.relations() : null;
    if (!rel) return '';
    const partner = typeof rel.partnerOf === 'function' ? rel.partnerOf(agent) : null;
    const rivals = rel.rivalries ? rivalsOf(rel, agent) : [];
    const parts = [];
    if (partner) parts.push(`partner of ${partner.name}`);
    if (rivals.length) parts.push(`at odds with ${rivals.map((r) => r.name.split(' ')[0]).join(', ')}`);
    return parts.join(' · ');
  }

  /**
   * What they have brought in, the top few.
   * @param {import('../agents/agent.js').Agent} agent The inhabitant.
   * @returns {string} A line, or empty.
   */
  broughtLine(agent) {
    const rows = Object.entries(agent.contribution || {}).filter((r) => r[1] > 0).sort((p, q) => q[1] - p[1]).slice(0, BROUGHT_LIMIT);
    return rows.length ? `brought in ${rows.map((r) => `${Math.round(r[1])} ${r[0]}`).join(', ')}` : '';
  }

  /**
   * Rewrite the volatile parts of every card on show.
   * @param {number} now Real seconds (unused; kept for the panel contract).
   * @returns {void}
   */
  refresh(now) {
    for (const id of this.ids) {
      const card = this.cards.get(id);
      if (!card) continue;
      const a = card.agent;
      this.set(card.mood, [a.mood, a.feeling].filter(Boolean).join(' · '));
      const hurt = typeof a.health === 'number' && a.health < 1;
      if (card.healthNode.hidden === hurt) card.healthNode.hidden = !hurt;
      this.width(card.health, a.health);
      for (const key of NEEDS) this.width(card.needBars[key], a.needs ? a.needs[key] : 0);
      for (const key of FEELINGS) this.width(card.feelBars[key], a.affect ? a.affect[key] : 0);
      const carrying = a.carrying && a.carrying.key ? `, carrying ${a.carrying.amount} ${a.carrying.key}` : '';
      this.set(card.doing, `${a.verb || ''}${carrying}`);
      this.set(card.thought, a.mindThought || a.think || '');
      this.set(card.bond, this.bondLine(a));
      this.set(card.brought, this.broughtLine(a));
      const notes = (a.notes || []).slice(-NOTE_LIMIT).reverse();
      card.noteRows.forEach((li, i) => {
        const n = notes[i];
        const about = n ? this.society.byId(n.about) : null;
        const text = n ? `${about ? about.name.split(' ')[0] : 'someone'}: ${n.text}` : '';
        if (li.hidden !== !n) li.hidden = !n;
        this.set(li, text);
      });
    }
  }

  /** Remove the card. @returns {void} */
  dispose() {
    this.node.remove();
    this.cards.clear();
    this.text.clear();
    this.ids = [];
  }
}
