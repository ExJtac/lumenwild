/**
 * @file The Leader-facing systems: the envelope with its chief of staff, the
 * town hall, the dawn/dusk assembly and the ledger of decisions — and their
 * panels and buttons.
 *
 * Split from `societyLayer.js` so each boot file stays under its line budget;
 * the world-facing systems (animals, farm, roads, fire, law) live in
 * `townLayer.js`.
 *
 * @module boot/systemsLayer
 */

import { Envelope } from '../council/envelope.js';
import { EnvelopePanel, badgeCount } from '../ui/envelopePanel.js';
import { TownHall } from '../council/townhall.js';
import { HallPanel } from '../ui/hallPanel.js';
import { Assembly } from '../council/assembly.js';
import { AssemblyPanel, pingText } from '../ui/assemblyPanel.js';
import { Ledger } from '../council/ledger.js';
import { LedgerPanel } from '../ui/ledgerPanel.js';
import { el } from '../ui/dom.js';

/**
 * Stand the Leader-facing systems up beside a running society.
 *
 * @param {Object} deps Live objects from `societyLayer`.
 * @param {import('../agents/society.js').Society} deps.society The population.
 * @param {import('../council/council.js').Council} deps.council The council.
 * @param {HTMLElement} deps.root Panel mount.
 * @param {import('../ui/roster.js').Roster} deps.roster The roster, for buttons.
 * @param {import('../ui/lifePanel.js').LifePanel} deps.life The Life panel, to open people.
 * @param {Object} [deps.hud] The HUD, for the quiet ping.
 * @returns {Object} Handle: envelope, townhall, assembly, ledger, mindContext, onProposal, notifyCouncil, concealHall, update, refresh, serialize, restore, dispose.
 */
export function installSystems({ society, council, root, roster, life, hud }) {
  const envelope = new Envelope(society, {
    onItem: () => syncEnvelopeButton(),
    onSettled: (item) => {
      ledger.onEnvelope(item);
      syncEnvelopeButton();
      if (envelopePanel.visible) envelopePanel.refresh();
      if (ledgerPanel.visible) ledgerPanel.refresh();
    },
  });
  society.envelope = envelope;
  const envelopePanel = new EnvelopePanel(root, envelope, society, {
    onDecide: () => syncEnvelopeButton(),
    onPerson: (id) => life.show(id),
  });

  const townhall = new TownHall(society, {});
  const hall = new HallPanel(root, townhall, society, { onPerson: (id) => { hall.conceal(); life.show(id); } });

  // The assembly: the Leader's twice-a-day check-in. Never modal; a quiet HUD
  // line and a lit button. If the Leader never looks, the chief's timers apply.
  const assembly = new Assembly(society, council, envelope, {
    onAssembly: (digest) => {
      if (hud && hud.setStatus) hud.setStatus(pingText(digest));
      syncAssemblyButton();
      if (assemblyPanel.visible) assemblyPanel.refresh();
    },
  });
  const assemblyPanel = new AssemblyPanel(root, assembly, envelope, society, {
    onDecide: () => { syncEnvelopeButton(); syncAssemblyButton(); if (envelopePanel.visible) envelopePanel.refresh(); },
    onPerson: (id) => { assemblyPanel.hide(); life.show(id); },
  });

  // The ledger: every decision, measured when it is made and again 6 h and a
  // day later, so the Leader can see what each one led to.
  const ledger = new Ledger(society, { envelope });
  const ledgerPanel = new LedgerPanel(root, ledger, society, {
    onPerson: (id) => { ledgerPanel.hide(); life.show(id); },
  });

  /** Close every side panel this layer owns. @returns {void} */
  const closeAll = () => { life.hide(); hall.conceal(); envelopePanel.hide(); assemblyPanel.hide(); ledgerPanel.hide(); };

  const envelopeButton = el('button', 'roster-council roster-envelope', 'The envelope');
  envelopeButton.type = 'button';
  envelopeButton.title = 'Proposals waiting on you; routine ones the chief of staff clears';
  envelopeButton.addEventListener('click', () => {
    if (envelopePanel.visible) { envelopePanel.hide(); return; }
    closeAll(); envelopePanel.show();
  });
  roster.councilButton.insertAdjacentElement('afterend', envelopeButton);

  const meetingButton = el('button', 'roster-council roster-meeting', 'Call meeting');
  meetingButton.type = 'button';
  meetingButton.title = 'Summon everyone to the council hall and ask them something';
  meetingButton.addEventListener('click', () => { closeAll(); hall.show(); });
  envelopeButton.insertAdjacentElement('afterend', meetingButton);

  const assemblyButton = el('button', 'roster-council roster-assembly', 'Assembly');
  assemblyButton.type = 'button';
  assemblyButton.title = 'The dawn and dusk report: morale, stores, and what waits on you';
  assemblyButton.addEventListener('click', () => {
    if (assemblyPanel.visible) { assemblyPanel.hide(); return; }
    closeAll(); assemblyPanel.show(); syncAssemblyButton();
  });
  meetingButton.insertAdjacentElement('afterend', assemblyButton);

  const ledgerButton = el('button', 'roster-council roster-ledger', 'Decisions');
  ledgerButton.type = 'button';
  ledgerButton.title = 'Every decision, and what it led to six hours and a day later';
  ledgerButton.addEventListener('click', () => {
    if (ledgerPanel.visible) { ledgerPanel.hide(); return; }
    closeAll(); ledgerPanel.show();
  });
  assemblyButton.insertAdjacentElement('afterend', ledgerButton);

  /** Keep the badge on the envelope button in step with what waits. @returns {void} */
  function syncEnvelopeButton() {
    const n = envelope.open.length;
    envelopeButton.dataset.badge = badgeCount(n);
    envelopeButton.classList.toggle('is-live', envelope.open.some((i) => i.major));
  }
  /** Light the assembly button while a digest holds unviewed major items. @returns {void} */
  function syncAssemblyButton() {
    assemblyButton.classList.toggle('is-live', assembly.needsLeader);
    const d = assembly.latest;
    assemblyButton.textContent = d ? `Assembly · ${d.sitting}, day ${d.day}` : 'Assembly';
  }
  let ledgerCount = -1;
  /** Count the decisions on the ledger button. @returns {void} */
  function syncLedgerButton() {
    const n = ledger.records.length;
    if (n === ledgerCount) return;
    ledgerCount = n;
    ledgerButton.textContent = n ? `Decisions · ${n}` : 'Decisions';
  }
  syncEnvelopeButton();
  syncAssemblyButton();
  syncLedgerButton();

  /** What a mind or a conversation should know beyond the person. @returns {{matter: string, objectives: string[]}} Context. */
  const mindContext = () => ({
    matter: council.busy && council.session ? council.session.proposal.title : '',
    objectives: envelope.objectives().map((o) => o.text),
  });

  return {
    envelope,
    townhall,
    assembly,
    ledger,
    mindContext,
    /** Hide the hall panel without ending a meeting. @returns {void} */
    concealHall: () => hall.conceal(),
    /** A mind raised something. @param {Object} agent Who. @param {Object} p What. @returns {void} */
    onProposal: (agent, p) => { envelope.propose(agent, p); },
    /**
     * A council sitting resolved: write it in the ledger. Call it from the
     * council's `onResolved` hook, before the law applies a verdict, so the
     * measurement precedes the consequence.
     * @param {Object} session The resolved session.
     * @returns {Object|null} The ledger record.
     */
    notifyCouncil(session) {
      const record = ledger.onCouncil(session);
      syncLedgerButton();
      if (ledgerPanel.visible) ledgerPanel.refresh();
      return record;
    },
    /**
     * Advance the envelope, the hall, the assembly and the ledger.
     * @param {number} scaled In-game seconds. @param {number} phase Sky phase, 0..1.
     * @returns {void}
     */
    update(scaled, phase) {
      envelope.update(scaled);
      townhall.update();
      assembly.update(phase, scaled);
      ledger.update(scaled);
    },
    /** Refresh the panels that are showing. @returns {void} */
    refresh() {
      if (envelopePanel.visible) envelopePanel.refresh();
      if (hall.visible) hall.refresh();
      if (assemblyPanel.visible) assemblyPanel.refresh();
      if (ledgerPanel.visible) ledgerPanel.refresh();
      meetingButton.classList.toggle('is-live', townhall.active);
      syncLedgerButton();
    },
    /** @returns {Object} Serialisable state. */
    serialize: () => ({ envelope: envelope.serialize(), assembly: assembly.serialize(), ledger: ledger.serialize() }),
    /**
     * Restore saved state.
     * @param {Object} raw Previously serialised state.
     * @returns {void}
     */
    restore(raw) {
      if (!raw) return;
      if (raw.envelope) envelope.restore(raw.envelope);
      if (raw.assembly) assembly.restore(raw.assembly);
      if (raw.ledger) ledger.restore(raw.ledger);
      syncEnvelopeButton();
      syncAssemblyButton();
      syncLedgerButton();
      if (ledgerPanel.visible) ledgerPanel.refresh();
    },
    /** Tear everything down. @returns {void} */
    dispose() {
      envelopePanel.dispose();
      hall.dispose();
      assemblyPanel.dispose();
      ledgerPanel.dispose();
      envelopeButton.remove();
      meetingButton.remove();
      assemblyButton.remove();
      ledgerButton.remove();
    },
  };
}
