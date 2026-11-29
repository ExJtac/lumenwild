/**
 * @file The Supreme Council chamber panel.
 *
 * Renders the session as it actually is: the council's own read first, then the
 * Leader's directive, then who moved and who refused and in whose words. When the
 * reconvened council still will not back the directive, this is where the Leader
 * spends or preserves standing.
 *
 * @module ui/councilPanel
 */

import gsap from 'gsap';
import { PHASE, OUTCOME } from '../council/voting.js';
import { enrichCouncil } from '../systems/dialogue.js';
import { el } from './dom.js';
import { makeFloating } from './float.js';
import { renderCouncilFloor } from './councilFloor.js';
import { ordinal } from '../council/minutes.js';
import { TIME_SCALE } from '../core/constants.js';

export class CouncilPanel {
  /**
   * @param {HTMLElement} root Container to mount into.
   * @param {Object} hooks Callbacks: { onDirective(optionId), onDissent(action), onFocus(agentId) }.
   */
  constructor(root, hooks) {
    this.hooks = hooks || {};
    this.session = null;
    this.council = null;

    this.node = el('section', 'council');
    this.node.hidden = true;
    this.node.setAttribute('role', 'dialog');
    this.node.setAttribute('aria-label', 'Supreme Council session');

    this.header = el('header', 'council-head');
    this.eyebrow = el('p', 'council-eyebrow', 'Supreme Council');
    this.title = el('h2', 'council-title', '');
    this.question = el('p', 'council-question', '');
    this.standing = el('div', 'council-standing');
    this.header.append(this.eyebrow, this.title, this.question, this.standing);

    this.stage = el('p', 'council-stage', '');
    this.floor = el('div', 'council-floor');
    this.options = el('div', 'council-options');
    this.actions = el('div', 'council-actions');
    this.outcome = el('div', 'council-outcome');
    this.outcome.hidden = true;

    this.close = el('button', 'council-close', 'Dismiss');
    this.close.type = 'button';
    this.close.addEventListener('click', () => this.hide());

    this.node.append(this.header, this.stage, this.floor, this.options, this.actions, this.outcome, this.close);
    root.append(this.node);
    this.floating = makeFloating(this.node, { key: 'council', title: 'Supreme Council' });
  }

  /**
   * Show a session.
   * @param {Object} session The open session.
   * @param {import('../council/council.js').Council} council The council, for standing.
   * @returns {void}
   */
  show(session, council) {
    this.session = session;
    this.council = council;
    this.node.hidden = false;
    this.render();
    if (!matchMedia('(prefers-reduced-motion: reduce)').matches) {
      gsap.fromTo(this.node, { y: 18, opacity: 0 }, { y: 0, opacity: 1, duration: 0.4, ease: 'power2.out' });
    }
    this.enrich();
  }

  /**
   * Patch only what changes between phases: the countdown. Cheap enough to call
   * several times a second; `render()` is for phase changes.
   * @returns {void}
   */
  tick() {
    const session = this.session;
    if (!session || this.node.hidden || session.leaderChoice) return;
    const left = Math.max(0, Math.ceil((session.deliberation || 0) / TIME_SCALE / 60));
    this.stage.textContent = `The council has spoken. They proceed on their own count in ${left} min unless you speak.`;
  }

  /** Hide the panel. @returns {void} */
  hide() {
    this.node.hidden = true;
  }

  /** @returns {boolean} Whether the panel is on screen. */
  get visible() {
    return !this.node.hidden;
  }

  /**
   * Re-render for the session's current phase.
   * @returns {void}
   */
  render() {
    const session = this.session;
    if (!session) return;

    this.title.textContent = session.proposal.title;
    this.question.textContent = session.proposal.question;
    const pct = Math.round((this.council ? this.council.standing : 0) * 100);
    this.standing.textContent = '';
    this.standing.append(
      el('span', 'council-standing-label', 'Your standing with the council'),
      el('span', 'council-standing-value', `${pct}%`),
    );
    const bar = el('div', 'council-standing-bar');
    const fill = el('i');
    fill.style.width = `${pct}%`;
    bar.append(fill);
    this.standing.append(bar);

    const sitting = session.sitting > 1 ? ` · ${ordinal(session.sitting)} sitting on this matter` : '';
    if (session.round > 1) this.eyebrow.textContent = `Supreme Council · reconvened, round ${session.round}${sitting}`;
    else this.eyebrow.textContent = `Supreme Council${sitting}`;

    this.renderFloor();
    this.renderOptions();
    this.renderActions();
    this.renderOutcome();
  }

  /**
   * The six members, their positions and their words.
   * @returns {void}
   */
  renderFloor() {
    renderCouncilFloor(this);
  }

  /**
   * The options, as directive buttons before the Leader has voted.
   * @returns {void}
   */
  renderOptions() {
    const session = this.session;
    this.options.textContent = '';
    const awaiting = session.phase === PHASE.AWAITING_LEADER;

    for (const option of session.proposal.options) {
      const backing = session.firstBallots.filter((b) => b.choice === option.id).length;
      const card = awaiting ? el('button', 'council-option') : el('div', 'council-option');
      if (awaiting) card.type = 'button';
      if (session.leaderChoice === option.id) card.classList.add('is-directive');
      card.append(
        el('strong', 'council-option-label', option.label),
        el('p', 'council-option-detail', option.detail),
        el('span', 'council-option-backing', `${backing} of 6 on the opening round`),
      );
      if (awaiting) card.addEventListener('click', () => this.hooks.onDirective && this.hooks.onDirective(option.id));
      this.options.append(card);
    }

    this.options.hidden = session.phase === PHASE.RESOLVED;
  }

  /**
   * The Leader's remaining moves when the council dissents.
   * @returns {void}
   */
  renderActions() {
    const session = this.session;
    this.actions.textContent = '';
    if (session.phase !== PHASE.DISSENT) { this.actions.hidden = true; return; }
    this.actions.hidden = false;

    const lead = session.proposal.options.find((o) => o.id === session.resolution.leading);
    this.actions.append(el('p', 'council-warn',
      `The council reconvened and still will not back you. They favour “${lead ? lead.label : '—'}”.`));

    const choices = [
      { key: 'overrule', label: 'Exercise final say', hint: 'Your directive stands. It costs standing, and the overruled remember.' },
      { key: 'defer', label: 'Defer to the council', hint: 'Their choice is enacted. Standing rises.' },
      { key: 'redraft', label: 'Send it back', hint: 'They reconvene and redraft. Nothing is decided yet.' },
    ];
    const group = el('div', 'council-choices');
    for (const choice of choices) {
      const button = el('button', `council-choice is-${choice.key}`);
      button.type = 'button';
      button.append(el('strong', null, choice.label), el('span', null, choice.hint));
      button.addEventListener('click', () => this.hooks.onDissent && this.hooks.onDissent(choice.key));
      group.append(button);
    }
    this.actions.append(group);
  }

  /**
   * The closing summary once a matter is settled.
   * @returns {void}
   */
  renderOutcome() {
    const session = this.session;
    if (session.phase !== PHASE.RESOLVED) { this.outcome.hidden = true; return; }
    this.outcome.hidden = false;
    this.outcome.textContent = '';
    this.stage.textContent = 'Settled.';

    const label = {
      [OUTCOME.CONSENSUS]: 'Carried with the council behind you',
      [OUTCOME.NARROW]: 'Carried, narrowly',
      [OUTCOME.OVERRULED]: 'Enacted over the council',
      [OUTCOME.DEFERRED]: 'You stood down',
      [OUTCOME.REDRAFT]: 'Sent back',
      [OUTCOME.ADJOURNED]: 'Carried without you',
    }[session.outcome] || 'Settled';

    this.outcome.append(
      el('strong', 'council-outcome-label', label),
      el('p', 'council-outcome-detail', session.enacted ? session.enacted.label : 'Nothing was enacted.'),
    );
    this.options.hidden = true;
    this.actions.hidden = true;
  }

  /**
   * Ask the model to sharpen the spoken lines, and swap them in if it answers.
   * Silent no-op when the server is absent.
   * @returns {Promise<void>} Resolves when enrichment settles.
   */
  async enrich() {
    const session = this.session;
    if (!session) return;
    const speakers = session.members.map((m) => ({
      id: m.id, name: m.name, epithet: m.persona.epithet, role: m.role, mood: m.mood,
      traits: m.traits,
      choice: (session.reconvenedBallots || session.firstBallots).find((b) => b.id === m.id)?.choice || null,
    }));

    const lines = await enrichCouncil({
      title: session.proposal.title,
      question: session.proposal.question,
      options: session.proposal.options.map((o) => ({ id: o.id, label: o.label })),
      speakers,
    });
    if (!lines || this.session !== session) return;

    for (const quote of this.floor.querySelectorAll('.council-line')) {
      const replacement = lines[quote.dataset.speaker];
      if (replacement) quote.textContent = replacement;
    }
  }

  /** Remove the panel. @returns {void} */
  dispose() {
    gsap.killTweensOf(this.node);
    this.node.remove();
  }
}
