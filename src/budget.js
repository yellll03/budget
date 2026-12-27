// The budgeting rules. Nothing in this file knows about HTTP, so it can be
// tested or reused on its own.

import { addDays, daysBetween, isDate, nextDue, startOfWeek } from './dates.js';
import { inTransaction } from './db.js';

export class InputError extends Error {
  /** fields says which form fields are wrong: { email: 'Enter your email address.' } */
  constructor(message, status = 400, fields = undefined) {
    super(message);
    this.status = status;
    this.fields = fields;
  }
}

const MAX_AMOUNT = 100_000_000_00; // ₱100 million, in centavos

// ---------- Checking input ----------

function money(value, label = 'Amount') {
  if (!Number.isInteger(value) || value <= 0 || value > MAX_AMOUNT) {
    throw new InputError(`${label} must be more than ₱0 and no more than ₱100,000,000.`);
  }
  return value;
}
const optionalMoney = (value, label) => (value == null ? null : money(value, label));

function text(value, label, max = 80) {
  const clean = typeof value === 'string' ? value.trim() : '';
  if (!clean) throw new InputError(`${label} is required.`);
  if (clean.length > max) throw new InputError(`${label} can be at most ${max} characters.`);
  return clean;
}

function note(value) {
  const clean = typeof value === 'string' ? value.trim() : '';
  if (clean.length > 200) throw new InputError('Note can be at most 200 characters.');
  return clean;
}

function date(value, label = 'Date') {
  if (!isDate(value)) throw new InputError(`${label} is not a valid date.`);
  return value;
}

function oneOf(value, options, label) {
  if (!options.includes(value)) throw new InputError(`${label} must be one of: ${options.join(', ')}.`);
  return value;
}

export function createBudget(db, today) {
  const one = (sql, ...args) => db.prepare(sql).get(...args);
  const all = (sql, ...args) => db.prepare(sql).all(...args);
  const run = (sql, ...args) => db.prepare(sql).run(...args);
  const sum = (sql, ...args) => one(sql, ...args).total ?? 0;

  function find(table, id, label) {
    const row = one(`SELECT * FROM ${table} WHERE id = ?`, id); // table is never user input
    if (!row) throw new InputError(`That ${label} no longer exists.`, 404);
    return row;
  }

  function categoryId(value) {
    if (value == null) return null;
    if (!Number.isInteger(value)) throw new InputError('Choose a category from the list.');
    return find('categories', value, 'category').id;
  }

  // ---------- Settings ----------

  const getSettings = () => one('SELECT weekly_allowance, week_start FROM settings');

  function updateSettings(input) {
    const allowance = optionalMoney(input.weekly_allowance, 'Weekly allowance');
    const weekStart = oneOf(input.week_start, [0, 1, 2, 3, 4, 5, 6], 'First day of the week');
    run('UPDATE settings SET weekly_allowance = ?, week_start = ?', allowance, weekStart);
    return getSettings();
  }

  // ---------- Categories ----------

  const listCategories = () => all('SELECT * FROM categories ORDER BY id');

  function saveCategory(id, input) {
    const name = text(input.name, 'Name', 40);
    const limit = optionalMoney(input.weekly_limit, 'Weekly limit');
    const clash = one('SELECT id FROM categories WHERE name = ?', name);
    if (clash && clash.id !== id) throw new InputError(`You already have a category called ${name}.`);
    if (id == null) {
      id = Number(run('INSERT INTO categories (name, weekly_limit) VALUES (?, ?)', name, limit).lastInsertRowid);
    } else {
      find('categories', id, 'category');
      run('UPDATE categories SET name = ?, weekly_limit = ? WHERE id = ?', name, limit, id);
    }
    return find('categories', id, 'category');
  }

  function deleteCategory(id) {
    find('categories', id, 'category');
    run('DELETE FROM categories WHERE id = ?', id);
  }

  // ---------- Income and expenses ----------

  function listTransactions({ month, type, category } = {}) {
    const where = [];
    const args = [];
    if (month) {
      if (!isDate(`${month}-01`)) throw new InputError('Month is not valid.');
      where.push('t.date LIKE ?');
      args.push(`${month}-%`);
    }
    if (type) {
      where.push('t.type = ?');
      args.push(oneOf(type, ['income', 'expense'], 'Type'));
    }
    if (category === 'none') {
      where.push("t.category_id IS NULL AND t.type = 'expense'");
    } else if (category) {
      where.push('t.category_id = ?');
      args.push(Number(category));
    }
    return all(
      `SELECT t.*, c.name AS category_name
         FROM transactions t LEFT JOIN categories c ON c.id = t.category_id
        ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
        ORDER BY t.date DESC, t.id DESC`,
      ...args,
    );
  }

  function saveTransaction(id, input) {
    const type = oneOf(input.type, ['income', 'expense'], 'Type');
    const values = [
      type,
      money(input.amount),
      date(input.date),
      note(input.note),
      type === 'expense' ? categoryId(input.category_id) : null,
    ];
    if (id == null) {
      id = Number(
        run('INSERT INTO transactions (type, amount, date, note, category_id) VALUES (?, ?, ?, ?, ?)', ...values)
          .lastInsertRowid,
      );
    } else {
      const old = find('transactions', id, 'entry');
      if (old.type !== type && (old.allowance_week || old.bill_due)) {
        throw new InputError('Allowance and bill payments cannot switch between income and expense.');
      }
      run('UPDATE transactions SET type = ?, amount = ?, date = ?, note = ?, category_id = ? WHERE id = ?', ...values, id);
    }
    return find('transactions', id, 'entry');
  }

  function deleteTransaction(id) {
    const entry = find('transactions', id, 'entry');
    inTransaction(db, () => {
      run('DELETE FROM transactions WHERE id = ?', id);
      if (!entry.bill_id) return;
      // Deleting the latest payment of a bill makes that bill due again.
      const newer = one('SELECT 1 FROM transactions WHERE bill_id = ? AND bill_due > ?', entry.bill_id, entry.bill_due);
      if (!newer) run('UPDATE bills SET due_date = ?, paid = 0 WHERE id = ?', entry.bill_due, entry.bill_id);
    });
  }

  function receiveAllowance() {
    const { weekly_allowance: amount, week_start: weekStart } = getSettings();
    if (!amount) throw new InputError('Set your weekly allowance first.');
    const start = startOfWeek(today(), weekStart);
    if (allowanceReceived(start)) throw new InputError('This week’s allowance is already recorded.', 409);
    const { lastInsertRowid } = run(
      "INSERT INTO transactions (type, amount, date, note, allowance_week) VALUES ('income', ?, ?, 'Weekly allowance', ?)",
      amount, today(), start,
    );
    return find('transactions', Number(lastInsertRowid), 'entry');
  }

  const allowanceReceived = (start) =>
    one('SELECT * FROM transactions WHERE allowance_week BETWEEN ? AND ?', start, addDays(start, 6));

  // ---------- Savings goals ----------

  function listGoals() {
    const rows = all(`
      SELECT g.*, COALESCE(SUM(m.amount), 0) AS saved
        FROM goals g LEFT JOIN goal_moves m ON m.goal_id = g.id
       GROUP BY g.id ORDER BY g.id`);
    return rows.map((goal) => {
      const left = Math.max(0, goal.target - goal.saved);
      let perWeek = null;
      if (goal.deadline && left > 0 && goal.deadline >= today()) {
        const weeks = Math.max(1, Math.ceil(daysBetween(today(), goal.deadline) / 7));
        perWeek = Math.ceil(left / weeks);
      }
      return { ...goal, left, per_week: perWeek };
    });
  }

  function saveGoal(id, input) {
    const values = [
      text(input.name, 'Name'),
      money(input.target, 'Target'),
      input.deadline ? date(input.deadline, 'Target date') : null,
    ];
    if (id == null) {
      id = Number(run('INSERT INTO goals (name, target, deadline) VALUES (?, ?, ?)', ...values).lastInsertRowid);
    } else {
      find('goals', id, 'goal');
      run('UPDATE goals SET name = ?, target = ?, deadline = ? WHERE id = ?', ...values, id);
    }
    return listGoals().find((goal) => goal.id === id);
  }

  function deleteGoal(id) {
    find('goals', id, 'goal');
    run('DELETE FROM goals WHERE id = ?', id);
  }

  function moveGoalMoney(id, input) {
    const goal = find('goals', id, 'goal');
    const direction = oneOf(input.direction, ['in', 'out'], 'Direction');
    const amount = money(input.amount);
    if (direction === 'out') {
      const saved = sum('SELECT SUM(amount) AS total FROM goal_moves WHERE goal_id = ?', id);
      if (amount > saved) throw new InputError(`You can’t take out more than you have saved for ${goal.name}.`);
    }
    run('INSERT INTO goal_moves (goal_id, amount, date) VALUES (?, ?, ?)', id, direction === 'in' ? amount : -amount, today());
    return listGoals().find((row) => row.id === id);
  }

  // ---------- Bills ----------

  const listBills = () =>
    all(`SELECT b.*, c.name AS category_name
           FROM bills b LEFT JOIN categories c ON c.id = b.category_id
          ORDER BY b.paid, b.due_date, b.id`)
      .map((bill) => ({ ...bill, days_until: daysBetween(today(), bill.due_date) }));

  function saveBill(id, input) {
    const due = date(input.due_date, 'Due date');
    const repeats = oneOf(input.repeats, ['never', 'weekly', 'monthly'], 'Repeats');
    const name = text(input.name, 'Name');
    const amount = money(input.amount);
    const category = categoryId(input.category_id);
    let dueDay = Number(due.slice(8));
    if (id == null) {
      id = Number(
        run('INSERT INTO bills (name, amount, due_date, due_day, repeats, category_id) VALUES (?, ?, ?, ?, ?, ?)',
          name, amount, due, dueDay, repeats, category).lastInsertRowid,
      );
    } else {
      const old = find('bills', id, 'bill');
      const rescheduled = old.due_date !== due || old.repeats !== repeats;
      if (old.due_date === due) dueDay = old.due_day;
      run('UPDATE bills SET name = ?, amount = ?, due_date = ?, due_day = ?, repeats = ?, category_id = ?, paid = ? WHERE id = ?',
        name, amount, due, dueDay, repeats, category, rescheduled ? 0 : old.paid, id);
    }
    return listBills().find((bill) => bill.id === id);
  }

  function deleteBill(id) {
    find('bills', id, 'bill');
    run('DELETE FROM bills WHERE id = ?', id);
  }

  /** Records the expense, then moves a repeating bill to its next due date. */
  function payBill(id, input) {
    const bill = find('bills', id, 'bill');
    if (bill.paid) throw new InputError('That bill is already paid.', 409);
    const amount = money(input.amount);
    const paidOn = date(input.date);
    inTransaction(db, () => {
      run(`INSERT INTO transactions (type, amount, date, note, category_id, bill_id, bill_due)
           VALUES ('expense', ?, ?, ?, ?, ?, ?)`,
        amount, paidOn, bill.name, bill.category_id, bill.id, bill.due_date);
      if (bill.repeats === 'never') run('UPDATE bills SET paid = 1 WHERE id = ?', id);
      else run('UPDATE bills SET due_date = ? WHERE id = ?', nextDue(bill.due_date, bill.repeats, bill.due_day), id);
    });
    return listBills().find((row) => row.id === id);
  }

  // ---------- The weekly picture ----------

  function getWeek(anyDate) {
    const settings = getSettings();
    const now = today();
    const currentStart = startOfWeek(now, settings.week_start);
    const start = anyDate ? startOfWeek(date(anyDate), settings.week_start) : currentStart;
    const end = addDays(start, 6);
    const isCurrent = start === currentStart;

    // This week can plan with an allowance that has not arrived yet.
    // Any other week only counts the allowance that was actually recorded.
    const received = allowanceReceived(start);
    const allowance = received?.amount ?? (isCurrent ? settings.weekly_allowance ?? 0 : 0);

    const extraIncome = sum(
      "SELECT SUM(amount) AS total FROM transactions WHERE type = 'income' AND allowance_week IS NULL AND date BETWEEN ? AND ?",
      start, end);
    const spent = sum(
      "SELECT SUM(amount) AS total FROM transactions WHERE type = 'expense' AND date BETWEEN ? AND ?", start, end);
    const saved = sum('SELECT SUM(amount) AS total FROM goal_moves WHERE date BETWEEN ? AND ?', start, end);
    // Money already spoken for: unpaid bills due by the end of this week, overdue ones included.
    const billsDue = isCurrent
      ? sum('SELECT SUM(amount) AS total FROM bills WHERE paid = 0 AND due_date <= ?', end)
      : 0;

    const left = allowance + extraIncome - spent - saved - billsDue;
    const daysLeft = isCurrent ? daysBetween(now, end) + 1 : 0;

    const categories = all(
      `SELECT c.id, c.name, c.weekly_limit, COALESCE(SUM(t.amount), 0) AS spent
         FROM categories c
         LEFT JOIN transactions t
           ON t.category_id = c.id AND t.type = 'expense' AND t.date BETWEEN ? AND ?
        GROUP BY c.id ORDER BY c.id`, start, end);
    const uncategorised = spent - categories.reduce((total, c) => total + c.spent, 0);

    const perDay = new Map(
      all("SELECT date, SUM(amount) AS total FROM transactions WHERE type = 'expense' AND date BETWEEN ? AND ? GROUP BY date", start, end)
        .map((row) => [row.date, row.total]));
    const days = Array.from({ length: 7 }, (_, i) => {
      const day = addDays(start, i);
      return { date: day, spent: perDay.get(day) ?? 0 };
    });

    const onHand =
      sum("SELECT SUM(CASE type WHEN 'income' THEN amount ELSE -amount END) AS total FROM transactions") -
      sum('SELECT SUM(amount) AS total FROM goal_moves');

    return {
      today: now, start, end, is_current: isCurrent, previous: addDays(start, -7), next: addDays(start, 7),
      allowance_set: settings.weekly_allowance != null, allowance_received: Boolean(received),
      allowance, extra_income: extraIncome, spent, saved, bills_due: billsDue,
      left, days_left: daysLeft, per_day: left > 0 && daysLeft ? Math.floor(left / daysLeft) : 0,
      on_hand: onHand, categories, uncategorised, days,
    };
  }

  return {
    getSettings, updateSettings, listCategories, saveCategory, deleteCategory,
    listTransactions, saveTransaction, deleteTransaction, receiveAllowance,
    listGoals, saveGoal, deleteGoal, moveGoalMoney,
    listBills, saveBill, deleteBill, payBill, getWeek,
  };
}
