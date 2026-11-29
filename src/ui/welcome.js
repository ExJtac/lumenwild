/**
 * @file The first-visit card: a newcomer must understand what they are
 * looking at in ten seconds. Shown once (remembered in localStorage) and
 * again from a small "?" button. Live facts come from `/api/world` when a
 * world is hosted; without one the card still explains the valley.
 * @module ui/welcome
 */

import { el } from './dom.js';

/** Storage flag for "has seen the card". @type {string} */
const KEY = 'lumenwild.welcomed';

/**
 * The time of day a phase reads as.
 * @param {number} phase 0 midnight, 0.5 noon.
 * @returns {string} A word.
 */
export function timeOfDay(phase) {
  const p = ((Number(phase) || 0) % 1 + 1) % 1;
  if (p < 0.2) return 'the small hours';
  if (p < 0.3) return 'dawn';
  if (p < 0.45) return 'morning';
  if (p < 0.55) return 'midday';
  if (p < 0.7) return 'afternoon';
  if (p < 0.8) return 'dusk';
  return 'night';
}

/** @returns {boolean} Whether the card was dismissed before. */
function seen() { try { return localStorage.getItem(KEY) === '1'; } catch { return false; } }
/** Remember the dismissal. @returns {void} */
function markSeen() { try { localStorage.setItem(KEY, '1'); } catch { /* private mode */ } }

export class Welcome {
  /**
   * @param {HTMLElement} root Where to mount.
   * @param {Object} [hooks] { fetchImpl?, base?, onDismiss? }.
   */
  constructor(root, hooks = {}) {
    this.hooks = hooks;
    this.node = el('section', 'welcome');
    this.node.hidden = true;
    this.node.setAttribute('role', 'dialog');
    this.node.setAttribute('aria-modal', 'true');
    this.node.setAttribute('aria-label', 'What this is');
    this.card = el('div', 'welcome-card');
    this.card.append(
      el('h1', 'welcome-title', 'Lumenwild'),
      el('p', 'welcome-lead', 'Eighteen people with minds of their own live in this valley. They build, eat, argue, hold council, fall in and out of love and sleep — at their own pace: a day of theirs is three real hours. Nobody scripts them, and they do not know you are watching.'),
    );
    this.facts = el('p', 'welcome-facts', '');
    this.card.append(this.facts);
    const how = el('ul', 'welcome-how');
    for (const line of [
      'Click anyone to open their Life: needs, feelings, thoughts, who they like, what they built. Tab cycles through them; the roster on the left lists everyone.',
      'The chronicle is every event as it happens. Council, Envelope, Assembly and Decisions show how they govern themselves and what each decision led to.',
      'Talking to them and asking the town hall need an access code from Danks — members lives and the Club Vatra community. The top-right bar is where a name and a code go. Watching needs nothing.',
    ]) how.append(el('li', '', line));
    this.card.append(how);
    this.watch = el('button', 'welcome-watch', 'Watch');
    this.watch.type = 'button';
    this.watch.addEventListener('click', () => this.dismiss());
    this.card.append(this.watch);
    this.node.append(this.card);
    this.help = el('button', 'welcome-help', '?');
    this.help.type = 'button';
    this.help.title = 'What is this?';
    this.help.setAttribute('aria-label', 'What is this?');
    this.help.addEventListener('click', () => this.show());
    root.append(this.node, this.help);
    this.onKey = (e) => { if (e.key === 'Escape' && !this.node.hidden) this.dismiss(); };
    document.addEventListener('keydown', this.onKey);
    if (!seen()) this.show();
  }

  /** @returns {boolean} Whether the card is open. */
  get visible() { return !this.node.hidden; }

  /** Open the card and refresh the live facts. @returns {void} */
  show() {
    this.node.hidden = false;
    this.facts.textContent = 'Reaching the valley…';
    this.refresh();
    try { this.watch.focus(); } catch { /* not focusable here */ }
  }

  /** Close the card and remember it. @returns {void} */
  dismiss() {
    this.node.hidden = true;
    markSeen();
    if (this.hooks.onDismiss) this.hooks.onDismiss();
  }

  /**
   * Fetch `/api/world` and write the live line. Never throws.
   * @returns {Promise<void>} Resolves when written.
   */
  async refresh() {
    const doFetch = this.hooks.fetchImpl || (typeof fetch === 'function' ? fetch : null);
    const base = this.hooks.base !== undefined ? this.hooks.base : (document.documentElement && document.documentElement.dataset ? document.documentElement.dataset.apiBase || '' : '');
    if (!doFetch) { this.facts.textContent = 'A private valley, running in this tab.'; return; }
    try {
      const res = await doFetch(`${base}/api/world`);
      const w = await res.json();
      if (!w || !w.hosted) { this.facts.textContent = 'A private valley, running in this tab.'; return; }
      const watching = w.viewers === 1 ? 'you are the only one watching' : `${w.viewers} watching`;
      this.facts.textContent = `Live now: day ${w.day}, ${w.population} people, ${timeOfDay(w.phase)} in the valley, ${watching}. It has run since ${new Date(w.upSince).toLocaleDateString()} and never resets.`;
    } catch {
      this.facts.textContent = 'The valley is out of reach right now; what you see is a local copy.';
    }
  }

  /** Remove the card and the button. @returns {void} */
  dispose() {
    document.removeEventListener('keydown', this.onKey);
    this.node.remove();
    this.help.remove();
  }
}
