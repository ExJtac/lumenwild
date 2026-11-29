/**
 * @file The settlement's log, readable: filtered by kind, stamped by day and
 * hour, attributed by name, and exportable.
 *
 * Patches in what is new rather than rebuilding, so a busy settlement does not
 * cost the viewer a DOM rebuild several times a second.
 *
 * @module ui/chronicleView
 */

import { el } from './dom.js';
import { KINDS } from '../systems/log.js';

/** Entries shown at once. @type {number} */
const SHOWN = 40;

/** Filter tabs: label and the kinds it admits. */
const TABS = Object.freeze([
  { id: 'all', label: 'All', kinds: null },
  { id: 'thought', label: 'Thoughts', kinds: ['thought'] },
  { id: 'work', label: 'Work', kinds: ['work', 'build'] },
  { id: 'council', label: 'Council', kinds: ['council'] },
  { id: 'life', label: 'Needs & people', kinds: ['need', 'social'] },
  { id: 'event', label: 'Events', kinds: ['event'] },
]);

export class ChronicleView {
  /**
   * @param {HTMLElement} root Container to mount into.
   * @param {import('../agents/society.js').Society} society The population.
   * @param {Object} hooks Callbacks: { onPerson(id) }.
   */
  constructor(root, society, hooks) {
    this.society = society;
    this.hooks = hooks || {};
    this.tab = TABS[0];
    this.lastSeen = 0;

    this.node = el('section', 'chronicle');
    const head = el('div', 'chronicle-head');
    head.append(el('h3', 'chronicle-title', 'Chronicle'));
    this.tabs = el('div', 'chronicle-tabs');
    for (const tab of TABS) {
      const button = el('button', 'chronicle-tab', tab.label);
      button.type = 'button';
      button.dataset.tab = tab.id;
      button.addEventListener('click', () => this.setTab(tab));
      this.tabs.append(button);
    }
    this.exportButton = el('button', 'chronicle-export', 'Export');
    this.exportButton.type = 'button';
    this.exportButton.title = 'Download the full log as JSON';
    this.exportButton.addEventListener('click', () => this.exportLog());
    head.append(this.tabs, this.exportButton);

    this.list = el('ol', 'chronicle-list');
    this.node.append(head, this.list);
    root.append(this.node);
    this.setTab(this.tab);
  }

  /**
   * Switch filter and rebuild.
   * @param {Object} tab One of TABS.
   * @returns {void}
   */
  setTab(tab) {
    this.tab = tab;
    for (const button of this.tabs.children) button.classList.toggle('is-active', button.dataset.tab === tab.id);
    this.list.textContent = '';
    this.lastSeen = 0;
    this.refresh();
  }

  /**
   * Whether an entry passes the current filter.
   * @param {Object} e Log entry.
   * @returns {boolean} Shown or not.
   */
  admits(e) {
    return !this.tab.kinds || this.tab.kinds.includes(e.kind);
  }

  /**
   * Append what is new.
   * @returns {void}
   */
  refresh() {
    const log = this.society.log;
    const entries = log.entries;
    let added = 0;
    for (let i = entries.length - 1; i >= 0; i -= 1) {
      const e = entries[i];
      if (e.id <= this.lastSeen) break;
      if (!this.admits(e)) continue;
      this.list.prepend(this.render(e));
      added += 1;
      if (added >= SHOWN) break;
    }
    if (entries.length) this.lastSeen = entries[entries.length - 1].id;
    while (this.list.childElementCount > SHOWN) this.list.lastElementChild.remove();
  }

  /**
   * One entry as a list item.
   * @param {Object} e Log entry.
   * @returns {HTMLElement} The item.
   */
  render(e) {
    const li = el('li', `chronicle-entry is-${e.kind}`);
    const who = e.who ? this.society.byId(e.who) : null;
    li.append(el('span', 'chronicle-stamp', this.society.log.stamp(e.t)));
    if (who) {
      const name = el('button', 'chronicle-who', who.name);
      name.type = 'button';
      name.style.setProperty('--accent', `#${who.persona.palette[1].toString(16).padStart(6, '0')}`);
      name.addEventListener('click', () => this.hooks.onPerson && this.hooks.onPerson(who.id));
      li.append(name);
    }
    li.append(el('span', 'chronicle-text', e.text));
    return li;
  }

  /**
   * Download the whole log as JSON.
   * @returns {void}
   */
  exportLog() {
    try {
      const blob = new Blob([this.society.log.exportJson()], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `lumenwild-log-${Date.now()}.json`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch {
      // A sandboxed viewer may refuse downloads; nothing to do about it here.
    }
  }

  /** Remove the view. @returns {void} */
  dispose() {
    this.node.remove();
  }
}

/** @returns {ReadonlyArray<string>} The kinds the log knows, for callers. */
export const chronicleKinds = () => KINDS;
