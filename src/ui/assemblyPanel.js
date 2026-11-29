/**
 * @file The assembly panel: the morning and evening report, beside the roster.
 *
 * Shows the latest digest as something the Leader can read in ten seconds:
 * headline, stores, the settlement's mood with the three lowest by name, what
 * the council has on the floor, the major proposals waiting (Approve / Decline
 * in place), what happened, and what people are saying about each other.
 * Built once; refresh() rebuilds only when the digest or the waiting list
 * changes.
 *
 * @module ui/assemblyPanel
 */

import { el } from './dom.js';
import { makeFloating } from './float.js';
import { calendar } from '../systems/calendar.js';
import { moraleWord } from '../council/assembly.js';

/** Names shown as low in the HUD ping. @type {number} */
const PING_NAMES = 2;
/** Below this a person is named as low in the ping. @type {number} */
const LOW = 0.42;

const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);
const hex = (rgb) => `#${(rgb >>> 0).toString(16).padStart(6, '0')}`;

/**
 * One line for the HUD status when an assembly sits.
 * @param {Object} digest An assembly digest.
 * @returns {string} e.g. 'Dawn, day 3: 2 proposals await you · morale low: Odo, Tam'.
 */
export function pingText(digest) {
  if (!digest) return '';
  const n = digest.openMajor ? digest.openMajor.length : 0;
  const parts = [n ? `${n} proposal${n === 1 ? '' : 's'} await${n === 1 ? 's' : ''} you` : 'nothing waits on you'];
  const low = (digest.lowestMorale || []).filter((p) => p.morale < LOW).slice(0, PING_NAMES).map((p) => p.name);
  parts.push(low.length ? `morale low: ${low.join(', ')}` : `morale ${moraleWord(digest.morale)}`);
  if (digest.councilMatter) parts.push(`council: ${digest.councilMatter}`);
  return `${cap(digest.sitting)}, day ${digest.day}: ${parts.join(' · ')}`;
}

export class AssemblyPanel {
  /**
   * @param {HTMLElement} root Container to mount into.
   * @param {import('../council/assembly.js').Assembly} assembly The assembly.
   * @param {import('../council/envelope.js').Envelope|null} envelope The inbox, for Approve / Decline.
   * @param {import('../agents/society.js').Society} society The population.
   * @param {Object} [hooks] Callbacks: { onPerson(id), onDecide(item) }.
   */
  constructor(root, assembly, envelope, society, hooks) {
    this.assembly = assembly;
    this.envelope = envelope || null;
    this.society = society;
    this.hooks = hooks || {};
    this.key = '';

    this.node = el('section', 'assembly');
    this.node.hidden = true;
    this.node.setAttribute('role', 'dialog');
    this.node.setAttribute('aria-label', 'Assembly');

    const head = el('header', 'assembly-head');
    this.headline = el('h2', 'assembly-title', 'Assembly');
    this.stores = el('p', 'assembly-stores', '');
    this.close = el('button', 'assembly-close', '×');
    this.close.type = 'button';
    this.close.title = 'Close';
    this.close.addEventListener('click', () => this.hide());
    head.append(this.headline, this.stores, this.close);

    this.moodBox = this.section('Mood of the settlement');
    this.mood = el('p', 'assembly-mood', '');
    this.lowest = el('p', 'assembly-lowest', '');
    this.moodBox.append(this.mood, this.lowest);

    this.floorBox = this.section('On the council floor');
    this.floor = el('p', 'assembly-text', '');
    this.floorBox.append(this.floor);

    this.majorBox = this.section('Waiting on you');
    this.majors = el('ol', 'assembly-list');
    this.majorBox.append(this.majors);

    this.eventBox = this.section('What happened');
    this.events = el('ul', 'assembly-list');
    this.eventBox.append(this.events);

    this.noteBox = this.section('What people are saying');
    this.notes = el('ul', 'assembly-list');
    this.noteBox.append(this.notes);

    this.empty = el('p', 'assembly-empty', 'No assembly has sat yet. The first is at dawn.');
    this.node.append(head, this.empty, this.moodBox, this.floorBox, this.majorBox, this.eventBox, this.noteBox);
    root.append(this.node);
    this.floating = makeFloating(this.node, { key: 'assembly', title: 'Assembly' });
  }

  /**
   * A titled section.
   * @param {string} title Heading text.
   * @returns {HTMLElement} The section.
   */
  section(title) {
    const box = el('section', 'assembly-section');
    box.append(el('h3', 'assembly-h', title));
    return box;
  }

  /** Open the panel and mark the digest as seen. @returns {void} */
  show() {
    this.node.hidden = false;
    this.assembly.markViewed();
    this.key = '';
    this.refresh();
  }

  /** Close the panel. @returns {void} */
  hide() { this.node.hidden = true; }

  /** @returns {boolean} Whether the panel is on screen. */
  get visible() { return !this.node.hidden; }

  /** @returns {Array<Object>} Major items still waiting: the envelope's live list, else the digest's snapshot. */
  waiting() {
    const d = this.assembly.latest;
    if (this.envelope) return this.envelope.open.filter((i) => i.major);
    return d ? d.openMajor : [];
  }

  /**
   * Rebuild when the digest or the waiting list changed.
   * @returns {void}
   */
  refresh() {
    if (this.node.hidden) return;
    const d = this.assembly.latest;
    const waiting = this.waiting();
    const key = `${d ? d.seq : 0}|${waiting.map((i) => i.id).join(',')}`;
    if (key === this.key) return;
    this.key = key;
    this.empty.hidden = Boolean(d);
    for (const box of [this.moodBox, this.floorBox, this.majorBox, this.eventBox, this.noteBox]) box.hidden = !d;
    if (!d) { this.headline.textContent = 'Assembly'; this.stores.textContent = ''; return; }

    const c = calendar(this.society.elapsed, this.society.log.daySeconds);
    this.headline.textContent = `${cap(d.sitting)}, day ${d.day} · ${c.dayName}, ${c.monthName} of year ${c.year}`;
    const stock = Object.entries(d.stock || {}).filter(([, v]) => v > 0).map(([k, v]) => `${k} ${v}`);
    this.stores.textContent = `${d.population} souls · ${stock.length ? stock.join(' · ') : 'empty stores'}`;

    this.mood.textContent = `Morale is ${moraleWord(d.morale)} (${Math.round(d.morale * 100)}).`;
    this.mood.dataset.mood = moraleWord(d.morale);
    this.lowest.textContent = '';
    if (d.lowestMorale.length) {
      this.lowest.append('Lowest: ');
      d.lowestMorale.forEach((p, i) => {
        const who = el('button', 'assembly-who', `${p.name} ${Math.round(p.morale * 100)}`);
        who.type = 'button';
        who.title = `Open ${p.name}'s life`;
        who.addEventListener('click', () => this.hooks.onPerson && this.hooks.onPerson(p.id));
        this.lowest.append(who);
        if (i < d.lowestMorale.length - 1) this.lowest.append(', ');
      });
    }

    this.floor.textContent = d.councilMatter ? `The council sits on "${d.councilMatter}".` : 'The council has nothing on the floor.';

    this.majors.textContent = '';
    if (!waiting.length) this.majors.append(el('li', 'assembly-empty', 'Nothing major waits. They are getting on with it.'));
    for (const item of waiting) this.majors.append(this.buildMajor(item));

    this.events.textContent = '';
    if (!d.events.length) this.events.append(el('li', 'assembly-empty', 'A quiet stretch.'));
    for (const e of d.events) {
      const li = el('li', `assembly-event is-${e.kind}`);
      li.append(el('span', 'assembly-stamp', this.society.log.stamp(e.t)), el('span', 'assembly-line', e.text));
      this.events.append(li);
    }

    this.notes.textContent = '';
    if (!d.notes.length) this.notes.append(el('li', 'assembly-empty', 'Nobody has said anything about anyone.'));
    for (const n of d.notes) {
      const li = el('li', 'assembly-note');
      const who = this.society.byId(n.who);
      if (who) {
        const b = el('button', 'assembly-who', who.name);
        b.type = 'button';
        b.addEventListener('click', () => this.hooks.onPerson && this.hooks.onPerson(who.id));
        li.append(b, ' ');
      }
      li.append(el('span', 'assembly-line', n.text));
      this.notes.append(li);
    }
  }

  /**
   * One major proposal with its buttons.
   * @param {Object} item Envelope item or digest snapshot: { id, from, title, detail }.
   * @returns {HTMLElement} The row.
   */
  buildMajor(item) {
    const who = this.society.byId(item.from);
    const row = el('li', 'assembly-major');
    row.style.setProperty('--accent', who ? hex(who.persona.palette[1]) : '#ffb26b');
    const name = el('button', 'assembly-who', who ? who.name : item.name || item.from);
    name.type = 'button';
    name.addEventListener('click', () => this.hooks.onPerson && this.hooks.onPerson(item.from));
    const title = el('p', 'assembly-major-title', item.title);
    const detail = el('p', 'assembly-major-detail', item.detail || '');
    detail.hidden = !item.detail;
    const actions = el('div', 'assembly-actions');
    const approve = el('button', 'assembly-approve', 'Approve');
    approve.type = 'button';
    approve.addEventListener('click', () => this.decide(item.id, true));
    const decline = el('button', 'assembly-decline', 'Decline');
    decline.type = 'button';
    decline.addEventListener('click', () => this.decide(item.id, false));
    if (!this.envelope) { approve.disabled = true; decline.disabled = true; }
    actions.append(approve, decline);
    row.append(name, title, detail, actions);
    return row;
  }

  /**
   * The Leader decides, and the panel catches up.
   * @param {string} id Item id.
   * @param {boolean} approved Whether it carried.
   * @returns {void}
   */
  decide(id, approved) {
    if (!this.envelope) return;
    const item = approved ? this.envelope.approve(id) : this.envelope.decline(id);
    if (item && this.hooks.onDecide) this.hooks.onDecide(item);
    this.refresh();
  }

  /** Remove the panel. @returns {void} */
  dispose() { this.node.remove(); }
}
