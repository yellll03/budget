// Every figure Montra shows is worked out here, from the person's own records.
// Nothing in this file guesses, and the assistant only ever reads these results.
// Amounts are whole centavos.

import { addDays, addMonths, daysBetween, nextDate, nextPayday, readDays, startOfWeek } from './dates.js';

const sum = (list, pick = (x) => x) => list.reduce((total, item) => total + pick(item), 0);
const within = (date, period) => date >= period.start && date <= period.end;

// ---------- The money cycle ----------

export function cycleAt(settings, date) {
  const { cycle_type: type } = settings;
  if (type === 'weekly') {
    const start = startOfWeek(date, settings.week_start);
    return { type, start, end: addDays(start, 6) };
  }
  const paydays = type === 'semimonthly' ? readDays(settings.pay_days, 2) : type === 'monthly' ? readDays(settings.pay_days, 1) : null;
  if (paydays) { // from one payday to the day before the next
    const month = `${date.slice(0, 7)}-01`;
    const starts = [-1, 0, 1].flatMap((n) => paydays.map((day) => addMonths(month, n, day)));
    return { type, start: starts.filter((start) => start <= date).at(-1), end: addDays(starts.find((start) => start > date), -1) };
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

/** The automatic budget was turned on between paydays, so what it saves is taken from the next pay and not from what is left of the last. */
export const waitsForPay = (state) => { const auto = state.settings.preferences?.autoplan; return Boolean(auto?.on && auto.from > state.today); };

export function goalProgress(state, goal, cycle) {
  const saved = savedIn(state, goal.id);
  const left = Math.max(0, goal.target - saved);
  const planned = !waitsForPay(state) && (left > 0 || savedIn(state, goal.id, cycle) > 0) ? forCycle(goal.plan, 'month', cycle) : 0;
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

// ---------- The savings jar ----------

export const JAR_AMOUNTS = [2000, 5000, 10000, 20000, 50000, 100000];

/** The jar with what is still inside from each day. Null until the person starts one. */
export function jarView(state) {
  const goal = state.goals.find((g) => g.jar_amount);
  if (!goal) return null;
  const moves = state.moves.filter((m) => m.goal_id === goal.id).sort((a, b) => a.id - b.id); // as they were recorded
  const saved = sum(moves, (m) => m.amount);
  // Money taken out uses up the coins that were inside at the time, oldest day first.
  // Only what is still inside counts as saved on its day.
  const coins = [];
  let owing = 0;
  for (const move of moves) {
    if (move.amount > 0) coins.push({ date: move.date, left: move.amount });
    else owing -= move.amount;
    for (const coin of coins.filter((c) => c.left > 0).sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0))) {
      const used = Math.min(coin.left, owing);
      coin.left -= used;
      owing -= used;
    }
  }
  const inside = coins.filter((c) => c.left > 0);
  const drops = new Map();
  const times = new Map();
  for (const { date, left } of inside) {
    drops.set(date, (drops.get(date) ?? 0) + left);
    times.set(date, (times.get(date) ?? 0) + 1);
  }
  // One turn is a day, or a week that starts on the person's own first day.
  const turn = (date) => (goal.jar_every === 'week' ? startOfWeek(date, state.settings.week_start) : date);
  const turns = new Set([...drops.keys()].map(turn));
  const now = turn(state.today);
  const step = goal.jar_every === 'week' ? -7 : -1;
  let streak = 0;
  for (let at = turns.has(now) ? now : addDays(now, step); turns.has(at); at = addDays(at, step)) streak += 1;
  return { ...goal, drops, times, count: inside.length, dropped: coins.length, saved, done: turns.has(now), streak };
}

/** What the jar could hold on a later date if no turn is missed, this one included when it is still open. */
export function jarBy(state, jar, date) {
  const left = jar.jar_every === 'week' ? Math.floor(daysBetween(startOfWeek(state.today, state.settings.week_start), date) / 7) : daysBetween(state.today, date);
  const more = Math.max(0, left + (jar.done ? 0 : 1)) * jar.jar_amount;
  return { more, total: (jar.saved ?? 0) + more };
}

// ---------- Accounts ----------

/** The next time a day of the month comes around, today included. The 31st becomes the last day of short months. */
export function nextDueDay(today, day) {
  const date = addMonths(today, 0, day);
  return date >= today ? date : addMonths(today, 1, day);
}

/** Buying on a credit card adds to what is owed. Cash only leaves when the card is paid. */
const creditIds = (state) => new Set((state.accounts ?? []).filter((a) => a.use === 'credit').map((a) => a.id));

/**
 * What each account holds, and what is left over once everyone's money has a place.
 *   loose       everyday money not in any account (below zero when spending was recorded without one)
 *   loose_goals goal money not in any account
 *   owed        what counted credit cards are owed; their balance is below zero while there is something to pay
 *   net         what is counted, less the bills and cards that are already owed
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
    if (account.use === 'credit') {
      const owed = Math.max(0, -balance);
      return { ...account, balance, owed, for_goals: 0, free: 0, available: account.credit_limit == null ? null : account.credit_limit + balance,
        due: owed && account.due_day ? nextDueDay(state.today, account.due_day) : null };
    }
    return { ...account, balance, for_goals: forGoals, free: balance - forGoals };
  });
  const total = (rows) => sum(rows, (a) => a.balance);
  const everyday = list.filter((a) => a.use === 'everyday');
  const savings = list.filter((a) => a.use === 'savings');
  const loose = cash - total(everyday);
  const looseGoals = sum(state.moves.filter((m) => m.kept_in == null), (m) => m.amount);
  const money = list.filter((a) => a.use !== 'credit');
  const all = total(money) + loose + looseGoals;
  const notCounted = total(money.filter((a) => !a.counted));
  const owed = 0 - total(list.filter((a) => a.use === 'credit' && a.counted));
  return {
    accounts: list, loose, loose_goals: looseGoals, all_money: all, not_counted: notCounted, owed, net: all - notCounted - reserved - owed,
    net_savings_part: total(savings.filter((a) => a.counted)) + looseGoals,
    net_everyday_part: total(everyday.filter((a) => a.counted)) + loose - reserved - owed,
  };
}

// ---------- Paydays that can't pay for themselves ----------

export const PAYS_A_MONTH = { weekly: 52 / 12, semimonthly: 2, monthly: 1 };
export const JARS_A_MONTH = { day: 365 / 12, week: 52 / 12 };
export const monthlyPlan = (category) => Math.round((category.plan ?? 0) * (category.plan_every === 'week' ? 52 / 12 : 1));

/**
 * What has to stay from this pay because a coming one is smaller than its bills. Rent on the 1st, for example,
 * can be more than the pay of the 30th, so part of it must be kept on the 15th. Looks about a month past the next payday.
 * With the automatic budget on, a coming pay must also cover its share of savings and everyday money.
 */
function carryFor(state, until, cycle) {
  if (cycle.type === 'custom' || cycle.type === 'irregular') return 0;
  const sources = state.income.filter((s) => s.next_date && PAYS_A_MONTH[s.repeats]);
  const horizon = addDays(until, 36);
  const pays = [];
  for (const source of sources) for (let date = source.next_date; date <= horizon; date = nextPayday(source, date)) if (date > until) pays.push({ date, amount: source.amount });
  const starts = [...new Set(pays.map((p) => p.date))].sort();
  if (starts.length < 2) return 0;
  const auto = Boolean(state.settings.preferences?.autoplan?.on);
  const open = state.goals.filter((g) => g.jar_amount || savedIn(state, g.id) < g.target);
  const monthly = auto ? sum(state.categories, monthlyPlan) + sum(open, (g) => (g.jar_amount ? g.jar_amount * JARS_A_MONTH[g.jar_every] : g.plan ?? 0)) : 0;
  const bills = obligations(state, addDays(starts.at(-1), -1)).filter((item) => item.due > until);
  let short = 0;
  let most = 0;
  for (let i = 0; i < starts.length - 1; i++) { // from one pay to the day before the next
    const inside = (date) => date >= starts[i] && date < starts[i + 1];
    const share = sources.length === 1 ? 1 / PAYS_A_MONTH[sources[0].repeats] : daysBetween(starts[i], starts[i + 1]) / (365 / 12);
    short += sum(bills.filter((item) => inside(item.due)), (item) => item.left) + monthly * share - sum(pays.filter((p) => inside(p.date)), (p) => p.amount);
    most = Math.max(most, short);
  }
  return Math.min(sum(bills, (item) => item.left), Math.ceil(most / 100) * 100);
}

// ---------- The whole picture ----------

export function overview(state) {
  const cycle = cycleAt(state.settings, state.today);
  const until = lastsUntil(state, cycle);
  const inCycle = state.transactions.filter((t) => within(t.date, cycle));
  const total = (list, type) => sum(list.filter((t) => t.type === type), (t) => t.amount);

  const protectedSavings = sum(state.moves, (m) => m.amount);
  // Money moved to savings leaves cash once, here. It is never also an expense.
  const onCredit = creditIds(state);
  const cash = state.settings.opening_cash + total(state.transactions, 'income') - total(state.transactions.filter((t) => !onCredit.has(t.account_id)), 'expense') - protectedSavings
    + sum(state.transfers ?? [], (t) => t.cash_change);

  const due = obligations(state, until);
  const reserved = sum(due, (item) => item.left);
  const jar = jarView(state);
  const goals = state.goals.filter((goal) => !goal.jar_amount).map((goal) => goalProgress(state, goal, cycle));
  const toSave = sum(goals, (goal) => goal.still_to_save);
  const accounts = accountBalances(state, cash, reserved);
  // Kept only from what there is: a coming shortage is planned for, but it doesn't make today short.
  const carry = Math.min(carryFor(state, until, cycle), Math.max(0, cash - reserved - toSave - Math.max(0, accounts.owed)));
  const safe = cash - reserved - carry - toSave - Math.max(0, accounts.owed);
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
    ...accounts,
    cycle, until, days, cash, reserved, carry, to_save: toSave, safe,
    per_day: safe > 0 ? Math.floor(safe / days) : 0,
    received: total(inCycle, 'income'), spent: total(inCycle, 'expense'), protected_savings: protectedSavings,
    due, goals, jar, categories,
    uncategorised: sum(everyday.filter((t) => t.category_id == null), (t) => t.amount),
    everyday_plan: everydayPlan, everyday_spent: sum(everyday, (t) => t.amount),
    bills_paid: billsPaid, bills_plan: billsPaid + reserved,
    savings_plan: sum(goals, (g) => Math.max(g.planned, g.put_in)) + (jar ? Math.max(0, savedIn(state, jar.id, cycle)) : 0),
    unplanned: safe - everydayLeft, // money with no job yet; negative when plans add up to more than there is
  };
}

/**
 * The balance day by day, from the start of the cycle to the last day it has to cover.
 *   past   what the records add up to at the end of each day, starting with the first record in the cycle
 *   ahead  the plan from today: bills on the day they are due, savings, cards and everyday money spread evenly
 *   out    the first day the plan needs more than there is
 */
export function balanceDays(state, view) {
  const { today } = state;
  const cycleStart = view.cycle.start && view.cycle.start < today ? view.cycle.start : today;
  const onCredit = creditIds(state);
  const changes = [
    ...state.transactions.map((t) => [t.date, t.type === 'income' ? t.amount : onCredit.has(t.account_id) ? 0 : -t.amount]),
    ...state.moves.map((m) => [m.date, -m.amount]),
    ...(state.transfers ?? []).map((t) => [t.date, t.cash_change]),
  ].filter(([date]) => date >= cycleStart && date <= today);
  const first = changes.reduce((least, [date]) => (date < least ? date : least), today);
  const start = first < today ? cycleStart : today; // nothing recorded earlier, so there is no past to draw
  const past = [];
  for (let date = first; date <= today; date = addDays(date, 1)) past.push({ date, amount: view.cash - sum(changes.filter(([at]) => at > date), ([, amount]) => amount) });
  const left = daysBetween(today, view.until) + 1;
  const spread = view.to_save + Math.max(0, view.owed) + Math.max(0, view.safe);
  const ahead = Array.from({ length: left + 1 }, (_, i) => {
    const date = addDays(today, i);
    return { date, amount: view.cash - Math.round((spread * i) / left) - (i ? sum(view.due.filter((d) => d.due <= date), (d) => d.left) : 0) };
  });
  return { start, end: addDays(view.until, 1), past, ahead, out: ahead.find((day) => day.amount < 0)?.date ?? null };
}

/** How the budget is doing: short, tight (a bill is overdue, or under a fifth of the balance is free) or on track. */
export function budgetMood(view) {
  if (view.safe < 0) return 'short';
  return view.due.some((d) => d.days < 0) || view.safe * 5 < view.cash ? 'tight' : 'track';
}

/** Everyday spending against its budget, and whether it is going faster than the days are. Null without a budget. */
export function spendingPace(view, today) {
  if (!(view.everyday_plan > 0)) return null;
  const start = view.cycle.start && view.cycle.start < today ? view.cycle.start : today;
  const gone = (daysBetween(start, today) + 1) / (daysBetween(start, view.until) + 1);
  const used = view.everyday_spent / view.everyday_plan;
  return { left: view.everyday_plan - view.everyday_spent, used, gone, mood: used > 1 ? 'short' : used > gone + 0.1 ? 'tight' : 'track' };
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
