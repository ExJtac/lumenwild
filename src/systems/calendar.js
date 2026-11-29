/**
 * @file The settlement's calendar: days into weeks, months and years.
 *
 * Time is in-game seconds since founding (`society.elapsed`); a day is
 * `DAY_LENGTH * TIME_SCALE` of them. Seven days make a week, four weeks a
 * month, twelve months a year — a simple civil calendar the viewer can read at
 * a glance, used by the HUD, the roster, the assembly and the log stamps.
 *
 * @module systems/calendar
 */

/** Days in a week. @type {number} */
export const WEEK_DAYS = 7;
/** Weeks in a month. @type {number} */
export const MONTH_WEEKS = 4;
/** Months in a year. @type {number} */
export const YEAR_MONTHS = 12;

/** Month names, plain and seasonal. @type {ReadonlyArray<string>} */
export const MONTHS = Object.freeze(['Thaw', 'Sowing', 'Greening', 'Highsun', 'Haying', 'Harvest', 'Fall', 'Frost', 'Deepcold', 'Stillness', 'Melt', 'Stirring']);

/** Day names. @type {ReadonlyArray<string>} */
export const DAYS = Object.freeze(['Firstday', 'Twoday', 'Midweek', 'Fourday', 'Fiveday', 'Restday', 'Marketday']);

/**
 * Break elapsed time into calendar parts.
 * @param {number} t In-game seconds since founding.
 * @param {number} daySeconds In-game seconds per day.
 * @returns {{dayIndex: number, day: number, week: number, month: number, year: number, dayOfWeek: number, dayOfMonth: number, weekOfMonth: number, hour: number, minute: number, monthName: string, dayName: string}} Calendar parts (all 1-based except dayIndex, dayOfWeek).
 */
export function calendar(t, daySeconds) {
  const safe = Math.max(0, t || 0);
  const dayIndex = Math.floor(safe / daySeconds);
  const frac = (safe % daySeconds) / daySeconds;
  const minutes = Math.floor(frac * 24 * 60);
  const monthDays = WEEK_DAYS * MONTH_WEEKS;
  const yearDays = monthDays * YEAR_MONTHS;
  const year = Math.floor(dayIndex / yearDays) + 1;
  const dayOfYear = dayIndex % yearDays;
  const month = Math.floor(dayOfYear / monthDays) + 1;
  const dayOfMonth = (dayOfYear % monthDays) + 1;
  const weekOfMonth = Math.floor((dayOfMonth - 1) / WEEK_DAYS) + 1;
  const dayOfWeek = dayIndex % WEEK_DAYS;
  return {
    dayIndex, day: dayIndex + 1, week: Math.floor(dayIndex / WEEK_DAYS) + 1, month, year,
    dayOfWeek, dayOfMonth, weekOfMonth, hour: Math.floor(minutes / 60), minute: minutes % 60,
    monthName: MONTHS[month - 1], dayName: DAYS[dayOfWeek],
  };
}

/**
 * The long form: "Year 1 · Thaw (month 1) · week 2 · day 9 (Twoday)".
 * @param {number} t In-game seconds. @param {number} daySeconds Seconds per day.
 * @returns {string} Readable date.
 */
export function longDate(t, daySeconds) {
  const c = calendar(t, daySeconds);
  return `Year ${c.year} · ${c.monthName} (month ${c.month}) · week ${c.week} · day ${c.day} (${c.dayName})`;
}

/**
 * The short form for the HUD: "Y1 M1 W2 · Day 9 · 14:05".
 * @param {number} t In-game seconds. @param {number} daySeconds Seconds per day.
 * @returns {string} Compact date and time.
 */
export function shortDate(t, daySeconds) {
  const c = calendar(t, daySeconds);
  return `Y${c.year} M${c.month} W${c.week} · Day ${c.day} · ${String(c.hour).padStart(2, '0')}:${String(c.minute).padStart(2, '0')}`;
}

/**
 * How long the settlement has stood, in words: "3 weeks, 2 days".
 * @param {number} t In-game seconds. @param {number} daySeconds Seconds per day.
 * @returns {string} Elapsed time.
 */
export function ageOf(t, daySeconds) {
  const c = calendar(t, daySeconds);
  const parts = [];
  const years = c.year - 1, months = c.month - 1, weeks = c.weekOfMonth - 1, days = (c.dayOfMonth - 1) % WEEK_DAYS;
  if (years) parts.push(`${years} year${years > 1 ? 's' : ''}`);
  if (months) parts.push(`${months} month${months > 1 ? 's' : ''}`);
  if (weeks) parts.push(`${weeks} week${weeks > 1 ? 's' : ''}`);
  parts.push(`${days} day${days === 1 ? '' : 's'}`);
  return parts.join(', ');
}
