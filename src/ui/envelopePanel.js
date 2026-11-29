/**
 * @file The envelope panel: the Leader's inbox, beside the roster.
 *
 * Open proposals newest first, each with who asked, what, whether it is major,
 * how long it has waited, and Approve / Decline. Below them the last dozen
 * settled matters and who settled them, and the objectives in force. Built
 * once; refresh() patches ages in place, adds and removes rows as items open
 * and settle, and rebuilds the settled and objective lists only when their
 * membership changes.
 *
 * @module ui/envelopePanel
 */

import { el } from './dom.js';
import { makeFloating } from './float.js';
import { STATUS } from '../council/envelope.js';
import { TIME_SCALE } from '../core/constants.js';

/**
 * A short badge string for a count.
 * @param {number} n Open items.
 * @returns {string} '' for none, '9+' past nine, else the number.
 */
export const badgeCount = (n) => (n > 9 ? '9+' : n > 0 ? String(n) : '');

/**
 * An in-game age as the real time it has been, the way a viewer feels it.
 * @param {number} seconds In-game seconds.
 * @returns {string} e.g. "12 min", "3h", "2d".
 */
export const ageLabel = (seconds) => {
  const mins = Math.max(0, Math.round(seconds / TIME_SCALE / 60));
  if (mins < 60) return `${mins} min`;
  if (mins < 1440) return `${Math.floor(mins / 60)}h`;
  return `${Math.floor(mins / 1440)}d`;
};

/**
 * CSS colour from a persona palette entry.
 * @param {number} rgb Packed 0xRRGGBB.
 * @returns {string} "#rrggbb".
 */
const hex = (rgb) => `#${(rgb >>> 0).toString(16).padStart(6, '0')}`;

export class EnvelopePanel {
  /**
   * @param {HTMLElement} root Container to mount into.
   * @param {import('../council/envelope.js').Envelope} envelope The inbox.
   * @param {import('../agents/society.js').Society} society The population.
   * @param {Object} [hooks] Callbacks: { onDecide(item), onPerson(id) }.
   */
  constructor(root, envelope, society, hooks) {
    this.envelope = envelope;
    this.society = society;
    this.hooks = hooks || {};
    /** @type {Map<string, {row: HTMLElement, age: HTMLElement}>} */
    this.rows = new Map();
    this.settledKey = '';
    this.objectiveKey = '';
    this.chiefName = '';

    this.node = el('section', 'envelope');
    this.node.hidden = true;
    this.node.setAttribute('role', 'dialog');
    this.node.setAttribute('aria-label', 'The envelope');

    const head = el('header', 'envelope-head');
    head.append(el('h2', 'envelope-title', 'The envelope'));
    this.chief = el('p', 'envelope-chief', '');
    this.close = el('button', 'envelope-close', '×');
    this.close.type = 'button';
    this.close.title = 'Close';
    this.close.addEventListener('click', () => this.hide());
    head.append(this.chief, this.close);

    this.openBox = el('section', 'envelope-open');
    this.openHead = el('h3', 'envelope-h', 'Waiting on you');
    this.list = el('ol', 'envelope-list');
    this.empty = el('p', 'envelope-empty', 'Nothing waits. They are getting on with it.');
    this.openBox.append(this.openHead, this.list, this.empty);

    this.goalBox = el('section', 'envelope-goals');
    this.goalBox.append(el('h3', 'envelope-h', 'In force'));
    this.goals = el('ul', 'envelope-list');
    this.goalBox.append(this.goals);

    this.settledBox = el('section', 'envelope-settled');
    this.settledBox.append(el('h3', 'envelope-h', 'Settled'));
    this.settledList = el('ul', 'envelope-list');
    this.settledBox.append(this.settledList);

    this.node.append(head, this.openBox, this.goalBox, this.settledBox);
    root.append(this.node);
    this.floating = makeFloating(this.node, { key: 'envelope', title: 'The envelope' });
  }

  /** Open the panel. @returns {void} */
  show() {
    this.node.hidden = false;
    this.refresh();
  }

  /** Close the panel. @returns {void} */
  hide() {
    this.node.hidden = true;
  }

  /** @returns {boolean} Whether the panel is on screen. */
  get visible() {
    return !this.node.hidden;
  }

  /**
   * Patch what changed since the last refresh.
   * @returns {void}
   */
  refresh() {
    if (this.node.hidden) return;
    const chief = this.envelope.chiefOfStaff;
    const chiefName = chief ? `${chief.name} holds the chief-of-staff seat` : 'No chief of staff';
    if (chiefName !== this.chiefName) { this.chiefName = chiefName; this.chief.textContent = chiefName; }

    const open = this.envelope.open;
    const now = this.envelope.now;
    const live = new Set();
    for (const item of open) live.add(item.id);
    for (const [id, slot] of this.rows) if (!live.has(id)) { slot.row.remove(); this.rows.delete(id); }
    // Newest first: items arrive in id order, so anything unseen goes on top.
    for (let i = open.length - 1; i >= 0; i -= 1) {
      const item = open[i];
      let slot = this.rows.get(item.id);
      if (!slot) { slot = this.buildRow(item); this.rows.set(item.id, slot); this.list.prepend(slot.row); }
      slot.age.textContent = ageLabel(now - item.at);
    }
    this.openHead.textContent = open.length ? `Waiting on you · ${open.length}` : 'Waiting on you';
    this.empty.hidden = open.length > 0;

    const goals = this.envelope.objectives();
    const goalKey = goals.map((o) => o.id).join(',');
    if (goalKey !== this.objectiveKey) { this.objectiveKey = goalKey; this.renderGoals(goals); }

    const settled = this.envelope.settled;
    const settledKey = settled.map((i) => `${i.id}:${i.status}`).join(',');
    if (settledKey !== this.settledKey) { this.settledKey = settledKey; this.renderSettled(settled); }
  }

  /**
   * One open item with its buttons.
   * @param {Object} item Envelope item.
   * @returns {{row: HTMLElement, age: HTMLElement}} The row and its volatile age node.
   */
  buildRow(item) {
    const who = this.society.byId(item.from);
    const row = el('li', `envelope-item${item.major ? ' is-major' : ''}`);
    row.style.setProperty('--accent', who ? hex(who.persona.palette[1]) : '#63e8ff');

    const line = el('div', 'envelope-line');
    const name = el('button', 'envelope-who', who ? who.name : item.from);
    name.type = 'button';
    name.addEventListener('click', () => this.hooks.onPerson && this.hooks.onPerson(item.from));
    line.append(name);
    if (item.major) line.append(el('span', 'envelope-tag', 'major'));
    const age = el('span', 'envelope-age', '');
    line.append(age);

    const title = el('p', 'envelope-item-title', item.title);
    const detail = el('p', 'envelope-item-detail', item.detail);
    detail.hidden = !item.detail;

    const actions = el('div', 'envelope-actions');
    const approve = el('button', 'envelope-approve', 'Approve');
    approve.type = 'button';
    approve.addEventListener('click', () => this.decide(item.id, true));
    const decline = el('button', 'envelope-decline', 'Decline');
    decline.type = 'button';
    decline.addEventListener('click', () => this.decide(item.id, false));
    actions.append(approve, decline);

    row.append(line, title, detail, actions);
    return { row, age };
  }

  /**
   * The Leader decides, and the panel catches up.
   * @param {string} id Item id.
   * @param {boolean} approved Whether it carried.
   * @returns {void}
   */
  decide(id, approved) {
    const item = approved ? this.envelope.approve(id) : this.envelope.decline(id);
    if (item && this.hooks.onDecide) this.hooks.onDecide(item);
    this.refresh();
  }

  /**
   * Rebuild the objectives list.
   * @param {Array<Object>} goals Live objectives.
   * @returns {void}
   */
  renderGoals(goals) {
    this.goals.textContent = '';
    if (!goals.length) { this.goals.append(el('li', 'envelope-empty', 'No objectives in force.')); return; }
    for (const o of goals) {
      const who = this.society.byId(o.from);
      const li = el('li', 'envelope-goal');
      li.append(el('span', 'envelope-goal-text', o.text), el('span', 'envelope-goal-meta', `${who ? who.name : o.from}${o.action ? ` · leans ${o.action}` : ''}`));
      this.goals.append(li);
    }
  }

  /**
   * Rebuild the settled list.
   * @param {Array<Object>} settled The last settled items, newest first.
   * @returns {void}
   */
  renderSettled(settled) {
    this.settledList.textContent = '';
    if (!settled.length) { this.settledList.append(el('li', 'envelope-empty', 'Nothing settled yet.')); return; }
    for (const item of settled) {
      const who = this.society.byId(item.from);
      const decider = item.by === 'leader' ? 'you' : item.by === 'chief' ? (this.envelope.chief ? this.envelope.chief.name : 'the chief of staff') : 'nobody';
      const li = el('li', `envelope-done is-${item.status}`);
      li.append(
        el('span', 'envelope-done-status', item.status === STATUS.CLEARED ? 'cleared' : item.status),
        el('span', 'envelope-done-text', `${who ? who.name : item.from}: ${item.title}`),
        el('span', 'envelope-done-by', `by ${decider}`),
      );
      this.settledList.append(li);
    }
  }

  /** Remove the panel. @returns {void} */
  dispose() {
    this.rows.clear();
    this.node.remove();
  }
}
