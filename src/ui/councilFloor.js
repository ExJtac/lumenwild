/**
 * @file The council floor: six seats, their positions, and their words.
 *
 * Renders into the panel's `floor` and `stage` nodes. Split out of
 * `councilPanel.js` so the chamber shell stays small while the floor can grow
 * to show notes, morale and the chief of staff's seat.
 *
 * @module ui/councilFloor
 */

import { el } from './dom.js';
import { voteReason, movedLine, heldLine } from '../systems/dialogue.js';
import { TIME_SCALE } from '../core/constants.js';

/**
 * Render the members, their positions and their words for the current phase.
 * @param {import('./councilPanel.js').CouncilPanel} panel The chamber panel.
 * @returns {void}
 */
export function renderCouncilFloor(panel) {
  const session = panel.session;
  panel.floor.textContent = '';
  const reconvened = session.reconvenedBallots;
  const ballots = reconvened || session.firstBallots;

  // The council is never blocked on the Leader: say how long the floor is open
  // for, so a directive reads as an option taken rather than a duty owed.
  const left = Math.max(0, Math.ceil((session.deliberation || 0) / TIME_SCALE / 60));
  panel.stage.textContent = !session.leaderChoice
    ? `The council has spoken. They proceed on their own count in ${left} min unless you speak.`
    : reconvened
      ? 'Reconvened in light of your directive.'
      : '';

  for (const ballot of ballots) {
    const member = session.members.find((m) => m.id === ballot.id);
    if (!member) continue;
    const option = session.proposal.options.find((o) => o.id === ballot.choice);
    const first = session.firstBallots.find((b) => b.id === ballot.id);

    const row = el('article', 'council-member');
    if (ballot.moved) row.classList.add('is-moved');
    if (ballot.held && !ballot.aligned) row.classList.add('is-held');
    if (ballot.aligned) row.classList.add('is-aligned');

    const seat = el('button', 'council-seat');
    seat.type = 'button';
    seat.style.setProperty('--accent', `#${member.persona.palette[1].toString(16).padStart(6, '0')}`);
    seat.append(
      el('strong', 'council-name', member.name),
      el('span', 'council-role', `${member.persona.epithet} · ${member.role} · ${member.mood}`),
    );
    seat.addEventListener('click', () => panel.hooks.onFocus && panel.hooks.onFocus(member.id));

    const stance = el('div', 'council-stance');
    stance.append(el('span', 'council-vote', option ? option.label : '—'));

    let line;
    if (reconvened && ballot.moved) line = movedLine(member, ballot);
    else if (reconvened && ballot.held && !ballot.aligned) line = heldLine(member, ballot);
    else line = voteReason(member, option || session.proposal.options[0], first);

    const quote = el('p', 'council-line', line);
    quote.dataset.speaker = member.id;
    stance.append(quote);

    if (reconvened && ballot.moved) {
      const was = session.proposal.options.find((o) => o.id === ballot.wasChoice);
      stance.append(el('span', 'council-shift', `moved from “${was ? was.label : '—'}”`));
    }
    if (reconvened && ballot.held && !ballot.aligned) {
      stance.append(el('span', 'council-shift', 'refused to move'));
    }

    row.append(seat, stance);
    panel.floor.append(row);
  }

  const counts = (reconvened ? session.resolution : session.firstTally) || null;
  if (counts) {
    const support = reconvened ? session.resolution.support : 0;
    const summary = el('p', 'council-tally');
    summary.textContent = reconvened
      ? `${support} of ${ballots.length} behind your directive. ${session.resolution.majority} needed.`
      : `Opening round: ${ballots.length} positions on the floor.`;
    panel.floor.append(summary);
  }
}
