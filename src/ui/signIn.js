/**
 * @file The sign-in bar for the living world: who you are, how many are
 * watching, a username to claim, a code to enter. Guests watch everything;
 * the bar only ever gates talking and leading.
 * @module ui/signIn
 */

import { el } from './dom.js';
import { makeFloating } from './float.js';

export class SignIn {
  /**
   * @param {HTMLElement} root Where to mount.
   * @param {import('../net/session.js').Session} session Who you are.
   * @param {Object} [hooks] { onChange(session) }.
   */
  constructor(root, session, hooks = {}) {
    this.session = session;
    this.hooks = hooks;
    this.viewers = 0;
    this.busy = false;

    this.node = el('section', 'signin');
    this.node.setAttribute('aria-label', 'Sign in');
    this.who = el('span', 'signin-who', '');
    this.count = el('span', 'signin-count', '');
    this.toggle = el('button', 'signin-toggle', 'Sign in');
    this.toggle.type = 'button';
    this.toggle.addEventListener('click', () => { this.form.hidden = !this.form.hidden; if (!this.form.hidden) this.input.focus(); });
    const head = el('div', 'signin-head');
    head.append(this.who, this.count, this.toggle);

    this.form = el('form', 'signin-form');
    this.form.hidden = true;
    this.input = el('input', 'signin-input');
    this.input.type = 'text';
    this.input.autocomplete = 'off';
    this.input.maxLength = 24;
    this.submit = el('button', 'signin-submit', 'Go');
    this.submit.type = 'submit';
    this.note = el('p', 'signin-note', '');
    this.out = el('button', 'signin-out', 'Sign out');
    this.out.type = 'button';
    this.out.addEventListener('click', () => { session.signOut(); this.form.hidden = true; });
    // The Leader mints member codes here, for the lives and the community.
    this.mint = el('button', 'signin-out signin-mint', 'Mint 5 codes');
    this.mint.type = 'button';
    this.mint.addEventListener('click', () => this.mintCodes());
    this.codes = el('textarea', 'signin-codes');
    this.codes.readOnly = true;
    this.codes.rows = 5;
    this.codes.hidden = true;
    // The Leader's ticker: one line that scrolls along the stream until changed.
    this.tickerInput = el('input', 'signin-input signin-ticker');
    this.tickerInput.type = 'text'; this.tickerInput.maxLength = 240; this.tickerInput.placeholder = 'Ticker line for the stream';
    this.tickerSet = el('button', 'signin-out signin-mint', 'Set ticker');
    this.tickerSet.type = 'button';
    this.tickerSet.addEventListener('click', () => this.setTicker());
    this.form.append(this.input, this.submit, this.note, this.mint, this.codes, this.tickerInput, this.tickerSet, this.out);
    this.form.addEventListener('submit', (e) => { e.preventDefault(); this.go(); });

    this.node.append(head, this.form);
    root.append(this.node);
    // The head is the grip: drag the bar anywhere, minimise it to a line.
    this.floating = makeFloating(this.node, { key: 'signin', handle: head });
    session.listeners.push(() => this.render());
    this.render();
  }

  /**
   * Claim a name, or redeem a code once a name is held.
   * @returns {Promise<void>} Resolves when the host answered.
   */
  async go() {
    const value = this.input.value.trim();
    if (!value || this.busy) return;
    this.busy = true; this.submit.disabled = true;
    const result = this.session.signedIn ? await this.session.join(value) : await this.session.register(value);
    this.busy = false; this.submit.disabled = false;
    this.note.textContent = result.ok ? '' : result.error;
    this.note.classList.toggle('is-error', !result.ok);
    if (result.ok) { this.input.value = ''; if (this.session.member) this.form.hidden = true; }
    if (this.hooks.onChange) this.hooks.onChange(this.session);
  }

  /**
   * Ask the host for five single-use member codes and show them to copy.
   * @returns {Promise<void>} Resolves when shown.
   */
  async mintCodes() {
    if (this.busy) return;
    this.busy = true; this.mint.disabled = true;
    const out = await this.session.request('POST', '/api/act', { type: 'codes', count: 5 });
    this.busy = false; this.mint.disabled = false;
    if (out.status === 200 && Array.isArray(out.body.codes)) { this.codes.value = out.body.codes.join('\n'); this.codes.hidden = false; this.note.textContent = 'Each code seats one member. Hand them out in the lives.'; }
    else { this.note.textContent = out.body.error || 'Could not mint codes.'; this.note.classList.add('is-error'); }
  }

  /**
   * Show how many are watching.
   * @param {number} n Viewers on the stream.
   * @returns {void}
   */
  setViewers(n) {
    if (n === this.viewers) return;
    this.viewers = n;
    this.count.textContent = n > 0 ? `${n} watching` : '';
  }

  /** Redraw for the current standing. @returns {void} */
  render() {
    const s = this.session;
    this.who.textContent = s.signedIn ? `${s.name} · ${s.standing}` : 'Watching as a guest';
    this.node.dataset.standing = s.standing;
    this.toggle.textContent = s.signedIn ? (s.member ? 'Account' : 'Enter code') : 'Sign in';
    this.input.placeholder = s.signedIn ? 'Access code' : 'Choose a username';
    this.input.hidden = s.member;
    this.submit.hidden = s.member;
    this.out.hidden = !s.signedIn;
    this.mint.hidden = !s.owner;
    this.tickerInput.hidden = !s.owner; this.tickerSet.hidden = !s.owner;
    if (!s.owner) this.codes.hidden = true;
    this.note.textContent = s.member ? (s.owner ? 'You hold the Leader’s seat.' : 'You can talk to them and ask the hall.') : s.signedIn ? 'A code from the members lives or Club Vatra makes you a member.' : 'A name lets you enter a code later. Watching needs nothing.';
    this.note.classList.remove('is-error');
  }

  /** Send the ticker line to the host; an empty line clears it. @returns {Promise<void>} Done. */
  async setTicker() {
    if (this.busy) return;
    this.busy = true; this.tickerSet.disabled = true;
    const out = await this.session.request('POST', '/api/act', { type: 'ticker', text: this.tickerInput.value.trim() });
    this.busy = false; this.tickerSet.disabled = false;
    this.note.textContent = out && out.ok ? (out.text ? 'The ticker is set.' : 'The ticker is cleared.') : 'Could not set the ticker.';
    this.note.classList.toggle('is-error', !(out && out.ok));
  }

  /** Remove the bar. @returns {void} */
  dispose() { this.node.remove(); }
}
