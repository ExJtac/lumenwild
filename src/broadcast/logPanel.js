/**
 * @file The full chronicle on air: every entry, thoughts included, newest
 * at the bottom, colour-coded by kind, the people on camera highlighted.
 * Rows are appended as entries arrive and the oldest are dropped past a cap;
 * a snapshot that rewinds the ids rebuilds the list from scratch.
 *
 * CSS contract — `src/ui/broadcastPanels.css` owns: .blog .blog-head
 * .blog-list .blog-row[data-kind] .blog-time .blog-who .blog-text .is-subject.
 *
 * @module broadcast/logPanel
 */

import { el } from '../ui/dom.js';

/** Rows kept on screen. @type {number} */
export const ROW_CAP = 60;
/** Rows checked for the subject highlight each refresh. @type {number} */
const HIGHLIGHT_TAIL = 40;

/**
 * The clock part of a stamp: "Day 2 · 14:05" → "14:05".
 * @param {string} stamp A log stamp.
 * @returns {string} hh:mm.
 */
export const clockOf = (stamp) => { const i = stamp.lastIndexOf(' '); return i >= 0 ? stamp.slice(i + 1) : stamp; };

export class LogPanel {
  /**
   * @param {HTMLElement} root Where to mount.
   * @param {import('../agents/society.js').Society} society The people, with `log`.
   */
  constructor(root, society) {
    this.society = society;
    this.node = el('section', 'blog');
    this.node.setAttribute('aria-label', 'The chronicle');
    this.node.append(el('h2', 'blog-head', 'The chronicle'));
    this.list = el('div', 'blog-list');
    this.node.append(this.list);
    root.append(this.node);
    /** Last entry id rendered. @type {number} */
    this.lastId = 0;
    /** Rows on screen, oldest first: `{ node, who }`. @type {Array<{node: HTMLElement, who: string|null}>} */
    this.rows = [];
  }

  /**
   * One row for an entry.
   * @param {Object} entry `{ id, t, who, kind, text }`.
   * @returns {{node: HTMLElement, who: string|null}} The row.
   */
  row(entry) {
    const node = el('div', 'blog-row');
    node.dataset.kind = entry.kind || 'event';
    const person = entry.who ? this.society.byId(entry.who) : null;
    node.append(
      el('span', 'blog-time', clockOf(this.society.log.stamp(entry.t || 0))),
      el('span', 'blog-who', person ? person.name : 'the valley'),
      el('span', 'blog-text', entry.text || ''),
    );
    return { node, who: entry.who || null };
  }

  /** Drop every row. @returns {void} */
  clear() {
    this.list.replaceChildren();
    this.rows = [];
    this.lastId = 0;
  }

  /**
   * Append what is new and mark the people on camera.
   * @param {string[]} [subjectIds] Agent ids on camera.
   * @returns {number} Rows added.
   */
  refresh(subjectIds = []) {
    const entries = this.society.log.entries;
    const newest = entries.length ? entries[entries.length - 1].id : 0;
    if (newest < this.lastId) this.clear();
    let added = 0;
    for (const entry of entries) {
      if (typeof entry.id !== 'number' || entry.id <= this.lastId) continue;
      const r = this.row(entry);
      this.rows.push(r);
      this.list.append(r.node);
      this.lastId = entry.id;
      added += 1;
    }
    while (this.rows.length > ROW_CAP) {
      const gone = this.rows.shift();
      if (gone.node.parentNode === this.list || this.list.removeChild) this.list.removeChild(gone.node);
    }
    const from = Math.max(0, this.rows.length - HIGHLIGHT_TAIL);
    for (let i = from; i < this.rows.length; i += 1) {
      const r = this.rows[i];
      r.node.classList.toggle('is-subject', Boolean(r.who && subjectIds.includes(r.who)));
    }
    if (added) this.list.scrollTop = this.list.scrollHeight;
    return added;
  }

  /** Remove the panel. @returns {void} */
  dispose() {
    this.node.remove();
    this.rows = [];
  }
}
