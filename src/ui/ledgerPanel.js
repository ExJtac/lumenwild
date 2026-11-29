/**
 * @file The decisions panel: what each decision led to, beside the roster.
 *
 * Newest first: who decided what and when, then what followed six hours and
 * a day later as chips — stone up, morale from low to steady, two built — or
 * "too soon to tell". Every name is a button that opens that person's Life.
 * Built once; refresh() rebuilds the list only when a record is added or
 * gains a horizon.
 *
 * @module ui/ledgerPanel
 */

import { el } from './dom.js';
import { makeFloating } from './float.js';
import { shortDate } from '../systems/calendar.js';
import { chipTone } from '../council/ledger.js';
import { DAY } from '../council/objectives.js';

/** The eyebrow word for each record kind. @type {Object<string, string>} */
const KIND_WORD = Object.freeze({ council: 'Council', envelope: 'Envelope', pardon: 'Pardon', aim: 'Aim' });

export class LedgerPanel {
  /**
   * @param {HTMLElement} root Container to mount into.
   * @param {import('../council/ledger.js').Ledger} ledger The ledger.
   * @param {import('../agents/society.js').Society} society The population, for the calendar.
   * @param {Object} [hooks] Callbacks: { onPerson(id) }.
   */
  constructor(root, ledger, society, hooks) {
    this.ledger = ledger;
    this.society = society;
    this.hooks = hooks || {};
    this.key = '';

    this.node = el('section', 'ledger');
    this.node.hidden = true;
    this.node.setAttribute('role', 'dialog');
    this.node.setAttribute('aria-label', 'Decisions');

    const head = el('header', 'ledger-head');
    head.append(el('h2', 'ledger-title', 'Decisions'));
    this.sub = el('p', 'ledger-sub', '');
    this.close = el('button', 'ledger-close', '×');
    this.close.type = 'button';
    this.close.title = 'Close';
    this.close.addEventListener('click', () => this.hide());
    head.append(this.sub, this.close);

    this.empty = el('p', 'ledger-empty', 'Nothing decided yet. The first council sitting or envelope answer opens the ledger.');
    this.list = el('ol', 'ledger-list');
    this.node.append(head, this.empty, this.list);
    root.append(this.node);
    this.floating = makeFloating(this.node, { key: 'ledger', title: 'Decisions' });
  }

  /** Open the panel. @returns {void} */
  show() {
    this.node.hidden = false;
    this.key = '';
    this.refresh();
  }

  /** Close the panel. @returns {void} */
  hide() { this.node.hidden = true; }

  /** @returns {boolean} Whether the panel is on screen. */
  get visible() { return !this.node.hidden; }

  /** @returns {number} In-game seconds per day, from the society's log. */
  get daySeconds() {
    const log = this.society && this.society.log;
    return log && log.daySeconds > 0 ? log.daySeconds : DAY;
  }

  /**
   * Rebuild when a record was added or gained a horizon.
   * @returns {void}
   */
  refresh() {
    if (this.node.hidden) return;
    const records = this.ledger.records;
    const key = records.map((r) => `${r.id}:${r.after.length}`).join(',');
    if (key === this.key) return;
    this.key = key;
    this.empty.hidden = records.length > 0;
    this.sub.textContent = records.length ? `${records.length} decision${records.length === 1 ? '' : 's'} on the books · newest first` : '';
    this.list.textContent = '';
    for (let i = records.length - 1; i >= 0; i -= 1) this.list.append(this.buildRecord(records[i]));
  }

  /**
   * One decision: kind and date, title, who decided and how, what followed.
   * @param {Object} record A ledger record.
   * @returns {HTMLElement} The row.
   */
  buildRecord(record) {
    const li = el('li', `ledger-item is-${record.kind}`);
    const line = el('div', 'ledger-line');
    line.append(el('span', 'ledger-kind', KIND_WORD[record.kind] || record.kind), el('span', 'ledger-stamp', shortDate(record.t, this.daySeconds)));
    const title = el('p', 'ledger-item-title', record.title);
    const by = el('p', 'ledger-by');
    by.append('Decided by ', this.personNode(record.by));
    if (record.detail) { by.append(' — '); this.prose(by, record.detail, record.who); }
    li.append(line, title, by, this.buildOutcome(record));
    return li;
  }

  /**
   * A person as a Life button, or a plain name for the Leader and the council.
   * @param {{id: string|null, name: string}|null} person Who.
   * @returns {HTMLElement} Button or span.
   */
  personNode(person) {
    if (person && person.id) {
      const button = el('button', 'ledger-who', person.name);
      button.type = 'button';
      button.title = `Open ${person.name}'s life`;
      button.addEventListener('click', () => this.hooks.onPerson && this.hooks.onPerson(person.id));
      return button;
    }
    return el('span', 'ledger-name', person && person.name ? person.name : 'nobody');
  }

  /**
   * Append prose with every named person turned into a Life button.
   * @param {HTMLElement} node Where to append.
   * @param {string} text The prose.
   * @param {Array<{id: string, name: string}>} who People named in it.
   * @returns {void}
   */
  prose(node, text, who) {
    const people = Array.isArray(who) ? who.filter((p) => p && p.id && p.name) : [];
    let rest = text;
    while (rest) {
      let first = null, at = -1;
      for (const p of people) {
        const i = rest.indexOf(p.name);
        if (i >= 0 && (at < 0 || i < at)) { at = i; first = p; }
      }
      if (!first) { node.append(rest); break; }
      if (at > 0) node.append(rest.slice(0, at));
      node.append(this.personNode(first));
      rest = rest.slice(at + first.name.length);
    }
  }

  /**
   * What the decision led to, one row per horizon, or that it is too soon.
   * @param {Object} record A ledger record.
   * @returns {HTMLElement} The outcome block.
   */
  buildOutcome(record) {
    const box = el('div', 'ledger-outcome');
    const horizons = this.ledger.deltas(record);
    if (!horizons.length) { box.append(el('p', 'ledger-soon', 'Too soon to tell.')); return box; }
    for (const h of horizons) {
      const row = el('div', 'ledger-horizon');
      row.append(el('span', 'ledger-h-label', `after ${h.label}`));
      const chips = el('span', 'ledger-chips');
      if (!h.chips.length) chips.append(el('span', 'ledger-chip is-flat', 'nothing moved'));
      for (const text of h.chips) {
        const chip = el('span', 'ledger-chip', text);
        chip.dataset.tone = chipTone(text);
        chips.append(chip);
      }
      row.append(chips);
      box.append(row);
    }
    return box;
  }

  /** Remove the panel. @returns {void} */
  dispose() { this.node.remove(); }
}
