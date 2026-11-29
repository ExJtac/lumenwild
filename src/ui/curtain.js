/**
 * @file The curtain: one key, one button, and every card leaves the valley
 * alone. `H` (or the eye button, bottom left) hides the roster, the HUD
 * columns, the map, the sign-in bar and every open panel; the same again
 * brings them all back exactly as they were. The clock and the crosshair stay.
 * @module ui/curtain
 */

import { el } from './dom.js';

/** Body class while the cards are hidden. @type {string} */
export const HIDDEN_CLASS = 'ui-hidden';

/**
 * Install the curtain.
 * @param {HTMLElement} root Where the button mounts.
 * @returns {{toggle: Function, hidden: Function, dispose: Function}} Handle.
 */
export function installCurtain(root) {
  const button = el('button', 'curtain-btn', '👁');
  button.type = 'button';
  const body = document.body;

  /** Say what the button does next. @returns {void} */
  const label = () => {
    const on = body.classList.contains(HIDDEN_CLASS);
    button.title = on ? 'Show the panels (H)' : 'Hide every panel and just watch (H)';
    button.setAttribute('aria-pressed', on ? 'true' : 'false');
  };
  /** Drop or lift the curtain. @param {boolean} [on] Force a state. @returns {void} */
  const toggle = (on = !body.classList.contains(HIDDEN_CLASS)) => { body.classList.toggle(HIDDEN_CLASS, on); label(); };
  const onKey = (e) => {
    const t = e.target;
    if (e.code !== 'KeyH' || e.repeat || e.ctrlKey || e.metaKey || e.altKey) return;
    if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable)) return;
    toggle();
  };

  button.addEventListener('click', () => toggle());
  window.addEventListener('keydown', onKey);
  root.append(button);
  label();

  return {
    toggle,
    /** @returns {boolean} Whether the curtain is down. */
    hidden: () => body.classList.contains(HIDDEN_CLASS),
    /** Remove the button and the key. @returns {void} */
    dispose() { window.removeEventListener('keydown', onKey); button.remove(); body.classList.remove(HIDDEN_CLASS); },
  };
}
