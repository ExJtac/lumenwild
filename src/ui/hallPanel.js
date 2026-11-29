/**
 * @file The town hall panel: call the meeting, ask, hear everyone.
 *
 * Opening the panel summons everyone to the council hall; the status line
 * counts them in as they arrive. One question at a time goes through the
 * `TownHall`, and every answer is listed under the speaker's name in their
 * accent colour. Closing the panel lets the meeting break up.
 *
 * @module ui/hallPanel
 */

import gsap from 'gsap';
import { el } from './dom.js';
import { makeFloating } from './float.js';

/**
 * CSS colour from a persona palette entry.
 * @param {number} hex Packed 0xRRGGBB.
 * @returns {string} `#rrggbb`.
 */
const css = (hex) => `#${hex.toString(16).padStart(6, '0')}`;

export class HallPanel {
  /**
   * @param {HTMLElement} root Container to mount into.
   * @param {import('../council/townhall.js').TownHall} townhall The meeting.
   * @param {import('../agents/society.js').Society} society The population.
   * @param {Object} [hooks] { onPerson(id) }.
   */
  constructor(root, townhall, society, hooks = {}) {
    this.townhall = townhall;
    this.society = society;
    this.hooks = hooks;
    this.inFlight = false;

    this.node = el('section', 'hall');
    this.node.hidden = true;
    this.node.setAttribute('role', 'dialog');
    this.node.setAttribute('aria-label', 'Town hall');

    const head = el('header', 'hall-head');
    head.append(el('p', 'hall-eyebrow', 'Town hall'), el('h2', 'hall-title', 'Call meeting'));
    this.status = el('p', 'hall-status', '');
    this.close = el('button', 'hall-close', '×');
    this.close.type = 'button';
    this.close.title = 'End the meeting';
    this.close.addEventListener('click', () => this.hide());
    head.append(this.status, this.close);

    this.form = el('form', 'hall-form');
    this.input = el('input', 'hall-input');
    this.input.type = 'text';
    this.input.maxLength = 220;
    this.input.autocomplete = 'off';
    this.input.placeholder = 'Ask the settlement…';
    this.input.setAttribute('aria-label', 'Your question');
    this.ask = el('button', 'hall-ask', 'Ask');
    this.ask.type = 'submit';
    this.form.append(this.input, this.ask);
    this.form.addEventListener('submit', (e) => { e.preventDefault(); this.submit(); });

    this.question = el('p', 'hall-question', '');
    this.question.hidden = true;
    this.replies = el('ol', 'hall-replies');

    this.node.append(head, this.form, this.question, this.replies);
    root.append(this.node);
    this.floating = makeFloating(this.node, { key: 'hall', title: 'The hall' });
  }

  /**
   * Open the panel and summon everyone.
   * @returns {void}
   */
  show() {
    this.townhall.summon();
    this.node.hidden = false;
    this.refresh();
    if (typeof matchMedia === 'function' && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
      gsap.fromTo(this.node, { y: 18, opacity: 0 }, { y: 0, opacity: 1, duration: 0.4, ease: 'power2.out' });
    }
    if (typeof this.input.focus === 'function') this.input.focus();
  }

  /**
   * Close the panel and let the meeting break up.
   * @returns {void}
   */
  hide() {
    if (this.node.hidden) return;
    this.node.hidden = true;
    this.townhall.dismiss();
  }

  /**
   * Hide the panel but leave the summons standing, for when another panel
   * takes the same berth. `show()` brings it back and renews the deadline.
   * @returns {void}
   */
  conceal() {
    this.node.hidden = true;
  }

  /** @returns {boolean} Whether the panel is on screen. */
  get visible() {
    return !this.node.hidden;
  }

  /**
   * Lock or unlock the question form.
   * @param {boolean} busy Whether a question is in flight.
   * @returns {void}
   */
  setBusy(busy) {
    this.inFlight = busy;
    this.input.disabled = busy;
    this.ask.disabled = busy;
    this.ask.textContent = busy ? '…' : 'Ask';
  }

  /**
   * Put the typed question to everyone and list the answers.
   * @returns {Promise<void>} Resolves when the answers have landed.
   */
  async submit() {
    const text = this.input.value.trim();
    if (!text || this.inFlight) return;
    this.input.value = '';
    this.setBusy(true);
    this.question.hidden = false;
    this.question.textContent = `You asked: “${text}”`;
    this.replies.textContent = '';
    this.replies.append(el('li', 'hall-pending', 'They are thinking…'));
    if (!this.townhall.active) this.townhall.summon();
    const lines = await this.townhall.ask(text);
    this.setBusy(false);
    this.renderReplies(lines || {});
  }

  /**
   * List one line per speaker, named and coloured.
   * @param {Object<string, string>} lines Speaker id to line.
   * @returns {void}
   */
  renderReplies(lines) {
    this.replies.textContent = '';
    for (const agent of this.society.agents) {
      const line = lines[agent.id];
      if (!line) continue;
      const li = el('li', 'hall-reply');
      li.style.setProperty('--accent', css(agent.persona.palette[1]));
      const who = el('button', 'hall-who', agent.name);
      who.type = 'button';
      who.addEventListener('click', () => this.hooks.onPerson && this.hooks.onPerson(agent.id));
      li.append(who, el('span', 'hall-line', line));
      this.replies.append(li);
    }
    if (!this.replies.childElementCount) this.replies.append(el('li', 'hall-pending', 'Nobody answered.'));
  }

  /**
   * Update the arrival count. Cheap; safe to call several times a second.
   * @returns {void}
   */
  refresh() {
    if (this.node.hidden) return;
    const total = this.society.agents.length;
    const here = this.townhall.present();
    const left = this.society.summons ? Math.max(0, Math.round(this.society.summons.until - this.society.elapsed)) : 0;
    this.status.textContent = this.townhall.active
      ? `${here} of ${total} at the hall · summons stands ${left}s`
      : `The meeting has broken up. ${here} still at the hall.`;
  }

  /** Remove the panel. @returns {void} */
  dispose() {
    gsap.killTweensOf(this.node);
    this.node.remove();
  }
}
