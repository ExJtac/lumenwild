/**
 * @file The guests' card: when the lens circles a group of guests, up to
 * two of them get a card in the cast column — face, name, epithet, role,
 * where they came in from, one line of who they are, a quip — and the
 * spot they are at between them. Guests carry no needs or feelings, so
 * there are no bars; the card is their introduction. Reuses the cast
 * card's classes, so `broadcastPanels.css` needs nothing new.
 *
 * @module broadcast/guestCard
 */

import { el } from '../ui/dom.js';
import { portraitNode } from '../ui/portrait.js';

/** Most guests on the card at once. @type {number} */
const MOST = 2;

/**
 * The four trait words a persona reads as.
 * @param {Object} traits Eight trait scores 0..1.
 * @returns {string} "bold · warm · curious · wild".
 */
export function traitWords(traits = {}) {
  const words = [];
  if ((traits.grit || 0) > 0.6) words.push('bold'); else if ((traits.grit || 0) < 0.35) words.push('easygoing');
  if ((traits.warmth || 0) > 0.6) words.push('warm'); else if ((traits.warmth || 0) < 0.35) words.push('cool');
  if ((traits.curiosity || 0) > 0.6) words.push('curious');
  if ((traits.volatility || 0) > 0.6) words.push('wild'); else if ((traits.volatility || 0) < 0.35) words.push('steady');
  if ((traits.guile || 0) > 0.65) words.push('sly');
  return words.slice(0, 4).join(' · ');
}

export class GuestCard {
  /**
   * @param {HTMLElement} root Where to mount (the same root as the cast card).
   */
  constructor(root) {
    this.node = el('section', 'cast cast-guests');
    this.node.setAttribute('aria-label', 'Guests on camera');
    this.between = el('p', 'cast-between', '');
    root.append(this.node);
    /** Built cards by persona id. @type {Map<string, HTMLElement>} */
    this.cards = new Map();
    this.ids = [];
  }

  /**
   * Build one guest's card, once.
   * @param {Object} p A guest persona from `guestPersona`.
   * @returns {HTMLElement} The card.
   */
  build(p) {
    const node = el('article', 'cast-person is-guest');
    const head = el('header', 'cast-head');
    const face = el('div', 'cast-face');
    try { face.append(portraitNode({ id: p.id, name: p.name, persona: p }, 112)); } catch { /* a suite without canvas */ }
    const titles = el('div', 'cast-titles');
    titles.append(el('h3', 'cast-name', p.name), el('p', 'cast-epithet', p.epithet || ''), el('p', 'cast-role', `${p.role || 'guest'} · in from ${p.from || 'the road'}`), el('p', 'cast-mood', traitWords(p.traits)));
    head.append(face, titles);
    node.append(head, el('p', 'cast-doing', 'a guest for the night'), el('p', 'cast-thought', p.bio || ''), el('p', 'cast-bond', p.quips && p.quips[0] ? `"${p.quips[0]}"` : ''));
    this.cards.set(p.id, node);
    return node;
  }

  /**
   * Show up to two guests, with the spot between them.
   * @param {Array<Object>} personas Guest personas.
   * @param {string} [spot] Where they stand.
   * @returns {void}
   */
  show(personas, spot = '') {
    const wanted = (personas || []).slice(0, MOST);
    const ids = wanted.map((p) => p.id);
    if (ids.join('|') !== this.ids.join('|')) {
      this.node.replaceChildren();
      wanted.forEach((p, i) => {
        if (i === 1) this.node.append(this.between);
        this.node.append(this.cards.get(p.id) || this.build(p));
      });
      this.ids = ids;
      // Cards of guests long gone are let go.
      if (this.cards.size > 24) for (const id of [...this.cards.keys()].slice(0, 12)) if (!ids.includes(id)) this.cards.delete(id);
    }
    this.between.textContent = wanted.length === 2 && spot ? spot : '';
    this.node.classList.toggle('is-on', wanted.length > 0);
  }

  /** Take the card down. @returns {void} */
  hide() { this.show([]); }

  /** Remove the card. @returns {void} */
  dispose() { this.node.remove(); this.cards.clear(); }
}
