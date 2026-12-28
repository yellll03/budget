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
  if (repeats === 'semimonthly') return nextPayday({ repeats, pay_day: day }, date);
  return addMonths(date, 1, day);
}

// ---------- Paydays ----------

/** "15,30" as [15, 30], or null when it isn't `count` days of a month, smallest first. */
export function readDays(text, count) {
  const days = String(text ?? '').split(',').map(Number);
  const fine = days.length === count && days.every((day, i) => Number.isInteger(day) && day >= 1 && day <= 31 && (!i || day > days[i - 1]));
  return fine ? days : null;
}

/** The days of the month someone is paid on. Sources saved before paydays could be chosen only have one of them. */
export function payDaysOf(source) {
  if (source.repeats !== 'monthly' && source.repeats !== 'semimonthly') return null;
  const chosen = readDays(source.pay_days, source.repeats === 'monthly' ? 1 : 2);
  if (chosen) return chosen;
  const day = source.pay_day ?? (source.next_date ? dayOf(source.next_date) : 1);
  if (source.repeats === 'monthly') return [day];
  return day >= 30 ? [15, day] : day === 15 ? [15, 30] : day < 15 ? [day, day + 15] : [day - 15, day];
}

const beforeWeekend = (date) => addDays(date, { 6: -1, 0: -2 }[dayOfWeek(date)] ?? 0);

/** The first payday after a date. In a short month, the 30th is its last day. `early` means paid on Friday when it is on a weekend. */
export function nextPayday(source, after) {
  if (source.repeats === 'irregular') return null;
  if (source.repeats === 'weekly') return addDays(after, 7);
  const days = payDaysOf(source);
  const month = `${after.slice(0, 7)}-01`;
  return [0, 1, 2].flatMap((n) => days.map((day) => addMonths(month, n, day)))
    .map((date) => (source.early ? beforeWeekend(date) : date)).filter((date) => date > after).sort()[0];
}
