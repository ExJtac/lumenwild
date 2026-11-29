/**
 * @file The bottom strip: valley updates as headlines, and a stats line.
 * Headlines are pushed in by whoever has something to say (the story
 * engine, the chair); each holds for a few seconds, the most pressing
 * first, then the oldest; anything that waited too long unseen is dropped.
 * With nothing queued the strip reads a calm line off the state instead.
 *
 * CSS contract — `src/ui/broadcastPanels.css` owns: .strip .strip-head
 * .strip-text .strip-stats .is-fresh.
 *
 * @module broadcast/strip
 */

import { el } from '../ui/dom.js';
import { moraleWord } from '../council/assembly.js';
import { festivalState } from '../agents/rave.js';

/** Real seconds a headline holds. @type {number} */
export const SHOW_FOR = 9;
/** Real seconds a queued headline may wait before it is stale. @type {number} */
export const STALE_AFTER = 120;
/** Real seconds the fresh class stays on after a change. @type {number} */
const FRESH_FOR = 0.6;
/** Stock keys shown, at most. @type {number} */
const STOCK_KEYS = 4;
/** Herd labels by species id. */
const HERD_LABEL = Object.freeze({ chicken: 'hens', goat: 'goats', sheep: 'sheep', pig: 'pigs', cow: 'cows', deer: 'deer', wolf: 'wolves' });

/**
 * Where the festival stands, for the stats line.
 * @param {Object} society The people.
 * @param {number} phase Sky phase.
 * @returns {string} "Festival night 3 of 7" or "festival in 4 days".
 */
export function festivalLine(society, phase) {
  const f = festivalState(society, phase);
  if (f.night) return `${f.name.replace('the ', '')} night ${f.night} of ${f.of}`;
  return f.nextIn > 0 ? `festival in ${f.nextIn} day${f.nextIn === 1 ? '' : 's'}` : '';
}

/**
 * The store's top keys as a line.
 * @param {Object<string, number>} stock The stockpile.
 * @returns {string} "timber 12 · stone 4".
 */
export function stockLine(stock) {
  return Object.entries(stock || {}).filter((r) => r[1] > 0).sort((p, q) => q[1] - p[1]).slice(0, STOCK_KEYS)
    .map((r) => `${r[0]} ${Math.round(r[1])}`).join(' · ');
}

/**
 * Herd counts as a line; accepts the fauna `counts()` object or its `summary()` string.
 * @param {Object<string, number>|string|null} fauna Counts, a summary, or nothing.
 * @returns {string} "hens 6 · goats 3".
 */
export function herdLine(fauna) {
  if (!fauna) return '';
  if (typeof fauna === 'string') return fauna;
  return Object.entries(fauna).filter((r) => r[1] > 0).map((r) => `${HERD_LABEL[r[0]] || r[0]} ${r[1]}`).join(' · ');
}

export class Strip {
  /**
   * @param {HTMLElement} root Where to mount.
   * @param {import('../agents/society.js').Society} society The people.
   * @param {Object} [deps] `{ fauna?: () => Object|string|null, viewers?: () => number }`.
   */
  constructor(root, society, deps = {}) {
    this.society = society;
    this.deps = deps;
    this.node = el('footer', 'strip');
    this.node.setAttribute('aria-label', 'Valley updates');
    this.head = el('b', 'strip-head', 'VALLEY UPDATES');
    this.text = el('span', 'strip-text', '');
    this.stats = el('span', 'strip-stats', '');
    this.node.append(this.head, this.text, this.stats);
    root.append(this.node);
    /** Waiting headlines. @type {Array<Object>} */
    this.queue = [];
    /** The headline on screen and when it went up. */
    this.current = null;
    this.shownAt = -Infinity;
    this.freshUntil = -Infinity;
    this.fallbackTurn = -1;
    this.lastText = '';
    this.lastStats = '';
  }

  /**
   * Queue a headline.
   * @param {Object} update `{ text, who?, kind?, at?, priority? }`.
   * @returns {void}
   */
  push(update) {
    if (!update || typeof update.text !== 'string' || !update.text) return;
    if (this.queue.some((u) => u.text === update.text) || (this.current && this.current.text === update.text)) return;
    this.queue.push({ text: update.text, who: update.who || null, kind: update.kind || 'update', at: typeof update.at === 'number' ? update.at : this.shownAt, priority: update.priority || 0 });
  }

  /**
   * The calm line for when nothing is queued.
   * @returns {string} A line.
   */
  fallback() {
    const s = this.society;
    const people = s.agents.length;
    let asleep = 0, working = 0;
    for (const a of s.agents) { if (a.plan && a.plan.sleep) asleep += 1; else if (a.plan && a.plan.working) working += 1; }
    const lines = [
      `The store holds ${stockLine(s.settlement.stock) || 'nothing yet'}.`,
      `${asleep} asleep, ${working} at work, ${Math.max(0, people - asleep - working)} about their own business.`,
      `Morale in the valley is ${moraleWord(s.settlement.morale)}.`,
    ];
    return lines[this.fallbackTurn % lines.length];
  }

  /**
   * Choose what to show and rewrite the lines.
   * @param {number} now Real seconds.
   * @returns {void}
   */
  refresh(now) {
    this.queue = this.queue.filter((u) => now - u.at <= STALE_AFTER);
    // A pressing headline (priority 3 and up) pre-empts after a short hold.
    const pressing = now - this.shownAt >= 3 && this.queue.some((u) => u.priority >= 3 && (!this.current || u.priority > this.current.priority));
    const expired = pressing || now - this.shownAt >= SHOW_FOR;
    if (expired) {
      if (this.queue.length) {
        this.queue.sort((p, q) => q.priority - p.priority || p.at - q.at);
        this.current = this.queue.shift();
      } else {
        this.current = null;
        this.fallbackTurn += 1;
      }
      this.shownAt = now;
    }
    const text = this.current ? this.current.text : this.fallback();
    if (text !== this.lastText) {
      this.lastText = text;
      this.text.textContent = text;
      this.freshUntil = now + FRESH_FOR;
    }
    this.node.classList.toggle('is-fresh', now < this.freshUntil);

    const s = this.society;
    const parts = [s.log.stamp(s.elapsed), `${s.agents.length} people`];
    const stock = stockLine(s.settlement.stock); if (stock) parts.push(stock);
    parts.push(`morale ${moraleWord(s.settlement.morale)}`);
    const herds = herdLine(this.deps.fauna ? this.deps.fauna() : null); if (herds) parts.push(herds);
    const viewers = this.deps.viewers ? this.deps.viewers() : 0; if (viewers > 0) parts.push(`${viewers} watching`);
    const fest = festivalLine(s, s.phase); if (fest) parts.splice(2, 0, fest);
    const song = this.deps.music ? this.deps.music() : ''; if (song) parts.push(`♪ ${song}`);
    const guests = this.deps.guests ? this.deps.guests() : 0; if (guests > 0) parts.splice(2, 0, `${guests} guests in`);
    const stats = parts.join(' · ');
    if (stats !== this.lastStats) { this.lastStats = stats; this.stats.textContent = stats; }
  }

  /** Remove the strip. @returns {void} */
  dispose() {
    this.node.remove();
    this.queue = [];
  }
}
