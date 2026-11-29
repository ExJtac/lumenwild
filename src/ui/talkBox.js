/**
 * @file A small conversation box for one inhabitant at a time.
 *
 * An input, a Send button and the last few turns between the Leader and this
 * person. Mounts inside the Life panel under "Now". Enter sends; the box locks
 * while a reply is in flight and unlocks whatever comes back, because
 * `talkTo` always answers. Under the form sit the Voice and Mic buttons
 * (`voiceControls.js`): with Voice on, every reply and every thought handed to
 * `speakThought` is read aloud in their own voice; Mic dictates into the input.
 *
 * @module ui/talkBox
 */

import { el } from './dom.js';
import { talkTo, historyOf, HISTORY_LIMIT } from '../systems/talk.js';
import { VoiceControls } from './voiceControls.js';

export class TalkBox {
  /**
   * @param {HTMLElement} mountEl Element to mount into.
   * @param {import('../agents/society.js').Society} society The population.
   * @param {Object} [hooks] { context(): {matter, objectives}, onReply(agent, result),
   *   send(agent, text, extra): a replacement for `talkTo` that returns undefined to decline,
   *   locked(): a reason the box is closed, or '',
   *   voice: options passed to `VoiceControls` (test injection) }.
   */
  constructor(mountEl, society, hooks = {}) {
    this.society = society;
    this.hooks = hooks;
    this.agent = null;
    this.inFlight = false;
    this.signature = '';
    this.lockText = '';

    this.node = el('div', 'talk');
    this.node.append(el('h3', 'life-h', 'Talk to them'));
    this.lines = el('ol', 'talk-lines');
    this.form = el('form', 'talk-form');
    this.input = el('input', 'talk-input');
    this.input.type = 'text';
    this.input.maxLength = 300;
    this.input.autocomplete = 'off';
    this.input.setAttribute('aria-label', 'Say something');
    this.send = el('button', 'talk-send', 'Send');
    this.send.type = 'submit';
    this.form.append(this.input, this.send);
    this.form.addEventListener('submit', (e) => { e.preventDefault(); this.submit(); });
    this.node.append(this.lines, this.form);
    this.voice = new VoiceControls(this.node, { ...(hooks.voice || {}), onTranscript: (text) => this.takeTranscript(text) });
    this.lock = el('p', 'talk-lock', '');
    this.lock.hidden = true;
    this.node.append(this.lock);
    mountEl.append(this.node);
  }

  /**
   * Point the box at one inhabitant. Whatever the last one was saying stops.
   * @param {import('../agents/agent.js').Agent|null} agent The inhabitant, or null to clear.
   * @returns {void}
   */
  setAgent(agent) {
    this.agent = agent || null;
    this.signature = '';
    this.input.value = '';
    this.input.placeholder = agent ? `Say something to ${agent.name.split(' ')[0]}…` : '';
    this.voice.cancel();
    this.setBusy(false);
    this.refresh();
  }

  /**
   * Lock or unlock the controls.
   * @param {boolean} busy Whether a reply is in flight.
   * @returns {void}
   */
  setBusy(busy) {
    this.inFlight = busy;
    this.input.disabled = busy;
    this.send.disabled = busy;
    this.send.textContent = busy ? '…' : 'Send';
    this.node.classList.toggle('is-busy', busy);
  }

  /**
   * Send what is typed.
   * @returns {Promise<void>} Resolves when the reply has landed.
   */
  async submit() {
    const agent = this.agent;
    const text = this.input.value.trim();
    if (!agent || !text || this.inFlight) return;
    this.input.value = '';
    this.setBusy(true);
    this.refresh();
    const extra = this.hooks.context ? this.hooks.context() : {};
    // A custom sender (the wire to a hosted world) answers, or declines with undefined.
    const viaHook = this.hooks.send ? await this.hooks.send(agent, text, extra) : undefined;
    const result = viaHook === undefined ? await talkTo(agent, text, this.society, extra) : viaHook;
    if (this.agent === agent) this.setBusy(false);
    this.refresh();
    if (result && this.agent === agent && typeof result.reply === 'string') this.voice.speak(result.reply, agent.persona);
    if (result && this.hooks.onReply) this.hooks.onReply(agent, result);
  }

  /**
   * Read one of their thoughts aloud, when Voice is on and someone is selected.
   * Call with each new mind thought of the selected inhabitant.
   * @param {string} text The thought.
   * @returns {boolean} Whether it was queued.
   */
  speakThought(text) {
    if (!this.agent || !text) return false;
    return this.voice.speak(text, this.agent.persona);
  }

  /**
   * Put a dictated line into the input, after anything already typed.
   * @param {string} text The transcript.
   * @returns {void}
   */
  takeTranscript(text) {
    const prior = this.input.value.trim();
    this.input.value = (prior ? `${prior} ${text}` : text).slice(0, this.input.maxLength || 300);
    try { this.input.focus(); } catch { /* not focusable here */ }
  }

  /**
   * Redraw the transcript when it has changed.
   * @returns {void}
   */
  refresh() {
    const agent = this.agent;
    const lockText = this.hooks.locked ? String(this.hooks.locked() || '') : '';
    if (lockText !== this.lockText) {
      this.lockText = lockText;
      this.form.hidden = Boolean(lockText);
      this.lock.hidden = !lockText;
      this.lock.textContent = lockText;
      this.voice.setCanType(!lockText);
    }
    if (!agent) { this.lines.textContent = ''; this.signature = ''; return; }
    const history = historyOf(agent).slice(-HISTORY_LIMIT);
    const signature = `${history.length}:${history.length ? history[history.length - 1].text : ''}:${this.inFlight}`;
    if (signature === this.signature) return;
    this.signature = signature;
    this.lines.textContent = '';
    if (!history.length) this.lines.append(el('li', 'talk-empty', 'Nothing said between you yet.'));
    for (const turn of history) {
      const li = el('li', `talk-line is-${turn.who}`);
      li.append(el('span', 'talk-who', turn.who === 'leader' ? 'You' : agent.name.split(' ')[0]), el('span', 'talk-text', turn.text));
      this.lines.append(li);
    }
    if (this.inFlight) this.lines.append(el('li', 'talk-line is-them is-pending', `${agent.name.split(' ')[0]} is thinking…`));
  }

  /** Remove the box and silence the voices. @returns {void} */
  dispose() {
    this.voice.dispose();
    this.node.remove();
    this.agent = null;
  }
}
