// Date helpers. Every date in the app is a plain "YYYY-MM-DD" string, so there
// are no time zone surprises. The maths is done in UTC for the same reason.

const DAY = 86_400_000;
const toMs = (date) => Date.parse(`${date}T00:00:00Z`);
const toDate = (ms) => new Date(ms).toISOString().slice(0, 10);

export function isDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const ms = toMs(value);
  return !Number.isNaN(ms) && toDate(ms) === value; // rejects 2026-02-30
}

/** Today in the given time zone. A hosted server runs on UTC, eight hours behind Manila. */
export function todayIn(timeZone, now = new Date()) {
  const parts = new Intl.DateTimeFormat('en-US', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(now);
  const get = (type) => parts.find((part) => part.type === type).value;
  return `${get('year')}-${get('month')}-${get('day')}`;
}

export const addDays = (date, days) => toDate(toMs(date) + days * DAY);
export const daysBetween = (from, to) => Math.round((toMs(to) - toMs(from)) / DAY);

/** First day of the week that contains `date`. weekStart: 0 = Sunday, 1 = Monday... */
export function startOfWeek(date, weekStart) {
  const weekday = new Date(toMs(date)).getUTCDay();
  return addDays(date, -((weekday - weekStart + 7) % 7));
}

/** Next due date of a repeating bill. dueDay keeps a "31st" bill on the 31st after February. */
export function nextDue(date, repeats, dueDay) {
  if (repeats === 'weekly') return addDays(date, 7);
  const [year, month] = date.split('-').map(Number);
  const lastDay = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  return toDate(Date.UTC(year, month, Math.min(dueDay, lastDay)));
}
