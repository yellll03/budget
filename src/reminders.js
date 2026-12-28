// Decides what to remind someone about, and sends it to their devices once a day.

import { addDays, hourIn } from './dates.js';
import { obligations } from '../public/money.js';

const FROM = 8; // in the morning
const UNTIL = 21; // nobody is woken up if the server was down all day

/**
 * Today's reminders for one person, as short sentences. Amounts are left out, because a phone shows
 * notifications while it is locked. An overdue bill comes up the day after, then once a week.
 */
export function remindersFor(state) {
  if (state.settings.sample) return [];
  const lines = [];
  const seen = new Set();
  for (const { bill, days } of obligations(state, addDays(state.today, 1))) {
    if (seen.has(bill.id)) continue; // a weekly bill can be late more than once
    seen.add(bill.id);
    if (days < 0 && -days % 7 === 1) lines.push(`${bill.name} is overdue`);
    if (days === 0) lines.push(`${bill.name} is due today`);
    if (days === 1) lines.push(`${bill.name} is due tomorrow`);
  }
  for (const source of state.income) if (source.next_date === state.today) lines.push(`${source.name} is expected today`);
  for (const t of state.transactions) if (t.auto_on === state.today) lines.push(`${t.note} was added today`);
  return lines;
}

export function toMessage(lines) {
  if (lines.length === 1) return { title: lines[0], body: 'Open Montra to see the details.', link: '/#calendar' };
  const shown = lines.slice(0, 4);
  if (lines.length > shown.length) shown.push(`and ${lines.length - shown.length} more`);
  return { title: `${lines.length} reminders from Montra`, body: shown.join('\n'), link: '/#calendar' };
}

/** Returns send(token, message): true when sent, false when that device no longer wants them. */
export function createPush({ projectId, call }) {
  return async function send(token, message) {
    try {
      await call(`https://fcm.googleapis.com/v1/projects/${projectId}/messages:send`, {
        method: 'POST', body: { message: { token, data: message, webpush: { headers: { TTL: '43200' } } } },
      });
      return true;
    } catch (error) {
      if (error.reason === 'UNREGISTERED' || error.reason === 'SENDER_ID_MISMATCH') return false;
      throw error;
    }
  };
}

export function createReminders({ accounts, send, today, timeZone, now = () => new Date() }) {
  let busy = false;

  async function remind(userId, day) {
    const { state } = await accounts.withBudget(userId, (budget) => budget.getState());
    const lines = remindersFor(state);
    accounts.markReminded(userId, day); // first, so a restart halfway never sends them twice
    if (!lines.length) return;
    const results = await Promise.allSettled(accounts.devicesOf(userId).map(async (token) => {
      if (!(await send(token, toMessage(lines)))) accounts.removeDevice(token);
    }));
    const failed = results.filter((result) => result.status === 'rejected');
    if (!failed.length) return;
    console.error(`${failed.length} of ${results.length} reminders could not be sent.`, failed[0].reason.message);
    if (failed.length === results.length) accounts.markReminded(userId, null); // nobody got it: try again
  }

  /** Safe to call often. Each person is looked at once a day. */
  async function check() {
    const hour = hourIn(timeZone, now());
    if (busy || hour < FROM || hour >= UNTIL) return;
    busy = true;
    try {
      const day = today();
      for (const userId of accounts.peopleToRemind(day)) {
        try { await remind(userId, day); } catch (error) { console.error('A reminder was put off.', error.message); }
      }
    } finally { busy = false; }
  }
  return { check, start: () => { check(); return setInterval(check, 10 * 60_000).unref(); } };
}
