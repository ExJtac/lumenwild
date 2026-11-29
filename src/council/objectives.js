/**
 * @file Objectives: what a carried proposal becomes, and how its wording maps
 * onto an action the scorer knows.
 *
 * An objective is an idea in force for a day, not an order. The only thing the
 * autopilot reads from it is `action`, inferred here from plain words.
 *
 * @module council/objectives
 */

/** In-game seconds per day. @type {number} */
export const DAY = 1440;

/** Keyword to action, first match wins. @type {ReadonlyArray<[RegExp, string]>} */
const ACTION_KEYWORDS = Object.freeze([
  [/\b(forag\w*|food|eat\w*|hungry|hunger|moss)\b/i, 'forage'],
  [/\b(timber|wood\w*|emberwood|log\w*|fell\w*)\b/i, 'timber'],
  [/\b(stone|quarr\w*|chalkrib|rock\w*)\b/i, 'quarry'],
  [/\b(lumen|delv\w*)\b/i, 'delve'],
  [/\b(build\w*|wall\w*|roof\w*|house\w*|shelter|storehouse|hall)\b/i, 'build'],
  [/\b(watch\w*|guard\w*|patrol\w*|perimeter)\b/i, 'patrol'],
  [/\b(explor\w*|scout\w*|ridge|beyond|chart\w*|map\w*)\b/i, 'explore'],
  [/\b(water|well|drink\w*|thirst\w*)\b/i, 'drink'],
]);

/**
 * Infer which action an objective names from its wording.
 * @param {string} text Title and detail together.
 * @returns {string|null} Action id, or null when nothing matches.
 */
export function inferAction(text) {
  const s = String(text || '');
  for (const [re, action] of ACTION_KEYWORDS) if (re.test(s)) return action;
  return null;
}

/**
 * A comparable key for a title, so near-identical proposals dedupe.
 * @param {string} title Proposal title.
 * @returns {string} Normalised key.
 */
export const titleKey = (title) => String(title || '').toLowerCase().replace(/[^a-z0-9 ]+/g, ' ').replace(/\s+/g, ' ').trim();

/**
 * Whether two titles are near enough to be the same proposal.
 * @param {string} a One title.
 * @param {string} b Another.
 * @returns {boolean} True when one contains the other after normalising.
 */
export function sameTitle(a, b) {
  const ka = titleKey(a), kb = titleKey(b);
  return ka === kb || ka.includes(kb) || kb.includes(ka);
}

/**
 * Turn a carried envelope item into an objective in force for a day.
 * @param {Object} item Envelope item: { id, title, detail, from }.
 * @param {number} now In-game seconds.
 * @returns {{id:string,text:string,from:string,at:number,until:number,action:string|null}} The objective.
 */
export function makeObjective(item, now) {
  return { id: item.id, text: item.title, from: item.from, at: now, until: now + DAY, action: inferAction(`${item.title} ${item.detail}`) };
}
