/**
 * @file The wall clock as a sky phase. Pure, so the always-on host and the
 * browser read the same hour from the same rule.
 * @module systems/clock
 */

/**
 * The time of day right now as a cycle phase: local midnight 0, noon 0.5.
 * @param {Date} [date] The moment to read; defaults to now.
 * @returns {number} Phase 0..1.
 */
export function wallPhase(date = new Date()) {
  return (date.getHours() * 3600 + date.getMinutes() * 60 + date.getSeconds()) / 86400;
}
