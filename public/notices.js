// What the bell shows: the things that need the person now, worked out from their records. Nothing is stored.
import { cycleEnded } from './checks.js';
import { addDays, daysBetween } from './dates.js';
import { dueIn, money, shortDate } from './format.js';

const SOON = 3; // days ahead

/** Pay added by itself in the last week and not looked at yet. Older pay is taken as right. */
export const paysToCheck = (state) => state.transactions.filter((t) => t.auto_on && t.auto_on >= addDays(state.today, -7));

/**
 * Most urgent first. `key` changes when something becomes more urgent, so it counts as new again.
 * `open` is the sheet that deals with it, or `go` the page. `owed` is what a bill or card still asks for.
 */
export function noticesFor(state, view) {
  const list = [];
  const add = (rank, key, notice) => list.push({ rank, key, ...notice });
  const stage = (days) => (days < 0 ? 'late' : days === 0 ? 'today' : 'soon');
  const lower = (text) => text.replace(/^D/, 'd');

  for (const { bill, due, left, days } of view.due.filter((d) => d.current && d.days <= SOON)) {
    add(days, `bill-${bill.id}-${due}-${stage(days)}`, { owed: left, title: bill.name, text: `${money(left)}, ${lower(dueIn(days, due))}`, tone: days < 0 ? 'late' : 'soon', label: 'Pay', open: ['pay', { bill }] });
  }
  for (const card of view.accounts.filter((a) => a.due && a.counted)) {
    const days = daysBetween(state.today, card.due);
    if (days <= SOON) add(days, `card-${card.id}-${card.due}-${stage(days)}`, { owed: card.owed, icon: 'card', title: card.name, text: `${money(card.owed)}, ${lower(dueIn(days, card.due))}`, tone: 'soon', label: 'Pay', open: ['transfer', { to: card.id }] });
  }
  for (const entry of paysToCheck(state)) {
    add(0, `pay-${entry.id}`, { icon: 'income', title: `Your ${entry.note} came in`, text: `${money(entry.amount)} added ${entry.date === state.today ? 'today' : `on ${shortDate(entry.date)}`}`, label: 'Check', open: ['pay-came', { entry }] });
  }
  for (const source of state.income.filter((s) => s.next_date && s.next_date <= state.today)) {
    add(0, `income-${source.id}-${source.next_date}`, { icon: 'income', title: `Did you receive your ${source.name}?`, text: `Expected ${source.next_date === state.today ? 'today' : `on ${shortDate(source.next_date)}`}`, label: 'Record', open: ['receive', { source }] });
  }
  for (const note of state.notes.filter((n) => !n.done && n.date === state.today)) {
    add(0, `note-${note.id}-${note.date}`, { icon: 'calendar', title: note.title, text: 'Your note for today', label: 'View', open: ['note', { note }] });
  }
  if (cycleEnded(state, view)) {
    add(1, `cycle-${view.cycle.end}`, { icon: 'calendar', title: 'Start a new budget cycle', text: `The last one ended on ${shortDate(view.cycle.end)}`, label: 'Start', open: ['cycle', { renew: true }] });
  }
  for (const category of view.categories.filter((c) => c.plan && c.left < 0)) {
    add(2, `over-${category.id}-${view.cycle.start}`, { title: category.name, text: `${money(-category.left)} over its budget`, tone: 'late', label: 'View', go: ['budget', 'plan'] });
  }
  return list.sort((a, b) => a.rank - b.rank);
}

/** The list under its headings: what can't wait, what is coming, and budgets that were passed. */
export function noticeGroups(list) {
  const group = (n) => (n.key.startsWith('over-') ? 'Over Budget' : n.rank <= 0 || n.key.startsWith('cycle-') ? 'Do Now' : 'Coming Up');
  return ['Do Now', 'Coming Up', 'Over Budget'].map((title) => [title, list.filter((n) => group(n) === title)]).filter(([, items]) => items.length);
}

// Which ones this person has already looked at, kept in this browser only.
const place = (who) => `montra-seen-${who}`;
export function seenBy(who) {
  try { const keys = JSON.parse(localStorage.getItem(place(who))); return Array.isArray(keys) ? keys : []; } catch { return []; }
}
export function markSeen(who, notices) {
  const keys = notices.map((n) => n.key);
  try { localStorage.setItem(place(who), JSON.stringify(keys)); } catch { /* storage is off: they count as new next time */ }
  return keys;
}
