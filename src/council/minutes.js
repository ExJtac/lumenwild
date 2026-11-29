/**
 * @file Minutes of a council sitting: who convened on what, for the how-manyth
 * time, who held against the room and why, and how it closed.
 *
 * Pure text and data builders; `council.js` decides, this writes it down so the
 * log is steady and the viewer can tell a first sitting from a fourth.
 *
 * @module council/minutes
 */

import { voteReason } from '../systems/dialogue.js';

/**
 * 1 -> "1st", 2 -> "2nd", 3 -> "3rd", 4 -> "4th".
 * @param {number} n Count.
 * @returns {string} Ordinal.
 */
export const ordinal = (n) => `${n}${n % 100 >= 11 && n % 100 <= 13 ? 'th' : ['th', 'st', 'nd', 'rd'][n % 10] || 'th'}`;

/**
 * The opening line and structured record for a sitting.
 * @param {Object} session The session just opened.
 * @param {Object} tally Result of `tally(firstBallots, proposal)`.
 * @returns {{text: string, data: Object}} Line and data for the log.
 */
export function openingMinutes(session, tally) {
  const { proposal, members, firstBallots, sitting } = session;
  const leading = proposal.options.find((o) => o.id === tally.leading);
  const holdouts = [];
  const ballots = [];
  for (const ballot of firstBallots) {
    const member = members.find((m) => m.id === ballot.id);
    if (!member) continue;
    const option = proposal.options.find((o) => o.id === ballot.choice);
    const reason = voteReason(member, option || proposal.options[0], ballot);
    ballots.push({ id: member.id, name: member.name, choice: ballot.choice, label: option ? option.label : '—', confidence: Math.round((ballot.confidence || 0) * 100) / 100, reason });
    if (ballot.choice !== tally.leading) holdouts.push({ id: member.id, name: member.name, label: option ? option.label : '—', reason });
  }

  const again = sitting > 1 ? ` — ${ordinal(sitting)} sitting on this` : '';
  const room = `${tally.top} of ${firstBallots.length} for “${leading ? leading.label : '—'}”`;
  const against = holdouts.length
    ? ` Holding against the room: ${holdouts.map((h) => `${h.name} (${h.label}: ${h.reason})`).join('; ')}.`
    : ' The room is of one mind.';
  return {
    text: `The council convenes on ${proposal.title}${again}. ${room}.${against}`,
    data: { proposal: proposal.id, title: proposal.title, sitting, leading: tally.leading, counts: tally.counts, ballots, holdouts: holdouts.map((h) => h.id) },
  };
}

/**
 * The closing line and record for a sitting.
 * @param {Object} session The resolved session.
 * @param {string} outcome One of OUTCOME.
 * @param {Object|null} option The option enacted, when any.
 * @param {number} standing Leader standing after the sitting.
 * @returns {{text: string, data: Object}} Line and data for the log.
 */
export function closingMinutes(session, outcome, option, standing) {
  const sitting = session.sitting > 1 ? ` (${ordinal(session.sitting)} sitting)` : '';
  const text = option
    ? `Enacted: ${option.label} — ${outcome}${sitting}.`
    : `No decision on ${session.proposal.title}${sitting}.`;
  return { text, data: { proposal: session.proposal.id, sitting: session.sitting, outcome, enacted: option ? option.id : null, standing: Math.round(standing * 100) / 100, round: session.round } };
}
