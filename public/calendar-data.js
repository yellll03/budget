// What belongs on each day of the calendar, worked out from the person's records.
import { addDays, daysBetween, nextDate } from './dates.js';
import { obligations } from './money.js';

/** A map of date -> { bills, paid, income, received, goals, notes, spent } from `start` to `end`. */
export function calendarDays(state, start, end) {
  const days = new Map();
  const on = (date) => {
    if (!days.has(date)) days.set(date, { bills: [], paid: [], income: [], received: [], goals: [], notes: [], spent: 0 });
    return days.get(date);
  };
  const inside = (date) => date >= start && date <= end;

  for (const item of obligations(state, end)) if (inside(item.due)) on(item.due).bills.push(item);
  for (const source of state.income) {
    let date = source.next_date;
    for (let i = 0; date && date <= end && i < 400; i++) {
      if (inside(date)) on(date).income.push({ source, date, current: i === 0 });
      date = source.repeats === 'irregular' ? null : nextDate(date, source.repeats, source.pay_day ?? undefined);
    }
  }
  for (const goal of state.goals) if (goal.deadline && inside(goal.deadline)) on(goal.deadline).goals.push(goal);
  for (const note of state.notes) if (note.date && inside(note.date)) on(note.date).notes.push(note);
  for (const t of state.transactions) {
    if (!inside(t.date)) continue;
    if (t.type === 'income') on(t.date).received.push(t);
    else {
      if (t.bill_due) on(t.date).paid.push(t);
      on(t.date).spent += t.amount;
    }
  }
  return days;
}

/** Up to three things worth looking forward to, soonest first. */
export function lookAhead(state, view) {
  const list = [];
  const income = state.income.filter((s) => s.next_date && s.next_date > state.today).sort((a, b) => (a.next_date < b.next_date ? -1 : 1))[0];
  if (income) list.push({ kind: 'income', title: income.name, date: income.next_date, amount: income.amount });
  const note = state.notes.filter((n) => !n.done && n.date && n.date >= state.today).sort((a, b) => (a.date < b.date ? -1 : 1))[0];
  if (note) list.push({ kind: 'note', title: note.title, date: note.date, color: note.color });
  const goal = view.goals.filter((g) => g.left > 0 && g.deadline && g.deadline >= state.today).sort((a, b) => (a.deadline < b.deadline ? -1 : 1))[0];
  if (goal) list.push({ kind: 'goal', title: goal.name, date: goal.deadline, amount: goal.left });
  return list.map((item) => ({ ...item, days: daysBetween(state.today, item.date) })).sort((a, b) => a.days - b.days);
}

/** Whole weeks that cover one month. */
export function monthGrid(month, weekStart) {
  const first = `${month}-01`;
  const weekday = new Date(`${first}T00:00:00Z`).getUTCDay();
  const start = addDays(first, -((weekday - weekStart + 7) % 7));
  const next = nextDate(first, 'monthly', 1);
  const weeks = Math.ceil(daysBetween(start, next) / 7);
  return Array.from({ length: weeks * 7 }, (_, i) => addDays(start, i));
}
