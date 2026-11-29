/**
 * @file The Leader's ticker: one line that scrolls slowly along the bottom
 * of the stream for as long as it is set. The text comes from the host (the
 * owner types it in the sign-in bar; it rides every tick and the save) or,
 * failing that, from `?ticker=` in the page's address. A CSS animation does
 * the scrolling, so it costs nothing per frame; a new line is swapped in at
 * the moment the animation loops, so the change never jumps mid-screen.
 *
 * CSS contract — `src/ui/broadcast.css` owns: .tick .tick-text .is-on.
 *
 * @module broadcast/ticker
 */

import { el } from '../ui/dom.js';

/** Seconds a line takes to cross: a base plus a little per character, so long and short lines move at one pace. */
export const BASE_SECONDS = 22, PER_CHAR = 0.16;
/** Most characters a line may carry. @type {number} */
export const MAX_CHARS = 240;

/**
 * The line the page was opened with, if any.
 * @param {string} [search] `location.search`.
 * @returns {string} The `ticker` parameter, trimmed, or ''.
 */
export function tickerFromUrl(search = '') {
  try { return String(new URLSearchParams(search || '').get('ticker') || '').trim().slice(0, MAX_CHARS); } catch { return ''; }
}

/**
 * How long a line should take to cross the screen.
 * @param {string} text The line.
 * @returns {number} Seconds.
 */
export const secondsFor = (text) => Math.round(BASE_SECONDS + Math.min(MAX_CHARS, (text || '').length) * PER_CHAR);

export class Ticker {
  /**
   * @param {HTMLElement} root Where to mount.
   * @param {string} [fallback] A line to show when the host has none.
   */
  constructor(root, fallback = '') {
    this.fallback = fallback;
    this.node = el('div', 'tick');
    this.text = el('span', 'tick-text', '');
    this.node.append(this.text);
    root.append(this.node);
    /** The line on screen and the line waiting for the next loop. */
    this.shown = '';
    this.pending = null;
    this.onLoop = () => { if (this.pending !== null) this.apply(this.pending); };
    this.text.addEventListener('animationiteration', this.onLoop);
  }

  /**
   * Put a line on now.
   * @param {string} line The text, or '' to hide.
   * @returns {void}
   */
  apply(line) {
    this.pending = null;
    this.shown = line;
    this.text.textContent = line;
    this.text.style.animationDuration = `${secondsFor(line)}s`;
    this.node.classList.toggle('is-on', Boolean(line));
  }

  /**
   * Ask for a line: shown at once when nothing is on, else at the next loop.
   * @param {string} wanted The host's line, or ''.
   * @returns {void}
   */
  refresh(wanted) {
    const line = String(wanted || this.fallback || '').trim().slice(0, MAX_CHARS);
    if (line === this.shown) { this.pending = null; return; }
    if (!this.shown || !line) this.apply(line);
    else this.pending = line;
  }

  /** Remove the ticker. @returns {void} */
  dispose() {
    this.text.removeEventListener('animationiteration', this.onLoop);
    this.node.remove();
  }
}
