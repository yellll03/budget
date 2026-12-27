// Turns every amount a person has recorded into another currency.
//
// Each converted row remembers what it was: { field: [currency, amount there, amount here] }. While the
// amount hasn't been edited since, the next conversion starts from that original, so switching away and
// back returns exactly the same figures instead of losing centavos each time.

import { amountDue, overview, paidTowards, splitPayments } from '../public/money.js';

const FIELDS = {
  settings: ['opening_cash'], accounts: ['opening', 'credit_limit'], categories: ['plan'], income: ['amount'], bills: ['amount', 'total', 'fees'],
  goals: ['target', 'plan', 'jar_amount'], transactions: ['amount'], goal_moves: ['amount'], transfers: ['amount'],
};
const FARE = 'commute_fare'; // the one amount among the preferences

/** Whether there is any amount to convert. */
export const hasMoney = (tables) => Object.entries(FIELDS).some(([table, fields]) => tables[table].some((row) => fields.some((field) => row[field])))
  || Boolean(JSON.parse(tables.settings[0].preferences)[FARE]);

/** tables: { settings: [row], accounts: [rows], ... }. rate(from, to) says how much of `to` one `from` is. Returns new rows. */
export function convert(tables, to, rate, today) {
  const from = tables.settings[0].currency;
  const next = structuredClone(tables);
  const exact = structuredClone(tables); // the same, before rounding
  const was = new Map(); // new row -> what it remembers

  /** Where an amount really comes from: [currency, amount]. */
  function origin(row, field, value) {
    const [currency, before, after] = JSON.parse(row.was ?? '{}')[field] ?? [];
    return currency && after === value ? [currency, before] : [from, value];
  }
  const worth = ([currency, amount]) => (currency === to ? amount : amount * rate(currency, to));
  const round = (value, original) => (original === 0 ? 0 : Math.sign(value) * Math.max(1, Math.round(Math.abs(value)))); // nothing vanishes
  function set(row, field, source, value) {
    row[field] = value;
    if (source[0] !== to) was.set(row, { ...was.get(row), [field]: [...source, value] });
  }

  for (const [table, fields] of Object.entries(FIELDS)) {
    tables[table].forEach((old, i) => {
      for (const field of fields) {
        if (old[field] == null) continue;
        const source = origin(old, field, old[field]);
        exact[table][i][field] = worth(source);
        set(next[table][i], field, source, round(worth(source), old[field]));
      }
    });
  }

  // Many small amounts rounded one by one would drift from their total: 365 coins of ₱20 by almost half a
  // dollar. So a goal's money, and the payments towards one due date, are rounded along the running total.
  function together(table, key) {
    const totals = new Map();
    next[table].forEach((row, i) => {
      const group = key(row);
      if (group == null) return;
      const [before, given] = totals.get(group) ?? [0, 0];
      const now = before + exact[table][i].amount;
      const source = origin(tables[table][i], 'amount', tables[table][i].amount);
      let share = Math.round(now) - given;
      if (source[0] === to) share = source[1];
      else if (share === 0 || Math.sign(share) !== Math.sign(source[1])) share = Math.sign(source[1]);
      set(row, 'amount', source, share);
      totals.set(group, [now, given + share]);
    });
  }
  together('goal_moves', (row) => row.goal_id);
  together('transactions', (row) => (row.bill_id && row.bill_due ? `${row.bill_id} ${row.bill_due}` : null));

  const nudge = (row, field, by) => {
    if (!by) return;
    row[field] += by;
    const kept = was.get(row);
    if (kept?.[field]) kept[field][2] = row[field];
  };

  next.transfers.forEach((row, i) => { row.cash_change = Math.sign(row.cash_change) * row.amount; exact.transfers[i].cash_change = Math.sign(row.cash_change) * exact.transfers[i].amount; });
  for (const bill of next.bills) if (bill.kind === 'installment') nudge(bill, 'total', Math.max(0, bill.payments - bill.total)); // no payment of nothing
  for (const bill of next.bills) if (bill.kind === 'installment') [bill.amount] = splitPayments(bill.total, bill.payments);

  const [settings] = next.settings;
  const preferences = JSON.parse(settings.preferences);
  if (preferences[FARE]) {
    const source = origin(tables.settings[0], FARE, preferences[FARE]);
    preferences[FARE] = round(worth(source), preferences[FARE]);
    settings.preferences = JSON.stringify(preferences);
    if (source[0] !== to) was.set(settings, { ...was.get(settings), [FARE]: [...source, preferences[FARE]] });
  }
  settings.currency = to;

  // What an account holds is a sum too. Its opening balance takes up the difference, so ₱59 is worth the same
  // whether it came in once or in fifty small pieces. Everyday cash follows its accounts.
  const see = (set) => overview({ today, settings: { ...set.settings[0], preferences: {} }, categories: set.categories, income: set.income, bills: set.bills, goals: set.goals,
    transactions: set.transactions, moves: set.goal_moves, notes: [], accounts: set.accounts, transfers: set.transfers });
  const aim = see(exact);
  const got = see(next);
  next.accounts.forEach((row, i) => {
    let goal = Math.round(aim.accounts[i].balance);
    if (row.use === 'savings' && aim.accounts[i].free > -0.01) goal = Math.max(goal, got.accounts[i].for_goals); // never short of what its goals keep there
    nudge(row, 'opening', goal - got.accounts[i].balance);
  });
  nudge(settings, 'opening_cash', Math.round(aim.loose) - see(next).loose);

  // A bill with a last few centavos to pay must still have something left to pay.
  for (const [i, bill] of next.bills.entries()) {
    if (bill.paid || bill.kind === 'installment') continue;
    const paid = paidTowards({ transactions: next.transactions }, bill);
    const old = tables.bills[i];
    if (paid && paid >= amountDue(bill) && paidTowards({ transactions: tables.transactions }, old) < amountDue(old)) nudge(bill, 'amount', paid + 1 - bill.amount);
  }

  for (const table of Object.keys(FIELDS)) for (const row of next[table]) row.was = was.has(row) ? JSON.stringify(was.get(row)) : null;
  return next;
}
