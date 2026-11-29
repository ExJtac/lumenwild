/**
 * @file On-air graphics that are not a panel: the LIVE chip with the
 * valley's clock and viewer count, the line saying why this shot, and the
 * address where a viewer can come and talk to them. The cast card, the log
 * and the strip are their own modules. Flat DOM, text rewritten only when it
 * changes.
 *
 * CSS contract — `src/ui/broadcast.css` owns: .bc .bc-live .bc-live-dot
 * .bc-clock .bc-viewers .bc-why .bc-cta, and body.broadcast hides the
 * operator's cards, the crosshair and the curtain button.
 *
 * @module broadcast/overlay
 */

import { el } from '../ui/dom.js';
import { timeOfDay } from '../ui/welcome.js';

/** Whose stream this is: the handle, and who made it. @type {Object} */
export const BRAND = Object.freeze({ handle: '@danksterintel', line: 'built by Danks · powered by Club Vatra' });

/**
 * Title-case the first letter.
 * @param {string} s Any text.
 * @returns {string} Capitalised.
 */
const cap = (s) => (s ? s.charAt(0).toUpperCase() + s.slice(1) : '');

/**
 * The valley's clock as the chip shows it, from the sky's own phase so the
 * word and the time agree.
 * @param {import('../agents/society.js').Society} society The people.
 * @returns {string} "Day 12 · 14:05 · afternoon".
 */
export function clockLine(society) {
  const day = Math.floor(society.elapsed / society.log.daySeconds) + 1;
  const minutes = Math.floor((((society.phase % 1) + 1) % 1) * 24 * 60);
  const hh = String(Math.floor(minutes / 60)).padStart(2, '0'), mm = String(minutes % 60).padStart(2, '0');
  return `Day ${day} · ${hh}:${mm} · ${timeOfDay(society.phase)}`;
}

/**
 * A person's second line.
 * @param {Object} agent An inhabitant.
 * @returns {string} "forager · gathering · excited".
 */
export function roleLine(agent) {
  return [agent.role, agent.verb, agent.feeling].filter(Boolean).join(' · ');
}

export class Overlay {
  /**
   * @param {HTMLElement} root Where to mount.
   * @param {import('../agents/society.js').Society} society The people.
   * @param {Object} [opts] { address?: string } The address shown to viewers.
   */
  constructor(root, society, opts = {}) {
    this.society = society;
    this.node = el('div', 'bc');
    this.live = el('div', 'bc-live');
    this.liveDot = el('i', 'bc-live-dot');
    this.liveWord = el('b', '', 'LIVE');
    this.clock = el('span', 'bc-clock', '');
    this.viewers = el('span', 'bc-viewers', '');
    this.live.append(this.liveDot, this.liveWord, this.clock, this.viewers);
    this.why = el('div', 'bc-why', '');
    this.cta = el('div', 'bc-cta', opts.address ? `Come and talk to them: ${opts.address}` : '');
    // The channel's mark, always on screen, bottom right above the ticker.
    this.brand = el('div', 'bc-brand');
    this.brand.append(el('b', 'bc-brand-handle', BRAND.handle), el('span', 'bc-brand-line', BRAND.line));
    this.node.append(this.live, this.why, this.cta, this.brand);
    root.append(this.node);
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
   * Refresh every line.
   * @param {Object} view What is on: { shot, hosted, viewers }.
   * @returns {void}
   */
  refresh({ shot, hosted, viewers }) {
    this.set(this.liveWord, hosted ? 'LIVE' : 'LOCAL');
    this.set(this.clock, clockLine(this.society));
    this.set(this.viewers, viewers > 0 ? `${viewers} watching` : '');
    this.set(this.why, shot ? cap(shot.why || shot.label || '') : '');
  }

  /** Remove the graphics. @returns {void} */
  dispose() {
    this.node.remove();
    this.text.clear();
  }
}
