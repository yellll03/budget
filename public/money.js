// Every figure Montra shows is worked out here, from the person's own records.
// Nothing in this file guesses, and the assistant only ever reads these results.
// Amounts are whole centavos.

import { addDays, addMonths, daysBetween, nextDate, startOfWeek } from './dates.js';

const sum = (list, pick = (x) => x) => list.reduce((total, item) => total + pick(item), 0);
const within = (date, period) => date >= period.start && date <= period.end;

// ---------- The money cycle ----------

export function cycleAt(settings, date) {
  const { cycle_type: type } = settings;
  if (type === 'weekly') {
    const start = startOfWeek(date, settings.week_start);
    return { type, start, end: addDays(start, 6) };
  }
  if (type === 'semimonthly') {
    const first = `${date.slice(0, 7)}-01`;
    return date.slice(8) <= '15'
      ? { type, start: first, end: addDays(first, 14) }
      : { type, start: addDays(first, 15), end: addDays(addMonths(first, 1), -1) };
  }
  if (type === 'custom' || type === 'irregular') {
    return { type, start: settings.cycle_start, end: settings.cycle_end };
  }
  let start = `${date.slice(0, 7)}-${String(settings.cycle_day).padStart(2, '0')}`; // 1 to 28
  if (start > date) start = addMonths(start, -1);
  return { type: 'monthly', start, end: addDays(addMonths(start, 1), -1) };
}

/** How much of a "per week" or "per month" amount belongs to one cycle. */
export function forCycle(amount, every, cycle) {
  if (!amount) return 0;
  const days = daysBetween(cycle.start, cycle.end) + 1;
  let share;
  if (every === 'week') share = days / 7;
  else share = { monthly: 1, semimonthly: 1 / 2, weekly: 12 / 52 }[cycle.type] ?? days / (365 / 12);
  return share === 1 ? amount : Math.round((amount * share) / 100) * 100; // to the whole peso
}

/**
 * The last day today's money has to cover: the day before the next expected income,
 * or the end of the cycle when no later income is expected.
 */
export function lastsUntil(state, cycle) {
  if (cycle.type === 'custom' || cycle.type === 'irregular') return cycle.end >= state.today ? cycle.end : state.today;
  const next = state.income.filter((s) => s.next_date && s.next_date > state.today).map((s) => s.next_date).sort()[0];
  if (next) return addDays(next, -1);
  return cycle.end;
}

// ---------- Bills, subscriptions and installments ----------

/** Splits a total so the payments add up exactly; odd centavos go to the first ones. */
export function splitPayments(total, count) {
  const base = Math.floor(total / count);
  return Array.from({ length: count }, (_, i) => base + (i < total % count ? 1 : 0));
}

export const amountDue = (bill, made = bill.payments_made) =>
  bill.kind === 'installment' ? splitPayments(bill.total, bill.payments)[Math.min(made, bill.payments - 1)] : bill.amount;

export const paidTowards = (state, bill, due = bill.due_date) =>
  sum(state.transactions.filter((t) => t.bill_id === bill.id && t.bill_due === due), (t) => t.amount);

/** Unpaid payments up to a date, overdue ones included. */
export function obligations(state, until) {
  const list = [];
  for (const bill of state.bills) {
    if (bill.paid) continue;
    let due = bill.due_date;
    let made = bill.payments_made;
    for (let i = 0; due <= until && i < 400; i++) {
      const amount = amountDue(bill, made);
      const paid = i === 0 ? paidTowards(state, bill) : 0;
      list.push({ bill, due, amount, paid, left: Math.max(0, amount - paid), current: i === 0, days: daysBetween(state.today, due) });
      made += 1;
      if (bill.repeats === 'never' || (bill.kind === 'installment' && made >= bill.payments)) break;
      due = nextDate(due, bill.repeats, bill.due_day);
    }
  }
  return list.filter((item) => item.left > 0).sort((a, b) => (a.due < b.due ? -1 : a.due > b.due ? 1 : a.bill.id - b.bill.id));
}

// ---------- Goals ----------

export const savedIn = (state, goalId, period) =>
  sum(state.moves.filter((m) => m.goal_id === goalId && (!period || within(m.date, period))), (m) => m.amount);

export function goalProgress(state, goal, cycle) {
  const saved = savedIn(state, goal.id);
  const left = Math.max(0, goal.target - saved);
  const planned = left > 0 || savedIn(state, goal.id, cycle) > 0 ? forCycle(goal.plan, 'month', cycle) : 0;
  const putIn = savedIn(state, goal.id, cycle);
  const stillToSave = Math.min(left, Math.max(0, planned - putIn));

  // This month counts while its contribution is still to come.
  const month = `${state.today.slice(0, 7)}-01`;
  const firstMonth = stillToSave > 0 || !goal.plan ? month : addMonths(month, 1);
  const finish = left > 0 && goal.plan ? addMonths(firstMonth, Math.ceil(left / goal.plan) - 1) : null;
  let suggested = null;
  if (left > 0 && goal.deadline && goal.deadline >= state.today) {
    const [y1, m1] = firstMonth.split('-').map(Number);
    const [y2, m2] = goal.deadline.split('-').map(Number);
    suggested = Math.ceil(left / Math.max(1, (y2 - y1) * 12 + m2 - m1 + 1) / 100) * 100;
  }
  return {
    ...goal, saved, left, planned, put_in: putIn, still_to_save: stillToSave, finish, suggested,
    late: Boolean(finish && goal.deadline && finish.slice(0, 7) > goal.deadline.slice(0, 7)),
  };
}

// ---------- Accounts ----------

/**
 * What each account holds, and what is left over once everyone's money has a place.
 *   loose       everyday money not in any account (below zero when spending was recorded without one)
 *   loose_goals goal money not in any account
 *   net         what is counted, less the bills that are already owed
 */
export function accountBalances(state, cash, reserved) {
  const { accounts = [], transfers = [] } = state;
  const list = accounts.map((account) => {
    const { id } = account;
    const forGoals = sum(state.moves.filter((m) => m.kept_in === id), (m) => m.amount);
    const balance = account.opening + forGoals
      + sum(state.transactions.filter((t) => t.account_id === id), (t) => (t.type === 'income' ? t.amount : -t.amount))
      - sum(state.moves.filter((m) => m.account_id === id), (m) => m.amount)
      + sum(transfers.filter((t) => t.to_id === id), (t) => t.amount)
      - sum(transfers.filter((t) => t.from_id === id), (t) => t.amount);
    return { ...account, balance, for_goals: forGoals, free: balance - forGoals };
  });
  const total = (rows) => sum(rows, (a) => a.balance);
  const everyday = list.filter((a) => a.use === 'everyday');
  const savings = list.filter((a) => a.use === 'savings');
  const loose = cash - total(everyday);
  const looseGoals = sum(state.moves.filter((m) => m.kept_in == null), (m) => m.amount);
  const all = total(list) + loose + looseGoals;
  const notCounted = total(list.filter((a) => !a.counted));
  return {
    accounts: list, loose, loose_goals: looseGoals, all_money: all, not_counted: notCounted, net: all - notCounted - reserved,
    net_savings_part: total(savings.filter((a) => a.counted)) + looseGoals,
    net_everyday_part: total(everyday.filter((a) => a.counted)) + loose - reserved,
  };
}

// ---------- The whole picture ----------

export function overview(state) {
  const cycle = cycleAt(state.settings, state.today);
  const until = lastsUntil(state, cycle);
  const inCycle = state.transactions.filter((t) => within(t.date, cycle));
  const total = (list, type) => sum(list.filter((t) => t.type === type), (t) => t.amount);

  const protectedSavings = sum(state.moves, (m) => m.amount);
  // Money moved to savings leaves cash once, here. It is never also an expense.
  const cash = state.settings.opening_cash + total(state.transactions, 'income') - total(state.transactions, 'expense') - protectedSavings
    + sum(state.transfers ?? [], (t) => t.cash_change);

  const due = obligations(state, until);
  const reserved = sum(due, (item) => item.left);
  const goals = state.goals.map((goal) => goalProgress(state, goal, cycle));
  const toSave = sum(goals, (goal) => goal.still_to_save);
  const safe = cash - reserved - toSave;
  const days = Math.max(1, daysBetween(state.today, until) + 1);

  const everyday = inCycle.filter((t) => t.type === 'expense' && !t.bill_due);
  const categories = state.categories.map((category) => {
    const spent = sum(everyday.filter((t) => t.category_id === category.id), (t) => t.amount);
    const plan = forCycle(category.plan, category.plan_every, cycle);
    return { ...category, spent, cycle_plan: plan, left: plan - spent };
  });
  const everydayPlan = sum(categories, (c) => c.cycle_plan);
  const everydayLeft = sum(categories, (c) => Math.max(0, c.left));
  const billsPaid = total(inCycle.filter((t) => t.bill_due), 'expense');

  return {
    ...accountBalances(state, cash, reserved),
    cycle, until, days, cash, reserved, to_save: toSave, safe,
    per_day: safe > 0 ? Math.floor(safe / days) : 0,
    received: total(inCycle, 'income'), spent: total(inCycle, 'expense'), protected_savings: protectedSavings,
    due, goals, categories,
    uncategorised: sum(everyday.filter((t) => t.category_id == null), (t) => t.amount),
    everyday_plan: everydayPlan, everyday_spent: sum(everyday, (t) => t.amount),
    bills_paid: billsPaid, bills_plan: billsPaid + reserved,
    savings_plan: sum(goals, (g) => Math.max(g.planned, g.put_in)),
    unplanned: safe - everydayLeft, // money with no job yet; negative when plans add up to more than there is
  };
}

/** What a purchase does, before anyone commits to it. Fees are only what the person typed. */
export function purchase(state, { price, fees = 0, payments = 1 }) {
  const view = overview(state);
  const total = price + fees;
  const schedule = splitPayments(total, payments);
  const monthlyIncome = sum(state.income, (s) => Math.round(s.amount * ({ weekly: 52 / 12, semimonthly: 2, monthly: 1 }[s.repeats] ?? 0)));
  const monthlyBills = sum(state.bills.filter((b) => !b.paid && b.repeats !== 'never' && b.kind !== 'installment'),
    (b) => Math.round(b.amount * (b.repeats === 'weekly' ? 52 / 12 : 1)));
  const existing = sum(state.bills.filter((b) => !b.paid && b.kind === 'installment'), (b) => amountDue(b));
  const everydayMoney = monthlyIncome - monthlyBills - existing - sum(view.goals.filter((g) => g.left > 0), (g) => g.plan ?? 0);
  return {
    total, fees, payments, schedule, first: schedule[0],
    safe_before: view.safe, safe_after: view.safe - (payments === 1 ? total : 0),
    per_day_after: Math.max(0, Math.floor((view.safe - (payments === 1 ? total : 0)) / view.days)),
    monthly_before: monthlyIncome ? everydayMoney : null, monthly_after: monthlyIncome ? everydayMoney - schedule[0] : null,
    days: view.days, until: view.until,
  };
}
