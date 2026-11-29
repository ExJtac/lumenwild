/**
 * @file The one scoring helper every action file shares.
 * @module agents/score
 */

/**
 * Scale a shortfall into a want. Squared so mild needs stay quiet and urgent
 * ones shout.
 * @param {number} value Need value, 0..1.
 * @returns {number} Want, 0..1.
 */
export const want = (value) => {
  const shortfall = 1 - Math.max(0, Math.min(1, value));
  return shortfall * shortfall;
};
