/**
 * @file What the Supreme Council convenes about.
 *
 * Proposals are not scripted events on a timer. Each one declares a `trigger`
 * that reads live settlement state and returns an urgency; the council takes up
 * whichever proposal is most urgent once it crosses a threshold. So the agenda is
 * always a consequence of how the settlement is actually doing — a hungry
 * settlement debates rations, a cold one debates shelter, a comfortable one starts
 * debating what it is all for.
 *
 * Each option carries `effects` on the voting axes plus shape hints (`risk`,
 * `effort`, `novelty`, `communal`) that personality reads directly.
 *
 * @module council/proposals
 */

/** Urgency a proposal must reach before the council will convene. @type {number} */
export const CONVENE_THRESHOLD = 0.42;

/**
 * @typedef {Object} ProposalTemplate
 * @property {string} id Stable key.
 * @property {string} title Short agenda line.
 * @property {string} question What the council is deciding.
 * @property {Function} trigger Reads sim state, returns urgency 0..1.
 * @property {Array<Object>} options What can be decided.
 */

/** @type {ReadonlyArray<ProposalTemplate>} */
export const PROPOSALS = Object.freeze([
  {
    id: 'rations',
    title: 'The stores are thin',
    question: 'How do we feed the settlement through the coming nights?',
    trigger: (s) => {
      const stock = s.settlement.stock.forage;
      const hunger = 1 - s.pressure.nourishment;
      return Math.max(0, Math.min(1, hunger * 1.2 + (stock < 8 ? 0.45 : 0) - (stock > 20 ? 0.5 : 0)));
    },
    options: [
      { id: 'forage-all', label: 'Everyone forages at first light', detail: 'Suspend construction. Every pair of hands to the mosslands until the store is full.', effects: { food: 0.9, shelter: -0.4, knowledge: -0.2, cohesion: 0.2, freedom: -0.3, safety: -0.1 }, risk: 0.1, effort: 0.8, novelty: 0.0, communal: 0.7 },
      { id: 'ration', label: 'Halve the portions', detail: 'Nobody starves, nobody is satisfied, and the store outlasts the shortage.', effects: { food: 0.35, cohesion: -0.5, safety: 0.1, freedom: -0.4, shelter: 0.0, knowledge: 0.0 }, risk: 0.2, effort: 0.1, novelty: 0.0, communal: -0.3 },
      { id: 'far-forage', label: 'Send a party past the ridge', detail: 'Richer ground out there, and nobody back by dark.', effects: { food: 0.7, safety: -0.6, knowledge: 0.5, cohesion: -0.1, freedom: 0.4, shelter: 0.0 }, risk: 0.8, effort: 0.6, novelty: 0.7, communal: 0.1 },
    ],
  },
  {
    id: 'nightwatch',
    title: 'The nights are getting harder',
    question: 'What do we do about the dark?',
    trigger: (s) => {
      const fear = 1 - s.pressure.safety;
      return Math.max(0, Math.min(1, fear * 1.3 + (s.night ? 0.2 : 0) - s.settlement.morale * 0.3));
    },
    options: [
      { id: 'rotate-watch', label: 'A rotating watch, all of us', detail: 'Everyone takes a turn on the perimeter. Nobody sleeps through someone else\'s fear.', effects: { safety: 0.8, cohesion: 0.5, food: -0.1, shelter: 0.0, knowledge: 0.0, freedom: -0.5 }, risk: 0.3, effort: 0.6, novelty: 0.1, communal: 0.9 },
      { id: 'wardens-only', label: 'Leave it to the wardens', detail: 'Those built for it stand watch. The rest sleep and work.', effects: { safety: 0.55, freedom: 0.4, cohesion: -0.3, shelter: 0.0, food: 0.1, knowledge: 0.0 }, risk: 0.4, effort: 0.2, novelty: 0.0, communal: -0.4 },
      { id: 'lumen-ring', label: 'Ring the settlement in lumen', detail: 'Spend the crystal on light. It will cost us every vein we have banked.', effects: { safety: 0.9, shelter: 0.3, knowledge: -0.4, cohesion: 0.3, food: 0.0, freedom: 0.1 }, risk: 0.2, effort: 0.7, novelty: 0.6, communal: 0.5 },
    ],
  },
  {
    id: 'shelter',
    title: 'Half of us sleep in the open',
    question: 'What do we raise next?',
    trigger: (s) => {
      const cold = 1 - s.pressure.warmth;
      const unbuilt = s.settlement.hasWork() ? 0.25 : 0;
      return Math.max(0, Math.min(1, cold * 1.25 + unbuilt));
    },
    options: [
      { id: 'lodges', label: 'Lodges first', detail: 'Roofs over heads before anything else. Unglamorous and correct.', effects: { shelter: 0.9, safety: 0.4, cohesion: 0.4, knowledge: -0.2, food: -0.1, freedom: 0.0 }, risk: 0.0, effort: 0.7, novelty: 0.0, communal: 0.7 },
      { id: 'hall', label: 'The council hall first', detail: 'A place to decide things properly. Symbols matter, or nothing we decide will hold.', effects: { cohesion: 0.8, knowledge: 0.5, shelter: 0.2, safety: 0.0, food: -0.1, freedom: 0.2 }, risk: 0.1, effort: 0.6, novelty: 0.4, communal: 0.6 },
      { id: 'tower', label: 'The watchtower first', detail: 'See trouble before it arrives. Everything else is easier after that.', effects: { safety: 0.85, knowledge: 0.4, shelter: -0.2, cohesion: 0.0, food: -0.2, freedom: 0.1 }, risk: 0.3, effort: 0.8, novelty: 0.3, communal: 0.2 },
    ],
  },
  {
    id: 'expansion',
    title: 'The valley is not the world',
    question: 'Do we push outward, or deepen what we have?',
    trigger: (s) => {
      const settled = Math.min(1, s.settlement.stock.forage / 24) * 0.5 + s.settlement.morale * 0.5;
      const restless = 1 - s.pressure.purpose;
      return Math.max(0, Math.min(1, settled * 0.7 + restless * 0.6 - 0.35));
    },
    options: [
      { id: 'outpost', label: 'Found an outpost past the ridge', detail: 'Split the settlement. Double the ground, halve the hands at home.', effects: { knowledge: 0.8, freedom: 0.7, food: 0.3, cohesion: -0.6, safety: -0.5, shelter: -0.3 }, risk: 0.9, effort: 0.9, novelty: 0.9, communal: -0.2 },
      { id: 'deepen', label: 'Deepen this valley', detail: 'One settlement, built properly, that outlasts all of us.', effects: { shelter: 0.7, cohesion: 0.7, safety: 0.5, knowledge: 0.1, food: 0.2, freedom: -0.4 }, risk: 0.1, effort: 0.7, novelty: 0.0, communal: 0.8 },
      { id: 'survey', label: 'Survey first, decide later', detail: 'Scouts go, nobody moves, we vote again when we know something.', effects: { knowledge: 0.7, freedom: 0.2, safety: -0.2, cohesion: 0.1, food: 0.0, shelter: 0.0 }, risk: 0.4, effort: 0.3, novelty: 0.5, communal: 0.2 },
    ],
  },
  {
    id: 'lumen',
    title: 'What the lumen is for',
    question: 'The veins are ours. What do we spend them on?',
    trigger: (s) => Math.max(0, Math.min(1, Math.min(1, s.settlement.stock.lumen / 8) * 0.9 - 0.15)),
    options: [
      { id: 'study', label: 'Study it', detail: 'We do not know what we are holding. Find out before we burn it.', effects: { knowledge: 0.95, freedom: 0.3, safety: -0.1, cohesion: 0.0, shelter: 0.0, food: -0.1 }, risk: 0.4, effort: 0.5, novelty: 0.9, communal: 0.0 },
      { id: 'light', label: 'Light the settlement', detail: 'Warmth and sight, tonight, for everyone.', effects: { safety: 0.7, shelter: 0.5, cohesion: 0.6, knowledge: -0.5, food: 0.0, freedom: 0.0 }, risk: 0.0, effort: 0.4, novelty: 0.1, communal: 0.9 },
      { id: 'bank', label: 'Bank all of it', detail: 'Touch none of it. We will want it more later than we want it now.', effects: { safety: 0.1, knowledge: -0.3, freedom: -0.2, cohesion: -0.2, shelter: 0.0, food: 0.0 }, risk: 0.1, effort: 0.0, novelty: 0.0, communal: -0.2 },
    ],
  },
  {
    id: 'idlers',
    title: 'Not everyone is pulling',
    question: 'What do we do about those who do not work?',
    trigger: (s) => {
      const slack = s.idleShare || 0;
      return Math.max(0, Math.min(1, slack * 1.5 - 0.2));
    },
    options: [
      { id: 'quota', label: 'Set a quota, enforce it', detail: 'Everyone owes the settlement a day\'s work. Shortfalls come out of rations.', effects: { food: 0.4, shelter: 0.5, cohesion: -0.6, freedom: -0.8, safety: 0.2, knowledge: 0.0 }, risk: 0.3, effort: 0.4, novelty: 0.2, communal: -0.5 },
      { id: 'tolerate', label: 'Let them be', detail: 'Some people carry the settlement in other ways. Counting hours will cost us more than it earns.', effects: { cohesion: 0.5, freedom: 0.8, food: -0.3, shelter: -0.3, safety: -0.1, knowledge: 0.1 }, risk: 0.4, effort: 0.0, novelty: 0.0, communal: 0.6 },
      { id: 'assign', label: 'Give them work they will actually do', detail: 'Match the task to the temperament instead of the other way round.', effects: { food: 0.3, shelter: 0.3, cohesion: 0.4, knowledge: 0.3, freedom: 0.1, safety: 0.0 }, risk: 0.1, effort: 0.5, novelty: 0.6, communal: 0.5 },
    ],
  },
]);

/**
 * Build the state view proposals read from.
 * @param {import('../agents/society.js').Society} society The population.
 * @returns {Object} Trigger context.
 */
export function proposalContext(society) {
  const pressure = society.pressure();
  const idle = society.agents.filter((a) => a.lastAction === 'loaf').length;
  return {
    settlement: society.settlement,
    pressure,
    night: society.night,
    idleShare: idle / Math.max(1, society.agents.length),
  };
}

/**
 * Pick the most pressing proposal, if any has crossed the threshold.
 * @param {import('../agents/society.js').Society} society The population.
 * @param {Set<string>} [recent] Proposal ids to avoid repeating immediately.
 * @returns {{template: ProposalTemplate, urgency: number}|null} What to debate.
 */
export function nextProposal(society, recent) {
  const ctx = proposalContext(society);
  let best = null;
  for (const template of PROPOSALS) {
    if (recent && recent.has(template.id)) continue;
    let urgency = 0;
    try {
      urgency = template.trigger(ctx) || 0;
    } catch {
      urgency = 0;
    }
    if (urgency < CONVENE_THRESHOLD) continue;
    if (!best || urgency > best.urgency) best = { template, urgency };
  }
  return best;
}
