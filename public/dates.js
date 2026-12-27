// Date helpers shared by the page and the server. Dates are "YYYY-MM-DD" text and
// the maths is done in UTC, so time zones can never shift a date by a day.

const DAY = 86_400_000;
const toMs = (date) => Date.parse(`${date}T00:00:00Z`);
const toDate = (ms) => new Date(ms).toISOString().slice(0, 10);
const make = (year, month, day) => toDate(Date.UTC(year, month - 1, day));

export function isDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const ms = toMs(value);
  return !Number.isNaN(ms) && toDate(ms) === value; // rejects 2026-02-30
}

export const addDays = (date, days) => toDate(toMs(date) + days * DAY);
export const daysBetween = (from, to) => Math.round((toMs(to) - toMs(from)) / DAY);
export const dayOfWeek = (date) => new Date(toMs(date)).getUTCDay();
export const dayOf = (date) => Number(date.slice(8));

export function startOfWeek(date, weekStart) {
  return addDays(date, -((dayOfWeek(date) - weekStart + 7) % 7));
}

/** Same day in a later month, kept inside short months: the 31st becomes 28 February. */
export function addMonths(date, months, day = dayOf(date)) {
  const [year, month] = date.split('-').map(Number);
  const last = new Date(Date.UTC(year, month - 1 + months + 1, 0)).getUTCDate();
  return make(year, month + months, Math.min(day, last));
}

/** Next date of something that repeats. `day` keeps a "31st" on the 31st after February. */
export function nextDate(date, repeats, day = dayOf(date)) {
  if (repeats === 'weekly') return addDays(date, 7);
  if (repeats === 'semimonthly') {
    return dayOf(date) <= 15 ? addMonths(date, 0, dayOf(date) + 15) : addMonths(date, 1, Math.max(1, dayOf(date) - 15));
  }
  return addMonths(date, 1, day);
}
