/**
 * @file One inhabitant's life, on one panel.
 *
 * Who they are (with their painted likeness, or the canvas face), how they
 * feel, what they need, what they are doing and why, what they have been
 * thinking, who they like and do not, what they have contributed, and what
 * they remember. Built once; only volatile text is rewritten on refresh, and
 * the thought stream is patched by appending what is new rather than rebuilt.
 *
 * @module ui/lifePanel
 */

import { el } from './dom.js';
import { makeFloating } from './float.js';
import { NEEDS } from '../agents/needs.js';
import { FEELINGS } from '../agents/affect.js';
import { TalkBox } from './talkBox.js';
import { healthWord } from '../agents/health.js';
import { portraitNode } from './portrait.js';

/** Portrait edge on the panel head, in CSS pixels. @type {number} */
const PORTRAIT_PX = 96;

/** Thoughts shown at once. @type {number} */
const STREAM = 30;

export class LifePanel {
  /**
   * @param {HTMLElement} root Container to mount into.
   * @param {import('../agents/society.js').Society} society The population.
   * @param {Object} hooks Callbacks: { onWatch(id), context(), send(agent, text, extra), locked() }.
   */
  constructor(root, society, hooks) {
    this.society = society;
    this.hooks = hooks || {};
    this.agent = null;
    this.lastSeen = 0;

    this.node = el('section', 'life');
    this.node.hidden = true;
    this.node.setAttribute('role', 'dialog');
    this.node.setAttribute('aria-label', 'Inhabitant');

    const head = el('header', 'life-head');
    this.portraitSlot = el('div', 'life-portrait');
    this.name = el('h2', 'life-name', '');
    this.epithet = el('p', 'life-epithet', '');
    this.bio = el('p', 'life-bio', '');
    this.close = el('button', 'life-close', '×');
    this.close.type = 'button';
    this.close.title = 'Close';
    this.close.addEventListener('click', () => this.hide());
    this.watch = el('button', 'life-watch', 'Watch');
    this.watch.type = 'button';
    this.watch.addEventListener('click', () => this.agent && this.hooks.onWatch && this.hooks.onWatch(this.agent.id));
    head.append(this.portraitSlot, this.name, this.epithet, this.bio, this.watch, this.close);

    this.now = el('section', 'life-now');
    this.doing = el('p', 'life-doing', '');
    this.think = el('p', 'life-think', '');
    this.state = el('p', 'life-state', '');
    this.now.append(el('h3', 'life-h', 'Now'), this.doing, this.think, this.state);
    this.talkMount = el('div', 'life-talk');
    this.now.append(this.talkMount);
    this.talk = new TalkBox(this.talkMount, society, {
      context: () => (this.hooks.context ? this.hooks.context() : {}),
      send: (agent, text, extra) => (this.hooks.send ? this.hooks.send(agent, text, extra) : undefined),
      locked: () => (this.hooks.locked ? this.hooks.locked() : ''),
    });

    this.needsBox = el('section', 'life-needs');
    this.needsBox.append(el('h3', 'life-h', 'Needs'));
    this.needFills = {};
    for (const key of NEEDS) {
      const row = el('div', 'life-bar');
      const label = el('span', 'life-bar-label', key);
      const track = el('div', 'life-bar-track');
      const fill = el('i');
      track.append(fill);
      const value = el('span', 'life-bar-value', '');
      row.append(label, track, value);
      this.needFills[key] = { fill, value, label };
      this.needsBox.append(row);
    }

    this.feelBox = el('section', 'life-feel');
    this.feelBox.append(el('h3', 'life-h', 'Feeling'));
    this.feelChips = {};
    const chips = el('div', 'life-chips');
    for (const key of FEELINGS) {
      const chip = el('span', 'life-chip', key);
      chip.dataset.feel = key;
      chips.append(chip);
      this.feelChips[key] = chip;
    }
    this.feelBox.append(chips);

    this.streamBox = el('section', 'life-stream');
    this.streamBox.append(el('h3', 'life-h', 'Thoughts'));
    this.stream = el('ol', 'life-list');
    this.streamBox.append(this.stream);

    this.people = el('section', 'life-people');
    this.people.append(el('h3', 'life-h', 'People'));
    this.peopleList = el('p', 'life-text', '');
    this.people.append(this.peopleList);

    this.notes = el('section', 'life-notes');
    this.notes.append(el('h3', 'life-h', 'Notes on others'));
    this.notesList = el('ul', 'life-list');
    this.notes.append(this.notesList);

    this.work = el('section', 'life-work');
    this.work.append(el('h3', 'life-h', 'Brought to the settlement'));
    this.workList = el('p', 'life-text', '');
    this.work.append(this.workList);

    this.memory = el('section', 'life-memory');
    this.memory.append(el('h3', 'life-h', 'Remembers'));
    this.memoryList = el('ul', 'life-list');
    this.memory.append(this.memoryList);

    this.node.append(head, this.now, this.needsBox, this.feelBox, this.streamBox, this.people, this.notes, this.work, this.memory);
    root.append(this.node);
    this.floating = makeFloating(this.node, { key: 'life', title: 'Life' });
  }

  /**
   * Open on one inhabitant.
   * @param {string} id Agent id.
   * @returns {void}
   */
  show(id) {
    const agent = this.society.byId(id);
    if (!agent) return;
    this.agent = agent;
    this.lastSeen = 0;
    this.stream.textContent = '';
    const p = agent.persona;
    this.portraitSlot.replaceChildren(portraitNode(agent, PORTRAIT_PX));
    this.name.textContent = agent.name;
    this.epithet.textContent = `${p.epithet} · ${agent.role}${agent.council ? ' · council' : ''} · ${p.pronouns}`;
    this.bio.textContent = p.bio;
    this.node.style.setProperty('--accent', `#${p.palette[1].toString(16).padStart(6, '0')}`);
    this.node.hidden = false;
    this.talk.setAgent(agent);
    this.refresh();
  }

  /** Close the panel. @returns {void} */
  hide() {
    this.node.hidden = true;
    this.talk.setAgent(null);
    this.agent = null;
  }

  /** @returns {boolean} Whether the panel is on screen. */
  get visible() {
    return !this.node.hidden;
  }

  /**
   * Rewrite volatile text and append new thoughts.
   * @returns {void}
   */
  refresh() {
    const a = this.agent;
    if (!a || this.node.hidden) return;

    this.doing.textContent = `${a.verb}${a.carrying ? ` — carrying ${a.carrying.amount} ${a.carrying.key}` : ''}`;
    this.think.textContent = a.think || '';
    const envelope = this.society.envelope;
    const morale = envelope && typeof envelope.morale === 'function' ? ` · morale ${Math.round(Math.max(0, Math.min(1, envelope.morale(a))) * 100)}` : '';
    const hurt = healthWord(a) ? ` · ${healthWord(a)}` : '';
    this.state.textContent = `${a.mood} · ${a.feeling}${morale}${hurt} · thinks ${Math.round(a.opinionOfLeader * 100)}% of the Leader`;
    this.talk.refresh();

    for (const key of NEEDS) {
      const v = Math.max(0, Math.min(1, a.needs[key]));
      const slot = this.needFills[key];
      slot.fill.style.width = `${Math.round(v * 100)}%`;
      slot.fill.dataset.level = v < 0.12 ? 'critical' : v < 0.28 ? 'low' : 'ok';
      slot.value.textContent = `${Math.round(v * 100)}`;
    }
    for (const key of FEELINGS) {
      const v = a.affect[key];
      const chip = this.feelChips[key];
      chip.style.opacity = String(0.35 + v * 0.65);
      chip.textContent = `${key} ${Math.round(v * 100)}`;
      chip.classList.toggle('is-loud', v > 0.55);
    }

    const entries = this.society.log.recent({ who: a.id, limit: STREAM });
    const fresh = entries.filter((e) => e.id > this.lastSeen).reverse();
    // Opening the panel must not read the backlog aloud; only thoughts that arrive while it is open.
    const firstFill = this.lastSeen === 0;
    for (const e of fresh) {
      const li = el('li', `life-entry is-${e.kind}`);
      const phase = e.data && e.data.phase ? e.data.phase : e.kind;
      li.dataset.phase = phase;
      li.append(el('span', 'life-stamp', `${this.society.log.stamp(e.t)} · ${phase}`), el('span', 'life-line', e.text));
      this.stream.prepend(li);
      this.lastSeen = Math.max(this.lastSeen, e.id);
      if (!firstFill && e.kind === 'thought' && phase === 'mind') this.talk.speakThought(e.text);
    }
    while (this.stream.childElementCount > STREAM) this.stream.lastElementChild.remove();

    const opinions = Object.entries(a.opinions).map(([id, v]) => ({ who: this.society.byId(id), v })).filter((o) => o.who).sort((x, y) => y.v - x.v);
    const rel = this.society.relations;
    const tierOf = (o) => (rel ? ` · ${rel.tier(a, o.who)}` : '');
    const warm = opinions.filter((o) => o.v > 0.08).slice(0, 3).map((o) => `${o.who.name}${tierOf(o)} (+${Math.round(o.v * 100)})`);
    const cold = opinions.filter((o) => o.v < -0.08).slice(-3).map((o) => `${o.who.name}${tierOf(o)} (${Math.round(o.v * 100)})`);
    const partner = rel ? rel.partnerOf(a) : null;
    const standing = rel ? ` Reputation ${rel.reputation(a) >= 0 ? '+' : ''}${Math.round(rel.reputation(a) * 100)}.` : '';
    this.peopleList.textContent = `${partner ? `Partner: ${partner.name}. ` : ''}${warm.length ? `Warm to ${warm.join(', ')}. ` : ''}${cold.length ? `Cool on ${cold.join(', ')}.` : ''}${standing}` || 'No strong opinions yet.';

    const work = Object.entries(a.contribution).filter(([, v]) => v > 0).map(([k, v]) => `${k} ${v}`);
    this.workList.textContent = work.length ? work.join(' · ') : 'Nothing yet.';

    if (this.notesList.childElementCount !== a.notes.length) {
      this.notesList.textContent = '';
      for (const n of a.notes.slice().reverse()) {
        const who = this.society.byId(n.about);
        this.notesList.append(el('li', null, `${who ? who.name : n.about}: ${n.text}`));
      }
      if (!a.notes.length) this.notesList.append(el('li', null, 'Nothing written down yet.'));
    }
    if (this.memoryList.childElementCount !== a.journal.length) {
      this.memoryList.textContent = '';
      for (const line of a.journal.slice().reverse()) this.memoryList.append(el('li', null, line));
    }
  }

  /** Remove the panel. @returns {void} */
  dispose() {
    this.talk.dispose();
    this.node.remove();
  }
}
