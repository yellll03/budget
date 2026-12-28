// Saves changes to one person's records. Each function checks its input first.
// The arithmetic behind every figure lives in public/money.js.

import { randomBytes } from 'node:crypto';
import { convert, hasMoney } from './convert.js';
import { addDays, addMonths, dayOf, dayOfWeek, isDate, nextDate, nextPayday, payDaysOf, readDays } from './dates.js';
import { inTransaction } from './db.js';
import { ANSWERS, autoPlan, mainIncome } from '../public/autoplan.js';
import { JAR_AMOUNTS, amountDue, overview, paidTowards, splitPayments } from '../public/money.js';

export class InputError extends Error {
  /** fields says which form fields are wrong: { email: 'Enter your email address.' } */
  constructor(message, status = 400, fields = undefined) {
    super(message);
    this.status = status;
    this.fields = fields;
  }
}
const wrong = (field, message, status = 400) => new InputError(message, status, { [field]: message });

const MAX_AMOUNT = 100_000_000_00; // 100 million, in centavos
export const TABLES = ['settings', 'accounts', 'categories', 'income', 'bills', 'goals', 'transactions', 'goal_moves', 'transfers', 'notes']; // parents first
const CARD_COLORS = ['burgundy', 'navy', 'green', 'plum', 'ink', 'gold'];
export const CURRENCIES = ['PHP', 'USD', 'EUR', 'GBP', 'JPY', 'SGD', 'AUD', 'CAD'];

// ---------- Checking input ----------

function money(value, field = 'amount') {
  if (!Number.isInteger(value) || value <= 0 || value > MAX_AMOUNT) {
    throw wrong(field, 'Enter an amount above 0, up to 100,000,000.');
  }
  return value;
}
const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const optionalMoney = (value, field) => (value == null || value === 0 ? null : money(value, field));

function text(value, field, max = 60) {
  const clean = typeof value === 'string' ? value.trim() : '';
  if (!clean) throw wrong(field, 'Enter a name.');
  if (clean.length > max) throw wrong(field, `Use ${max} characters or fewer.`);
  return clean;
}
function optionalText(value, field, max) {
  const clean = typeof value === 'string' ? value.trim() : '';
  if (clean.length > max) throw wrong(field, `Use ${max} characters or fewer.`);
  return clean;
}
function date(value, field = 'date') {
  if (!isDate(value) || value < '2000-01-01' || value > '2100-12-31') throw wrong(field, 'Enter a valid date.');
  return value;
}
/** Records are about things that already happened. An unchanged date on an old record is left alone. */
function pastDate(value, today, field = 'date', unchanged = undefined) {
  if (date(value, field) > today && value !== unchanged) throw wrong(field, 'Date cannot be in the future.');
  return value;
}
function oneOf(value, options, field) {
  if (!options.includes(value)) throw wrong(field, 'Choose one of the options.');
  return value;
}

/** Paydays, as text like "15,30". */
function payDays(value, repeats) {
  const days = readDays(value, { monthly: 1, semimonthly: 2 }[repeats]);
  if (!days) throw wrong('pay_days', repeats === 'semimonthly' ? 'Choose two different days, the earlier one first.' : 'Choose a day of the month.');
  return days.join(',');
}

export function createBudget(db, today) {
  const one = (sql, ...args) => db.prepare(sql).get(...args);
  const all = (sql, ...args) => db.prepare(sql).all(...args);
  const run = (sql, ...args) => db.prepare(sql).run(...args);
  const insert = (sql, ...args) => Number(run(sql, ...args).lastInsertRowid);

  function find(table, id, label) {
    const row = one(`SELECT * FROM ${table} WHERE id = ?`, id); // table is never user input
    if (!row) throw new InputError(`That ${label} no longer exists.`, 404);
    return row;
  }
  function categoryId(value) {
    if (value == null) return null;
    if (!Number.isInteger(value)) throw wrong('category_id', 'Choose a category from the list.');
    return find('categories', value, 'category').id;
  }

  /** Income goes to everyday accounts, spending comes from those or a credit card, and goals are kept in savings accounts. */
  function accountId(value, use, field = 'account_id') {
    if (value == null) return null;
    if (!Number.isInteger(value)) throw wrong(field, 'Choose an account from the list.');
    const account = find('accounts', value, 'account');
    if (account.use !== use && !(use === 'spending' && ['everyday', 'credit'].includes(account.use))) {
      throw wrong(field, { everyday: 'Choose an everyday account.', savings: 'Choose a savings account.', spending: 'Choose an everyday account or a credit card.' }[use]);
    }
    return account.id;
  }

  // ---------- Reading ----------

  function getState() {
    const all = (sql) => db.prepare(sql).all().map(({ was, ...row }) => row); // `was` is only for convert.js
    const { was: _, ...settings } = one('SELECT * FROM settings');
    return {
      today: today(),
      settings: { ...settings, preferences: JSON.parse(settings.preferences) },
      categories: all('SELECT * FROM categories ORDER BY id'),
      income: all('SELECT * FROM income ORDER BY id'),
      bills: all('SELECT * FROM bills ORDER BY paid, due_date, id'),
      goals: all('SELECT * FROM goals ORDER BY id'),
      transactions: all('SELECT * FROM transactions ORDER BY date DESC, id DESC'),
      moves: all('SELECT * FROM goal_moves ORDER BY date DESC, id DESC'),
      notes: all('SELECT * FROM notes ORDER BY done, date, id'),
      accounts: all('SELECT * FROM accounts ORDER BY id'),
      transfers: all('SELECT * FROM transfers ORDER BY date DESC, id DESC'),
    };
  }

  // ---------- Undo ----------
  // Before each change, everything is copied into one row. Undo puts that copy back.

  let requestId = null;

  /**
   * Runs a change once per request id. If the connection drops after a save, the browser sends the
   * same id again, and gets the saved result back instead of saving the entry twice.
   */
  function once(id, work) {
    if (!/^[\w-]{16,64}$/.test(id ?? '')) return work();
    if (one('SELECT 1 FROM undo WHERE token = ?', id)) return { state: getState(), undo: id };
    requestId = id;
    try { return work(); } finally { requestId = null; }
  }

  const everything = () => Object.fromEntries(TABLES.map((table) => [table, all(`SELECT * FROM ${table}`)]));

  function change(fn) {
    return (...args) => {
      const token = requestId ?? randomBytes(8).toString('hex');
      inTransaction(db, () => {
        const copy = JSON.stringify(everything());
        fn(...args);
        run('DELETE FROM undo');
        run('INSERT INTO undo VALUES (?, ?)', token, copy);
      });
      return { state: getState(), undo: token };
    };
  }

  function undo(input) {
    const row = one('SELECT data FROM undo WHERE token = ?', String(input.token ?? ''));
    if (!row?.data) throw new InputError('That can’t be undone any more, because something changed after it.', 409);
    const copy = JSON.parse(row.data);
    const tables = TABLES.filter((table) => copy[table]);
    inTransaction(db, () => {
      for (const table of [...tables].reverse()) db.exec(`DELETE FROM ${table}`);
      for (const table of tables) {
        for (const record of copy[table]) {
          const columns = Object.keys(record); // from the database itself, not from the request
          run(`INSERT INTO ${table} (${columns.join(', ')}) VALUES (${columns.map(() => '?').join(', ')})`, ...Object.values(record));
        }
      }
      run('DELETE FROM undo');
    });
    return { state: getState() };
  }

  // ---------- Settings ----------

  /**
   * Changes the currency. Amounts are converted, unless there are none yet or the person says they are
   * already in the new one (`keep`).
   */
  function changeCurrency(to, keep, rates) {
    const tables = everything();
    if (to === tables.settings[0].currency) return;
    if (keep || !hasMoney(tables)) {
      for (const table of TABLES) if (table !== 'notes') run(`UPDATE ${table} SET was = NULL`);
      run('UPDATE settings SET currency = ?', to);
      return;
    }
    if (!rates) throw new InputError('Today’s exchange rate can’t be reached, so nothing was changed. Try again in a moment.', 502);
    const next = convert(tables, to, rates.rate, today());
    for (const table of TABLES) {
      next[table].forEach((row, i) => {
        const changed = Object.keys(row).filter((column) => row[column] !== tables[table][i][column]);
        if (changed.length) run(`UPDATE ${table} SET ${changed.map((column) => `${column} = ?`).join(', ')} WHERE id = ?`, ...changed.map((column) => row[column]), row.id);
      });
    }
  }

  function saveSettings(input, rates = null) {
    if ('currency' in input) changeCurrency(oneOf(input.currency, CURRENCIES, 'currency'), input.keep_amounts === true, rates);
    const next = { ...one('SELECT * FROM settings') };
    if ('display_name' in input) next.display_name = optionalText(input.display_name, 'display_name', 40);
    if ('week_start' in input) next.week_start = oneOf(input.week_start, [0, 1, 2, 3, 4, 5, 6], 'week_start');
    if ('cycle_type' in input) {
      next.cycle_type = oneOf(input.cycle_type, ['weekly', 'semimonthly', 'monthly', 'irregular', 'custom'], 'cycle_type');
    }
    if ('cycle_day' in input) {
      if (!Number.isInteger(input.cycle_day) || input.cycle_day < 1 || input.cycle_day > 28) throw wrong('cycle_day', 'Choose a day from 1 to 28.');
      next.cycle_day = input.cycle_day;
      next.pay_days = null;
    }
    if (input.pay_days != null) next.pay_days = payDays(input.pay_days, next.cycle_type);
    if (!readDays(next.pay_days, { monthly: 1, semimonthly: 2 }[next.cycle_type])) next.pay_days = null;
    if (next.pay_days && next.cycle_type === 'monthly') next.cycle_day = Math.min(28, Number(next.pay_days));
    if (next.cycle_type === 'custom' || next.cycle_type === 'irregular') {
      if ('cycle_start' in input) next.cycle_start = date(input.cycle_start, 'cycle_start');
      if ('cycle_end' in input) next.cycle_end = date(input.cycle_end, 'cycle_end');
      next.cycle_start ??= today();
      next.cycle_end ??= addDays(today(), 29);
      if (next.cycle_end < next.cycle_start) throw wrong('cycle_end', 'The end date must come after the start date.');
    }
    if ('opening_cash' in input) {
      if (!Number.isInteger(input.opening_cash) || Math.abs(input.opening_cash) > MAX_AMOUNT) throw wrong('opening_cash', 'Enter a valid amount.');
      next.opening_cash = input.opening_cash;
    }
    if ('onboarded' in input) next.onboarded = input.onboarded ? 1 : 0;
    if ('preferences' in input) {
      if (!isObject(input.preferences)) throw new InputError('Those preferences are not valid.');
      const { autoplan: _, ...preferences } = input.preferences; // only saveAutoplan changes that
      if ('commute_fare' in preferences) optionalMoney(preferences.commute_fare, 'commute_fare');
      for (const name of ['commute_minutes', 'ride_minutes', 'late_trips']) {
        const value = preferences[name];
        if (value != null && (!Number.isInteger(value) || value < 0 || value > 10_000)) throw wrong(name, 'Enter a whole number, 0 or more.');
      }
      if ('meals' in preferences) optionalText(preferences.meals, 'meals', 60);
      if ('commute_name' in preferences) optionalText(preferences.commute_name, 'commute_name', 30);
      const json = JSON.stringify({ ...JSON.parse(next.preferences), ...preferences });
      if (json.length > 4000) throw new InputError('Those preferences are too long.');
      next.preferences = json;
    }
    const { id, ...values } = next;
    run(`UPDATE settings SET ${Object.keys(values).map((key) => `${key} = ?`).join(', ')}`, ...Object.values(values));
  }

  // ---------- Categories and plans ----------

  function saveCategory(id, input) {
    const name = text(input.name, 'name', 40);
    const plan = optionalMoney(input.plan, 'plan');
    const every = oneOf(input.plan_every ?? 'month', ['week', 'month'], 'plan_every');
    const clash = one('SELECT id FROM categories WHERE name = ?', name);
    if (clash && clash.id !== id) throw wrong('name', `You already have a category called ${name}.`);
    if (id == null) run('INSERT INTO categories (name, plan, plan_every) VALUES (?, ?, ?)', name, plan, every);
    else {
      const old = find('categories', id, 'category');
      if (old.plan !== plan || old.plan_every !== every) keepMine(`c${id}`);
      run('UPDATE categories SET name = ?, plan = ?, plan_every = ? WHERE id = ?', name, plan, every, id);
    }
  }
  function deleteCategory(id) {
    find('categories', id, 'category');
    run('DELETE FROM categories WHERE id = ?', id);
  }

  /** Several plan amounts at once, for a suggestion the person accepted. */
  function savePlans(input) {
    if (!Array.isArray(input.categories) || !Array.isArray(input.goals) || input.categories.length + input.goals.length > 200) {
      throw new InputError('Those plan changes are not valid.');
    }
    if (![...input.categories, ...input.goals].every(isObject)) throw new InputError('Those plan changes are not valid.');
    for (const { id, plan } of input.categories) {
      find('categories', id, 'category');
      run('UPDATE categories SET plan = ? WHERE id = ?', optionalMoney(plan, 'plan'), id);
      keepMine(`c${id}`);
    }
    for (const { id, plan } of input.goals) {
      find('goals', id, 'goal');
      run('UPDATE goals SET plan = ? WHERE id = ?', optionalMoney(plan, 'plan'), id);
      keepMine(`g${id}`);
    }
  }

  // ---------- The automatic budget ----------

  const preferencesNow = () => JSON.parse(one('SELECT preferences FROM settings').preferences);
  const saveAnswers = (autoplan) => run('UPDATE settings SET preferences = ?', JSON.stringify({ ...preferencesNow(), autoplan }));

  /** An amount the person set by hand stays as it is when the budget is worked out again on payday. */
  function keepMine(key) {
    const { autoplan } = preferencesNow();
    if (autoplan?.on && !autoplan.mine.includes(key)) saveAnswers({ ...autoplan, mine: [...autoplan.mine, key] });
  }

  function applyPlan(plan, mayAdd) {
    for (const { id, name, plan: amount } of plan.categories) {
      if (id != null) run("UPDATE categories SET plan = ?, plan_every = 'month' WHERE id = ?", amount || null, id);
      else if (mayAdd && amount) run("INSERT INTO categories (name, plan, plan_every) VALUES (?, ?, 'month')", name, amount);
    }
    for (const { id, name, target, plan: amount } of plan.goals) {
      if (id != null) run('UPDATE goals SET plan = ? WHERE id = ?', amount || null, id);
      else if (mayAdd && amount) run('INSERT INTO goals (name, target, plan) VALUES (?, ?, ?)', name, target, amount);
    }
  }

  /** Turns the automatic budget on or changes its answers. The amounts are worked out here, never taken from the request. */
  function saveAutoplan(input) {
    if (input.on === false) { saveAnswers({ ...preferencesNow().autoplan, on: false }); return; }
    const answers = Object.fromEntries(Object.entries(ANSWERS).map(([name, options]) => [name, oneOf(input[name], Object.keys(options), name)]));
    const state = getState();
    const plan = autoPlan(state, overview(state), { ...answers, family: optionalMoney(input.family, 'family') ?? 0, mine: [] });
    if (plan.problem) throw new InputError(plan.problem);
    applyPlan(plan, true);
    const main = mainIncome(state); // the budget starts again on payday
    followPay(main);
    const { received, cycle } = overview(getState());
    saveAnswers({ ...answers, mine: [], on: true, updated: today(), from: received > 0 ? null : addDays(cycle.end, 1) });
  }

  const followPay = (main) => (main.repeats === 'weekly' ? saveSettings({ cycle_type: 'weekly', week_start: dayOfWeek(main.next_date) })
    : saveSettings({ cycle_type: main.repeats, pay_days: payDaysOf(main).join(',') }));

  /** A raise, another payday or a lost income: the automatic budget must not go on using the old one. */
  function payChanged() {
    const main = mainIncome(getState());
    if (!main || !preferencesNow().autoplan?.on) return;
    followPay(main);
    refreshPlan();
  }

  /** On payday, the same answers are used again with what the person has really spent since. */
  function refreshPlan() {
    const { autoplan } = preferencesNow();
    if (!autoplan?.on) return;
    const state = getState();
    const plan = autoPlan(state, overview(state), autoplan);
    if (plan.problem) return;
    applyPlan(plan, false);
    saveAnswers({ ...autoplan, updated: today() });
  }

  // ---------- Income sources ----------

  function saveIncome(id, input) {
    const repeats = oneOf(input.repeats, ['weekly', 'semimonthly', 'monthly', 'irregular'], 'repeats');
    const old = id == null ? null : find('income', id, 'income source');
    const early = input.early ? 1 : 0;
    let days = null;
    let next = null;
    if (input.pay_days != null && ['monthly', 'semimonthly'].includes(repeats)) {
      days = payDays(input.pay_days, repeats);
      const same = old?.next_date && old.repeats === repeats && old.early === early && payDaysOf(old).join(',') === days;
      next = same ? old.next_date : nextPayday({ repeats, pay_days: days, early }, today()); // today's pay may already be in the balance
    } else next = input.next_date ? date(input.next_date, 'next_date') : null;
    if (!next && repeats !== 'irregular') throw wrong('next_date', 'Enter the next date you expect it.');
    const row = {
      name: text(input.name, 'name'), amount: money(input.amount), repeats, next_date: next, pay_days: days, early,
      pay_day: old && old.next_date === next ? old.pay_day : next ? dayOf(next) : null,
      auto: input.auto && repeats !== 'irregular' ? 1 : 0,
      waiting: next && next <= today() ? 1 : 0, // a payday that has already come is asked about first
      account_id: accountId('account_id' in input ? input.account_id : old?.account_id, 'everyday'),
    };
    const names = Object.keys(row);
    if (old) run(`UPDATE income SET ${names.map((name) => `${name} = ?`).join(', ')} WHERE id = ?`, ...Object.values(row), id);
    else run(`INSERT INTO income (${names.join(', ')}) VALUES (${names.map(() => '?').join(', ')})`, ...Object.values(row));
    payChanged();
  }

  /**
   * Adds the pay that has come since the person was last here, dated on its payday. This runs before anything
   * is read or changed, so it makes no difference whether the app was open that day.
   */
  function collect() {
    const now = today();
    const ready = all('SELECT * FROM income WHERE auto = 1 AND waiting = 0 AND next_date <= ?', now);
    if (!ready.length) return;
    inTransaction(db, () => {
      for (const source of ready) {
        const place = one("SELECT id FROM accounts WHERE id = ? AND use = 'everyday'", source.account_id)?.id ?? null;
        let next = source.next_date;
        for (let i = 0; next && next <= now && i < 60; i++) {
          // The person may have typed it in themselves a little earlier.
          const typed = one(`SELECT id FROM transactions WHERE type = 'income' AND income_id IS NULL AND lower(trim(note)) = lower(?)
            AND date BETWEEN ? AND ? ORDER BY date DESC`, source.name, addDays(next, -3), addDays(next, 1));
          if (typed) run('UPDATE transactions SET income_id = ? WHERE id = ?', source.id, typed.id);
          else {
            run("INSERT INTO transactions (type, amount, date, note, account_id, income_id, auto_on) VALUES ('income', ?, ?, ?, ?, ?, ?)",
              source.amount, next, source.name, place, source.id, next);
          }
          next = nextPayday(source, next);
        }
        run('UPDATE income SET next_date = ? WHERE id = ?', next, source.id);
      }
      refreshPlan();
    });
  }

  /** The answer to "your pay was added": it is here (perhaps with another amount), or it has not come yet. */
  function checkPay(id, input) {
    const entry = find('transactions', id, 'transaction');
    if (!entry.auto_on) throw new InputError('That was already checked.', 409);
    if (oneOf(input.answer, ['here', 'not_yet'], 'answer') === 'here') {
      run('UPDATE transactions SET amount = ?, auto_on = NULL WHERE id = ?', input.amount == null ? entry.amount : money(input.amount), id);
      return;
    }
    run('DELETE FROM transactions WHERE id = ?', id);
    const source = one('SELECT * FROM income WHERE id = ?', entry.income_id);
    // Asked about again until it comes. An older payday, with a later one already in, is only removed.
    if (source && source.next_date === nextPayday(source, entry.auto_on)) run('UPDATE income SET next_date = ?, waiting = 1 WHERE id = ?', entry.auto_on, source.id);
  }

  /** Money on hand right now, savings goals left out. The same sum as overview() in money.js. */
  const cashNow = () => one(`SELECT (SELECT opening_cash FROM settings)
      + (SELECT COALESCE(SUM(CASE type WHEN 'income' THEN amount ELSE -amount END), 0) FROM transactions
          WHERE account_id IS NULL OR account_id NOT IN (SELECT id FROM accounts WHERE use = 'credit'))
      - (SELECT COALESCE(SUM(amount), 0) FROM goal_moves)
      + (SELECT COALESCE(SUM(cash_change), 0) FROM transfers) AS total`).total;

  function deleteIncome(id) {
    find('income', id, 'income source');
    run('DELETE FROM income WHERE id = ?', id);
    payChanged();
  }
  /** Records the money as received, then moves the source to its next date. */
  function receiveIncome(id, input) {
    const source = find('income', id, 'income source');
    if (source.auto && source.next_date > addDays(today(), 3)) throw new InputError('This payday is already in. Montra adds the next one by itself.', 409);
    run("INSERT INTO transactions (type, amount, date, note, account_id, income_id) VALUES ('income', ?, ?, ?, ?, ?)", money(input.amount), pastDate(input.date, today()), source.name, accountId(input.account_id, 'everyday'), id);
    run('UPDATE income SET next_date = ?, waiting = 0 WHERE id = ?', source.next_date ? nextPayday(source, source.next_date) : null, id);
    refreshPlan();
  }

  // ---------- Transactions ----------

  function saveTransaction(id, input) {
    const type = oneOf(input.type, ['income', 'expense'], 'type');
    const old = id == null ? null : find('transactions', id, 'transaction');
    const values = [type, money(input.amount), pastDate(input.date, today(), 'date', old?.date), optionalText(input.note, 'note', 120),
      type === 'expense' ? categoryId(input.category_id) : null,
      accountId('account_id' in input ? input.account_id : old?.account_id, type === 'expense' ? 'spending' : 'everyday')];
    if (!old) {
      run('INSERT INTO transactions (type, amount, date, note, category_id, account_id) VALUES (?, ?, ?, ?, ?, ?)', ...values);
      return;
    }
    if (old.type !== type && old.bill_due) throw wrong('type', 'A bill payment can’t become income. Delete it instead.');
    const bill = old.bill_id && one('SELECT * FROM bills WHERE id = ? AND due_date = ? AND paid = 0', old.bill_id, old.bill_due);
    if (bill && values[1] > amountDue(bill) - paidTowards(billState(), bill) + old.amount) throw wrong('amount', 'That’s more than what’s left to pay.');
    run('UPDATE transactions SET type = ?, amount = ?, date = ?, note = ?, category_id = ?, account_id = ?, auto_on = NULL WHERE id = ?', ...values, id);
    settleBill(old.bill_id, old.bill_due, old.amount - values[1]);
  }
  function deleteTransaction(id) {
    const entry = find('transactions', id, 'transaction');
    run('DELETE FROM transactions WHERE id = ?', id);
    settleBill(entry.bill_id, entry.bill_due, entry.amount);
  }

  // ---------- Money can only leave a place that has it ----------

  /** For moving money into savings: the place it comes from must hold that much. */
  function mustHold(id, amount) {
    if (amount > cashNow()) throw wrong('amount', 'That’s more than your current balance.');
    const { accounts, loose } = overview(getState());
    const account = accounts.find((a) => a.id === id);
    if (account && amount > account.balance) throw wrong('amount', `That’s more than ${account.name} has.`);
    if (!account && amount > loose && accounts.some((a) => a.use === 'everyday')) throw wrong('amount', 'There isn’t that much outside your accounts. Choose the account it comes from.');
  }
  /** For taking something back: no place may end up owing money it has already passed on. */
  function withoutShortfall(work) {
    const held = (a) => (a.use === 'savings' ? a.free : a.balance);
    const before = overview(getState()).accounts;
    work();
    const short = overview(getState()).accounts.find((a, i) => a.use !== 'credit' && held(a) < 0 && held(a) < held(before[i]));
    if (short) throw new InputError(`${short.name} has already used that money, so this can’t be deleted. Delete what came after it first, or record a transfer back.`, 409);
  }

  // ---------- Goals ----------

  function saveGoal(id, input) {
    const old = id == null ? null : find('goals', id, 'goal');
    if (input.deadline && input.deadline !== old?.deadline && date(input.deadline, 'deadline') <= today()) {
      throw wrong('deadline', 'Target date must be in the future.');
    }
    const values = [text(input.name, 'name'), money(input.target, 'target'),
      input.deadline ? date(input.deadline, 'deadline') : null, optionalMoney(input.plan, 'plan')];
    const kept = 'account_id' in input ? accountId(input.account_id, 'savings') : old?.account_id ?? null;
    if (!old) {
      if (Number(input.saved) > input.target) throw wrong('saved', 'Amount already saved cannot exceed the target.');
      const goal = insert('INSERT INTO goals (name, target, deadline, plan) VALUES (?, ?, ?, ?)', ...values);
      const saved = optionalMoney(input.saved, 'saved');
      if (saved) {
        // Money saved before Montra: it arrives already protected, so spendable cash stays the same.
        run('INSERT INTO goal_moves (goal_id, amount, date) VALUES (?, ?, ?)', goal, saved, addDays(today(), -400));
        run('UPDATE settings SET opening_cash = opening_cash + ?', saved);
      }
      keepGoalIn(goal, kept);
      return;
    }
    if (old.plan !== values[3]) keepMine(`g${id}`);
    run('UPDATE goals SET name = ?, target = ?, deadline = ?, plan = ? WHERE id = ?', ...values, id);
    keepGoalIn(id, kept);
  }
  /**
   * Says which savings account holds a goal's money. The balance typed for that account already
   * includes money saved for the goal, so it is not added a second time.
   */
  function keepGoalIn(id, account) {
    const goal = find('goals', id, 'goal');
    if (goal.account_id === account) return;
    if (account != null) {
      const unplaced = one('SELECT COALESCE(SUM(amount), 0) AS total FROM goal_moves WHERE goal_id = ? AND kept_in IS NULL', id).total;
      const { free } = balanceOf(account);
      run('UPDATE accounts SET opening = opening - ? WHERE id = ?', Math.min(unplaced, Math.max(0, free)), account);
    }
    run('UPDATE goal_moves SET kept_in = ? WHERE goal_id = ?', account, id);
    run('UPDATE goals SET account_id = ? WHERE id = ?', account, id);
  }
  /**
   * Deleting a goal removes the plan, not the money. What is kept in a savings account stays there, no longer
   * for a goal, and the contributions stay in the history as transfers. Money that was only set aside, not kept
   * in a savings account, becomes everyday money again.
   */
  function deleteGoal(id) {
    find('goals', id, 'goal');
    for (const move of all('SELECT * FROM goal_moves WHERE goal_id = ? AND kept_in IS NOT NULL ORDER BY id', id)) {
      if (move.account_id == null) {
        // Its other side is not an account, so there is no transfer to show.
        run('UPDATE accounts SET opening = opening + ? WHERE id = ?', move.amount, move.kept_in);
        run('UPDATE settings SET opening_cash = opening_cash - ?', move.amount);
        continue;
      }
      const [from, to] = move.amount > 0 ? [move.account_id, move.kept_in] : [move.kept_in, move.account_id];
      run('INSERT INTO transfers (from_id, to_id, amount, cash_change, date) VALUES (?, ?, ?, ?, ?)', from, to, Math.abs(move.amount), -move.amount, move.date);
    }
    run('DELETE FROM goals WHERE id = ?', id);
  }
  function moveGoalMoney(id, input) {
    const goal = find('goals', id, 'goal');
    const direction = oneOf(input.direction, ['in', 'out'], 'direction');
    const amount = money(input.amount);
    const saved = one('SELECT COALESCE(SUM(amount), 0) AS total FROM goal_moves WHERE goal_id = ?', id).total;
    if (direction === 'out' && amount > saved) throw wrong('amount', 'That’s more than you have saved for this goal.');
    if (direction === 'in' && amount > goal.target - saved) throw wrong('amount', 'That’s more than this goal still needs.');
    const account = accountId(input.account_id, 'everyday');
    if (direction === 'in') mustHold(account, amount);
    run('INSERT INTO goal_moves (goal_id, amount, date, account_id, kept_in) VALUES (?, ?, ?, ?, ?)',
      id, direction === 'in' ? amount : -amount, today(), account, goal.account_id);
  }

  /** This cycle's savings for several goals in one step, so one Undo takes all of it back. */
  function setAside(input) {
    const moves = Array.isArray(input.moves) ? input.moves : [];
    if (!moves.length || moves.length > 100) throw wrong('moves', 'Enter an amount for at least one goal.');
    for (const move of moves) moveGoalMoney(Number(move?.goal_id), { direction: 'in', amount: move?.amount, account_id: input.account_id });
  }

  // ---------- The savings jar ----------

  const findJar = () => one('SELECT * FROM goals WHERE jar_amount IS NOT NULL');
  function theJar() {
    const jar = findJar();
    if (!jar) throw new InputError('Start a savings jar first.', 404);
    return jar;
  }
  function saveJar(input) {
    const amount = oneOf(input.amount, [...JAR_AMOUNTS, findJar()?.jar_amount], 'amount'); // a converted jar keeps its own amount
    const every = oneOf(input.every, ['day', 'week'], 'every');
    const kept = accountId(input.account_id, 'savings');
    const target = amount * (every === 'day' ? 365 : 52); // a year of drops
    const old = findJar();
    if (old) run('UPDATE goals SET jar_amount = ?, jar_every = ?, target = ? WHERE id = ?', amount, every, target, old.id);
    keepGoalIn(old?.id ?? insert("INSERT INTO goals (name, target, jar_amount, jar_every) VALUES ('Savings Jar', ?, ?, ?)", target, amount, every), kept);
  }
  function dropInJar(input) {
    const jar = theJar();
    const on = pastDate(input.date, today());
    const account = accountId(input.account_id, 'everyday');
    mustHold(account, jar.jar_amount);
    run('INSERT INTO goal_moves (goal_id, amount, date, account_id, kept_in) VALUES (?, ?, ?, ?, ?)',
      jar.id, jar.jar_amount, on, account, jar.account_id);
  }
  /** Removes everything dropped on one day, as if it never happened. */
  function takeBack(input) {
    const jar = theJar();
    const on = date(input.date);
    const total = (where, ...args) => one(`SELECT COALESCE(SUM(amount), 0) AS total FROM goal_moves WHERE goal_id = ? ${where}`, jar.id, ...args).total;
    if (total('AND amount > 0 AND date = ?', on) > total('')) throw new InputError('Some of that money was already taken out of the jar.', 409);
    run('DELETE FROM goal_moves WHERE goal_id = ? AND amount > 0 AND date = ?', jar.id, on);
  }

  // ---------- Accounts: where the money is kept ----------

  const balanceOf = (id) => overview(getState()).accounts.find((a) => a.id === id);

  /**
   * An everyday account turned out to hold `change` more (or less) than recorded.
   * Money that isn't in any account yet explains it first; only the rest is new to Montra.
   */
  function adjustEveryday(id, change, record) {
    const { loose } = overview(getState());
    const known = change > 0 ? Math.min(change, Math.max(0, loose)) : Math.max(change, Math.min(0, loose));
    run('UPDATE accounts SET opening = opening + ? WHERE id = ?', known, id);
    const rest = change - known;
    if (!rest) return;
    if (record) {
      run('INSERT INTO transactions (type, amount, date, note, account_id) VALUES (?, ?, ?, ?, ?)',
        rest > 0 ? 'income' : 'expense', Math.abs(rest), today(), 'Balance check', id);
      return;
    }
    run('UPDATE accounts SET opening = opening + ? WHERE id = ?', rest, id);
    run('UPDATE settings SET opening_cash = opening_cash + ?', rest);
  }

  function balance(value) {
    if (!Number.isInteger(value) || value < 0 || value > MAX_AMOUNT) throw wrong('balance', 'Enter a valid amount.');
    return value;
  }

  function saveAccount(id, input) {
    const old = id == null ? null : find('accounts', id, 'account');
    const next = { ...old, ...input };
    const name = text(next.name, 'name', 40);
    const type = oneOf(next.type, ['ewallet', 'bank', 'cash', 'credit'], 'type');
    if (old && (type === 'credit') !== (old.use === 'credit')) throw wrong('type', 'Add a new account to change to or from a credit card.');
    const color = oneOf(next.color || '', ['', ...CARD_COLORS], 'color');
    const limit = type === 'credit' ? optionalMoney(next.credit_limit, 'credit_limit') : null;
    const dueDay = type === 'credit' ? next.due_day ?? null : null;
    if (dueDay != null && (!Number.isInteger(dueDay) || dueDay < 1 || dueDay > 31)) throw wrong('due_day', 'Enter a day from 1 to 31.');
    const counted = next.counted === false || next.counted === 0 ? 0 : 1;
    const goals = input.goal_ids ?? [];
    if (!Array.isArray(goals) || goals.length > 200) throw new InputError('Those goals are not valid.');
    const clash = one('SELECT id FROM accounts WHERE name = ? COLLATE NOCASE', name);
    if (clash && clash.id !== id) throw wrong('name', `You already have an account called ${name}.`);
    if (old) {
      run('UPDATE accounts SET name = ?, type = ?, counted = ?, color = ?, credit_limit = ?, due_day = ? WHERE id = ?', name, type, counted, color, limit, dueDay, id);
      if (goals.length && old.use !== 'savings') throw new InputError('Goals are kept in savings accounts.');
      for (const goal of goals) keepGoalIn(goal, id);
      return;
    }
    if (one('SELECT COUNT(*) AS total FROM accounts').total >= 40) throw new InputError('You have reached 40 accounts.');
    const use = type === 'credit' ? 'credit' : oneOf(input.use, ['everyday', 'savings'], 'use');
    const amount = balance(input.balance);
    if (goals.length && use !== 'savings') throw new InputError('Goals are kept in savings accounts.');
    const made = insert('INSERT INTO accounts (name, type, use, counted, opening, checked, color, credit_limit, due_day) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
      name, type, use, counted, { savings: amount, credit: -amount, everyday: 0 }[use], today(), color, limit, dueDay);
    if (use === 'everyday') adjustEveryday(made, amount, false);
    for (const goal of goals) keepGoalIn(goal, made);
  }
  function deleteAccount(id) {
    const account = find('accounts', id, 'account');
    if (account.use === 'credit') {
      // Its purchases stay as spending. They never came out of cash, so cash must not drop when the card is gone.
      const spent = one("SELECT COALESCE(SUM(CASE type WHEN 'expense' THEN amount ELSE -amount END), 0) AS total FROM transactions WHERE account_id = ?", id).total;
      run('UPDATE settings SET opening_cash = opening_cash + ?', spent);
    }
    run('DELETE FROM accounts WHERE id = ?', id);
  }

  /** Compares the real balance with the recorded one, and saves the difference the way the person chose. */
  function checkBalance(id, input) {
    const account = find('accounts', id, 'account');
    const actual = balance(input.balance);
    const now = balanceOf(id);
    if (account.use === 'everyday') adjustEveryday(id, actual - now.balance, input.how === 'record');
    else if (account.use === 'credit') {
      // `actual` is what the card says is owed.
      const more = actual + now.balance;
      if (more > 0 && input.how === 'record') {
        run("INSERT INTO transactions (type, amount, date, note, account_id) VALUES ('expense', ?, ?, 'Balance check', ?)", more, today(), id);
      } else run('UPDATE accounts SET opening = opening - ? WHERE id = ?', more, id);
    } else {
      if (actual < now.for_goals) throw wrong('balance', 'Your goals keep more than that here. Withdraw from the goal first.');
      run('UPDATE accounts SET opening = opening + ? WHERE id = ?', actual - now.balance, id);
    }
    run('UPDATE accounts SET checked = ? WHERE id = ?', today(), id);
  }

  /** Moving your own money is never income or an expense. Only a fee is. */
  function transfer(input) {
    const pickAccount = (field) => {
      if (!Number.isInteger(input[field])) throw wrong(field, 'Choose an account.');
      find('accounts', input[field], 'account');
      return balanceOf(input[field]);
    };
    const from = pickAccount('from_id');
    const to = pickAccount('to_id');
    if (from.id === to.id) throw wrong('to_id', 'Choose a different account.');
    if (from.use === 'credit') throw wrong('from_id', 'Choose where the money came from. A credit card can only be paid.');
    const amount = money(input.amount);
    if (to.use === 'credit' && amount > to.owed) throw wrong('amount', `That’s more than you owe on ${to.name}.`);
    const on = pastDate(input.date, today());
    const fee = optionalMoney(input.fee, 'fee') ?? 0;
    if (fee && from.use === 'savings' && to.use !== 'everyday') throw wrong('fee', 'Add the fee as an expense from an everyday account.');
    // A fee on money leaving savings passes through the everyday account that pays it.
    const moved = amount + (from.use === 'savings' ? fee : 0);
    if (moved > from.free) {
      throw wrong('amount', from.for_goals > 0 ? 'Part of this account is saved for a goal. Withdraw it from the goal first.' : `That’s more than ${from.name} has.`);
    }
    if (from.use === 'everyday' && amount + fee > from.free) throw wrong('amount', `That’s more than ${from.name} has.`);
    const cashChange = (to.use === 'everyday' ? moved : 0) - (from.use === 'everyday' ? moved : 0);
    run('INSERT INTO transfers (from_id, to_id, amount, cash_change, date) VALUES (?, ?, ?, ?, ?)', from.id, to.id, moved, cashChange, on);
    if (fee) {
      run("INSERT INTO transactions (type, amount, date, note, account_id) VALUES ('expense', ?, ?, 'Transfer fee', ?)",
        fee, on, from.use === 'everyday' ? from.id : to.id);
    }
  }
  function deleteTransfer(id) {
    find('transfers', id, 'transfer');
    withoutShortfall(() => run('DELETE FROM transfers WHERE id = ?', id));
  }

  // ---------- Notes ----------

  function saveNote(id, input) {
    const values = [text(input.title, 'title', 60), optionalText(input.body, 'body', 500), input.date ? date(input.date) : null,
      oneOf(input.color ?? 'gold', ['gold', 'teal', 'rose', 'sky'], 'color'), input.done ? 1 : 0];
    if (id == null) {
      if (one('SELECT COUNT(*) AS total FROM notes').total >= 500) throw new InputError('You have reached 500 notes. Delete some to add more.');
      run('INSERT INTO notes (title, body, date, color, done) VALUES (?, ?, ?, ?, ?)', ...values);
      return;
    }
    find('notes', id, 'note');
    run('UPDATE notes SET title = ?, body = ?, date = ?, color = ?, done = ? WHERE id = ?', ...values, id);
  }
  function deleteNote(id) {
    find('notes', id, 'note');
    run('DELETE FROM notes WHERE id = ?', id);
  }

  // ---------- Bills, subscriptions and installments ----------

  function saveBill(id, input) {
    const kind = oneOf(input.kind ?? 'bill', ['bill', 'subscription', 'installment'], 'kind');
    const name = text(input.name, 'name');
    const due = date(input.due_date, 'due_date');
    const category = categoryId(input.category_id);
    let repeats = 'monthly';
    let amount;
    let total = null;
    let fees = 0;
    let payments = null;
    if (kind === 'installment') {
      fees = optionalMoney(input.fees, 'fees') ?? 0;
      total = money(input.price, 'price') + fees;
      payments = input.payments;
      if (!Number.isInteger(payments) || payments < 2 || payments > 60) throw wrong('payments', 'Enter 2 to 60 payments.');
      if (total < payments) throw wrong('price', 'This is too small to split into that many payments.');
      [amount] = splitPayments(total, payments);
      money(amount, 'price');
    } else {
      amount = money(input.amount);
      repeats = oneOf(input.repeats, ['never', 'weekly', 'monthly'], 'repeats');
    }
    if (id == null) {
      run(`INSERT INTO bills (name, amount, due_date, due_day, repeats, category_id, kind, total, fees, payments)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`, name, amount, due, dayOf(due), repeats, category, kind, total, fees, payments);
      return;
    }
    const old = find('bills', id, 'bill');
    if (kind !== old.kind && [kind, old.kind].includes('installment')) throw wrong('kind', 'Add a new entry to change to or from an installment.');
    if (kind === 'installment' && payments <= old.payments_made) throw wrong('payments', `You’ve already made ${old.payments_made} payments.`);
    const rescheduled = old.due_date !== due || old.repeats !== repeats || (kind === 'installment' && payments !== old.payments);
    run(`UPDATE bills SET name = ?, amount = ?, due_date = ?, due_day = ?, repeats = ?, category_id = ?, kind = ?,
           total = ?, fees = ?, payments = ?, paid = ? WHERE id = ?`,
      name, amount, due, old.due_date === due ? old.due_day : dayOf(due), repeats, category, kind,
      total, fees, payments, rescheduled ? 0 : old.paid, id);
    // Part payments already made follow the bill to its new date.
    if (!old.paid && old.due_date !== due) {
      run('UPDATE transactions SET bill_due = ? WHERE bill_id = ? AND bill_due = ?', due, id, old.due_date);
    }
    settleBill(id, due);
  }
  function deleteBill(id) {
    find('bills', id, 'bill');
    run('DELETE FROM bills WHERE id = ?', id); // its payments stay as expenses
  }

  const billState = () => ({ transactions: all('SELECT bill_id, bill_due, amount FROM transactions WHERE bill_id IS NOT NULL') });

  function payBill(id, input) {
    const bill = find('bills', id, 'bill');
    if (bill.paid) throw new InputError('That is already fully paid.', 409);
    const amount = money(input.amount);
    if (amount > amountDue(bill) - paidTowards(billState(), bill)) throw wrong('amount', 'That’s more than what’s left to pay.');
    run(`INSERT INTO transactions (type, amount, date, note, category_id, bill_id, bill_due, account_id) VALUES ('expense', ?, ?, ?, ?, ?, ?, ?)`,
      amount, pastDate(input.date, today()), bill.name, bill.category_id, bill.id, bill.due_date, accountId(input.account_id, 'spending'));
    settleBill(id, bill.due_date);
  }

  /**
   * Moves a bill forward once a due date is fully paid, or back if a payment was removed. `removed` is how much
   * less was paid. When later due dates are already paid the bill can't move back, so what is missing for the
   * older date becomes a one-time bill of its own instead of being forgotten.
   */
  function settleBill(id, due, removed = 0) {
    const bill = id && one('SELECT * FROM bills WHERE id = ?', id);
    if (!bill || !due) return;
    const paid = paidTowards(billState(), bill, due);
    if (due === bill.due_date && !bill.paid) {
      if (paid < amountDue(bill)) return;
      const made = bill.payments_made + 1;
      const finished = bill.repeats === 'never' || (bill.kind === 'installment' && made >= bill.payments);
      run('UPDATE bills SET paid = ?, payments_made = ?, due_date = ? WHERE id = ?',
        finished ? 1 : 0, made, finished ? due : nextDate(due, bill.repeats, bill.due_day), id);
      return;
    }
    const newer = one('SELECT 1 FROM transactions WHERE bill_id = ? AND bill_due > ?', id, due);
    if (!newer && due <= bill.due_date && paid < amountDue(bill, Math.max(0, bill.payments_made - 1))) {
      run('UPDATE bills SET paid = 0, due_date = ?, payments_made = MAX(0, payments_made - 1) WHERE id = ?', due, id);
      return;
    }
    const missing = Math.min(removed, amountDue(bill, Math.max(0, bill.payments_made - 1)) - paid);
    if (newer && missing > 0) {
      run("INSERT INTO bills (name, amount, due_date, due_day, repeats, category_id, kind) VALUES (?, ?, ?, ?, 'never', ?, 'bill')", bill.name, missing, due, dayOf(due), bill.category_id);
    }
  }

  /** First-time setup: everything is saved together, or nothing is. */
  function setUp(input) {
    const list = (value) => {
      if (value != null && (!Array.isArray(value) || value.length > 40)) throw new InputError('Add up to 40 items at a time.');
      if (value && !value.every(isObject)) throw new InputError('One of those items is not valid.');
      return value ?? [];
    };
    // The amounts in this form were typed in the currency on screen. It is only offered before there are any records.
    const { currency, ...settings } = input.settings ?? {};
    if (currency && !hasMoney(everything())) saveSettings({ currency });
    for (const source of list(input.income)) saveIncome(null, source);
    for (const bill of list(input.bills)) saveBill(null, bill);
    for (const goal of list(input.goals)) saveGoal(null, goal);
    saveSettings({ ...settings, onboarded: true });
    if (input.cash != null) {
      // `cash` is what the person has today, so running setup again never adds it on top of the old balance.
      if (!Number.isInteger(input.cash) || input.cash < 0) throw wrong('cash', 'Enter a valid amount.');
      saveSettings({ opening_cash: one('SELECT opening_cash FROM settings').opening_cash + input.cash - cashNow() });
    }
  }

  // ---------- Sample month and starting over ----------

  function erase() {
    for (const table of ['notes', 'transfers', 'transactions', 'goal_moves', 'goals', 'bills', 'income', 'categories', 'accounts']) db.exec(`DELETE FROM ${table}`);
    run("UPDATE settings SET opening_cash = 0, sample = 0, onboarded = 0, cycle_type = 'monthly', cycle_day = 1, preferences = '{}', pay_days = NULL, was = NULL");
    for (const name of ['Food', 'Transport', 'Health', 'Fun', 'Other']) run('INSERT INTO categories (name) VALUES (?)', name);
  }

  /** The ₱35,000 example. Dates sit around today, so it always opens a few days after payday. */
  function loadSample() {
    if (one('SELECT 1 FROM transactions UNION ALL SELECT 1 FROM bills UNION ALL SELECT 1 FROM goals LIMIT 1')) {
      throw new InputError('Erase your own records first. The sample month never replaces them.', 409);
    }
    erase();
    const now = today();
    let payday = addDays(now, -4);
    if (dayOf(payday) > 28) payday = `${payday.slice(0, 8)}28`;
    const peso = (amount) => amount * 100;
    const category = Object.fromEntries([
      ['Necessities', 3000], ['Transportation', 3000], ['Vitamins', 2000], ['Weekend meals', 2000],
      ['Additional food orders', 1000], ['Personal activities', 900],
    ].map(([name, plan]) => {
      run('DELETE FROM categories WHERE name = ?', name);
      return [name, insert("INSERT INTO categories (name, plan, plan_every) VALUES (?, ?, 'month')", name, peso(plan))];
    }));
    run("DELETE FROM categories WHERE plan IS NULL");
    // Salary lands in the bank, then some moves to GCash and cash for the month.
    const account = (name, type, use, color, opening = 0, counted = 1, checked = payday) => insert(
      'INSERT INTO accounts (name, type, use, color, counted, opening, checked) VALUES (?, ?, ?, ?, ?, ?, ?)', name, type, use, color, counted, opening, checked);
    const orders = [[27, 265], [24, 240], [20, 310], [17, 255], [13, 270], [10, 245], [6, 265]];
    const history = orders.reduce((total, [, amount]) => total + peso(amount), 0) + 11 * peso(240);
    const bdo = account('BDO Savings', 'bank', 'savings', 'navy');
    const maya = account('Maya Savings', 'ewallet', 'savings', 'green', 0, 1, addDays(now, -40));
    account('SeaBank, for family', 'bank', 'savings', 'plum', peso(5000), 0);
    const bpi = account('BPI Payroll', 'bank', 'everyday', 'burgundy');
    const gcash = account('GCash', 'ewallet', 'everyday', 'navy', history, 1, now);
    const wallet = account('Cash on hand', 'cash', 'everyday', 'gold', 0, 1, now);
    for (const [to, amount] of [[gcash, 6500], [wallet, 2000]]) {
      run('INSERT INTO transfers (from_id, to_id, amount, cash_change, date) VALUES (?, ?, ?, 0, ?)', bpi, to, peso(amount), payday);
    }
    const spend = (amount, on, note, categoryRef = null, bill = null, due = null) => run(
      "INSERT INTO transactions (type, amount, date, note, category_id, bill_id, bill_due, account_id) VALUES ('expense', ?, ?, ?, ?, ?, ?, ?)",
      peso(amount), on, note, categoryRef, bill, due, bill ? bpi : gcash);
    const addBill = (name, amount, due, kind = 'bill') => insert(
      "INSERT INTO bills (name, amount, due_date, due_day, repeats, kind) VALUES (?, ?, ?, ?, 'monthly', ?)", name, peso(amount), due, dayOf(due), kind);

    insert("INSERT INTO income (name, amount, repeats, next_date, pay_day) VALUES ('Salary', ?, 'monthly', ?, ?)", peso(35000), addMonths(payday, 1), dayOf(payday));
    run("INSERT INTO transactions (type, amount, date, note, account_id) VALUES ('income', ?, ?, 'Salary', ?)", peso(35000), payday, bpi);

    const rentDue = addDays(payday, 1);
    const rent = addBill('Rent', 7000, rentDue);
    spend(7000, rentDue, 'Rent', null, rent, rentDue);
    run('UPDATE bills SET due_date = ?, payments_made = 1 WHERE id = ?', nextDate(rentDue, 'monthly'), rent);
    addBill('Electricity', 2000, addDays(now, 3));
    addBill('Meal plan', 7500, addDays(now, 5));
    addBill('Mobile load', 1800, addDays(now, 9));
    addBill('Netflix', 800, addDays(now, 14), 'subscription');

    // Last month's food orders and rides, so the assistant has habits to look at.
    for (const [ago, amount] of orders) spend(amount, addDays(payday, -ago), 'Food delivery', category['Additional food orders']);
    for (let i = 0; i < 11; i++) spend(240, addDays(payday, -(2 + i * 2)), 'Ride home', category.Transportation);

    const pin = (...note) => run('INSERT INTO notes (title, body, date, color) VALUES (?, ?, ?, ?)', ...note);
    pin('Dinner with friends', 'Set aside around ₱600. Split the bill by GCash.', addDays(now, 6), 'rose');
    pin('Check the electric meter', 'Compare it with last month’s reading.', addDays(now, 2), 'teal');
    pin('Compare internet plans', 'Ask about promos before the contract renews.', null, 'gold');

    const goal = (name, target, deadline, plan, saved, kept) => {
      const id = insert('INSERT INTO goals (name, target, deadline, plan, account_id) VALUES (?, ?, ?, ?, ?)', name, peso(target), deadline, peso(plan), kept);
      run('INSERT INTO goal_moves (goal_id, amount, date, kept_in) VALUES (?, ?, ?, ?)', id, peso(saved), addDays(payday, -40), kept);
      return peso(saved);
    };
    const earlier = goal('Emergency fund', 60000, addMonths(now, 11), 2500, 18000, bdo) + goal('Siargao trip', 15000, addMonths(now, 7), 1500, 4500, maya);
    run("UPDATE settings SET cycle_type = 'monthly', cycle_day = ?, opening_cash = ?, onboarded = 1, sample = 1, preferences = ?",
      dayOf(payday), earlier + history, JSON.stringify({
        meals: 'Weekday lunches and dinners', commute_name: 'Shuttle', commute_fare: peso(60), commute_minutes: 55, ride_minutes: 35, late_trips: 5,
      }));
  }

  const changes = {
    saveAutoplan, checkPay, saveSettings, saveCategory, deleteCategory, savePlans, saveIncome, deleteIncome, receiveIncome,
    saveTransaction, deleteTransaction, saveGoal, deleteGoal, moveGoalMoney, setAside, saveJar, dropInJar, takeBack, saveBill, deleteBill, payBill,
    saveAccount, deleteAccount, checkBalance, transfer, deleteTransfer, saveNote, deleteNote, setUp, erase, loadSample,
  };
  return { collect, getState: () => ({ state: getState() }), once, undo, ...Object.fromEntries(Object.entries(changes).map(([name, fn]) => [name, change(fn)])) };
}
