/**
 * @file The Voice and Mic buttons under the talk box.
 *
 * Voice reads every reply and every new thought of the selected inhabitant
 * aloud through {@link Speaker}; Mic records the Leader through
 * {@link Listener} and drops the transcript into the input for them to send.
 * Both are lazy and opt-in — nothing downloads until a click, and the click
 * is the gesture that unlocks audio — and each hides itself when the browser
 * cannot do it. Real buttons with `aria-pressed`, so the keyboard works.
 *
 * @module ui/voiceControls
 */

import { el } from './dom.js';
import { Speaker, STATUS } from '../voice/speak.js';
import { Listener } from '../voice/listen.js';

/**
 * A toggle button.
 * @param {string} label Text.
 * @param {string} title Tooltip.
 * @returns {HTMLButtonElement} The button.
 */
function toggleButton(label, title) {
  const button = el('button', 'talk-voice-btn', label);
  button.type = 'button';
  button.title = title;
  button.setAttribute('aria-pressed', 'false');
  return button;
}

export class VoiceControls {
  /**
   * @param {HTMLElement} mountEl Element to mount into.
   * @param {Object} [hooks] { onTranscript(text), speaker?: Speaker, listener?: Listener, env?: Object }.
   *   `speaker` and `listener` are for tests; `env` is what `Listener.supported` inspects.
   */
  constructor(mountEl, hooks = {}) {
    this.hooks = hooks;
    this.on = false;
    this.canType = true;
    this.speaker = hooks.speaker || new Speaker();
    this.listener = hooks.listener || new Listener();
    this.node = el('div', 'talk-voice');
    this.voiceButton = toggleButton('Voice', 'Read their replies and thoughts aloud (fetches a small model once)');
    this.micButton = toggleButton('Mic', 'Speak instead of typing (fetches a small model once)');
    this.note = el('span', 'talk-voice-status', '');
    this.note.setAttribute('aria-live', 'polite');
    this.node.append(this.voiceButton, this.micButton, this.note);
    this.voiceButton.addEventListener('click', () => { this.toggleVoice(); });
    this.micButton.addEventListener('click', () => { this.toggleMic(); });
    this.speaker.onStatus = () => this.sync();
    this.listener.onStatus = () => this.sync();
    this.sync();
    mountEl.append(this.node);
  }

  /**
   * Turn speech on, loading it the first time, or off.
   * @returns {Promise<boolean>} Whether voice is on afterwards.
   */
  async toggleVoice() {
    if (this.on) {
      this.on = false;
      this.speaker.disable();
      this.sync();
      return false;
    }
    this.on = true;
    this.sync();
    const ok = await this.speaker.enable();
    if (!ok) this.on = false;
    this.sync();
    return this.on;
  }

  /**
   * Start listening, or stop and hand the transcript over.
   * @returns {Promise<string>} The transcript when one landed, else ''.
   */
  async toggleMic() {
    if (this.listener.listening) {
      const text = await this.listener.stop();
      this.sync();
      if (text && this.hooks.onTranscript) this.hooks.onTranscript(text);
      return text;
    }
    if (this.listener.busy) return '';
    if (this.listener.status !== STATUS.READY) {
      const ok = await this.listener.enable();
      this.sync();
      if (!ok) return '';
    }
    await this.listener.start();
    this.sync();
    return '';
  }

  /**
   * Speak for a persona when voice is on.
   * @param {string} text Words.
   * @param {?{id: string, pronouns?: string}} persona Who speaks.
   * @returns {boolean} Whether it was queued.
   */
  speak(text, persona) {
    return this.on ? this.speaker.say(text, persona) : false;
  }

  /** Drop anything waiting to be said. @returns {void} */
  cancel() {
    this.speaker.cancel();
  }

  /**
   * Show or hide the Mic with the input it feeds.
   * @param {boolean} can Whether typing is possible right now.
   * @returns {void}
   */
  setCanType(can) {
    this.canType = Boolean(can);
    this.sync();
  }

  /** Redraw the buttons and the status line from the engines' state. @returns {void} */
  sync() {
    const s = this.speaker.status;
    const l = this.listener;
    if (s === STATUS.UNAVAILABLE) this.on = false;
    this.voiceButton.hidden = s === STATUS.UNAVAILABLE;
    this.voiceButton.setAttribute('aria-pressed', this.on ? 'true' : 'false');
    this.voiceButton.textContent = this.on && s === STATUS.LOADING ? 'Voice…' : 'Voice';
    this.micButton.hidden = l.status === STATUS.UNAVAILABLE || !this.canType || !Listener.supported(this.hooks.env);
    this.micButton.setAttribute('aria-pressed', l.listening ? 'true' : 'false');
    this.micButton.classList.toggle('is-listening', l.listening);
    this.micButton.disabled = l.busy || l.status === STATUS.LOADING;
    this.micButton.textContent = l.listening ? 'Stop' : l.busy || l.status === STATUS.LOADING ? 'Mic…' : 'Mic';
    this.note.textContent = this.noteText();
    this.node.hidden = this.voiceButton.hidden && this.micButton.hidden;
  }

  /** @returns {string} The one line under the buttons. */
  noteText() {
    const l = this.listener;
    if (l.listening) return 'Listening… press Stop when you are done.';
    if (l.busy) return 'Transcribing…';
    if (l.status === STATUS.LOADING) return l.detail || 'Loading ears…';
    if (this.on) return this.speaker.detail || 'Voice on';
    return '';
  }

  /** Tear down. @returns {void} */
  dispose() {
    this.speaker.dispose();
    this.listener.dispose();
    this.node.remove();
  }
}
