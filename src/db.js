// Opens the SQLite database and creates the tables the first time.
// All money is stored as whole centavos (₱1.00 = 100) because decimals such as
// 0.1 + 0.2 are not exact in floating point.

import { DatabaseSync } from 'node:sqlite';
import { copyFileSync, existsSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { addDays, startOfWeek } from './dates.js';

// The tables as the first version made them. MONTRA below upgrades them, so new and old
// files go through the same steps and end up identical.
const SCHEMA = `
  CREATE TABLE IF NOT EXISTS settings (
    id               INTEGER PRIMARY KEY CHECK (id = 1),
    weekly_allowance INTEGER CHECK (weekly_allowance > 0),
    week_start       INTEGER NOT NULL DEFAULT 1 CHECK (week_start BETWEEN 0 AND 6)
  );

  CREATE TABLE IF NOT EXISTS categories (
    id           INTEGER PRIMARY KEY,
    name         TEXT NOT NULL UNIQUE COLLATE NOCASE,
    weekly_limit INTEGER CHECK (weekly_limit > 0)
  );

  CREATE TABLE IF NOT EXISTS bills (
    id          INTEGER PRIMARY KEY,
    name        TEXT NOT NULL,
    amount      INTEGER NOT NULL CHECK (amount > 0),
    due_date    TEXT NOT NULL,
    due_day     INTEGER NOT NULL,
    repeats     TEXT NOT NULL CHECK (repeats IN ('never', 'weekly', 'monthly')),
    category_id INTEGER REFERENCES categories(id) ON DELETE SET NULL,
    paid        INTEGER NOT NULL DEFAULT 0
  );

  CREATE TABLE IF NOT EXISTS transactions (
    id             INTEGER PRIMARY KEY,
    type           TEXT NOT NULL CHECK (type IN ('income', 'expense')),
    amount         INTEGER NOT NULL CHECK (amount > 0),
    date           TEXT NOT NULL,
    note           TEXT NOT NULL DEFAULT '',
    category_id    INTEGER REFERENCES categories(id) ON DELETE SET NULL,
    allowance_week TEXT UNIQUE,  -- set only on "allowance received" rows
    bill_id        INTEGER REFERENCES bills(id) ON DELETE SET NULL,
    bill_due       TEXT          -- which due date this payment covered
  );
  CREATE INDEX IF NOT EXISTS idx_transactions_date ON transactions(date);

  CREATE TABLE IF NOT EXISTS goals (
    id       INTEGER PRIMARY KEY,
    name     TEXT NOT NULL,
    target   INTEGER NOT NULL CHECK (target > 0),
    deadline TEXT
  );

  CREATE TABLE IF NOT EXISTS goal_moves (
    id      INTEGER PRIMARY KEY,
    goal_id INTEGER NOT NULL REFERENCES goals(id) ON DELETE CASCADE,
    amount  INTEGER NOT NULL CHECK (amount <> 0),  -- negative = taken back out
    date    TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_goal_moves_goal ON goal_moves(goal_id);
`;

const STARTER_CATEGORIES = ['Food', 'Transport', 'School', 'Load and data', 'Fun', 'Other'];

export const VERSION = 9;

const MONTRA = `
  ALTER TABLE categories RENAME COLUMN weekly_limit TO plan;
  ALTER TABLE categories ADD COLUMN plan_every TEXT NOT NULL DEFAULT 'month' CHECK (plan_every IN ('week', 'month'));

  ALTER TABLE settings ADD COLUMN cycle_type TEXT NOT NULL DEFAULT 'monthly'
    CHECK (cycle_type IN ('weekly', 'semimonthly', 'monthly', 'irregular', 'custom'));
  ALTER TABLE settings ADD COLUMN cycle_day INTEGER NOT NULL DEFAULT 1 CHECK (cycle_day BETWEEN 1 AND 28);
  ALTER TABLE settings ADD COLUMN cycle_start TEXT;
  ALTER TABLE settings ADD COLUMN cycle_end TEXT;
  ALTER TABLE settings ADD COLUMN currency TEXT NOT NULL DEFAULT 'PHP';
  ALTER TABLE settings ADD COLUMN display_name TEXT NOT NULL DEFAULT '';
  ALTER TABLE settings ADD COLUMN opening_cash INTEGER NOT NULL DEFAULT 0;
  ALTER TABLE settings ADD COLUMN onboarded INTEGER NOT NULL DEFAULT 0;
  ALTER TABLE settings ADD COLUMN sample INTEGER NOT NULL DEFAULT 0;
  ALTER TABLE settings ADD COLUMN preferences TEXT NOT NULL DEFAULT '{}';

  CREATE TABLE income (
    id        INTEGER PRIMARY KEY,
    name      TEXT NOT NULL,
    amount    INTEGER NOT NULL CHECK (amount > 0),
    repeats   TEXT NOT NULL CHECK (repeats IN ('weekly', 'semimonthly', 'monthly', 'irregular')),
    next_date TEXT,
    pay_day   INTEGER
  );

  ALTER TABLE bills ADD COLUMN kind TEXT NOT NULL DEFAULT 'bill' CHECK (kind IN ('bill', 'subscription', 'installment'));
  ALTER TABLE bills ADD COLUMN total INTEGER;    -- installments: price plus fees
  ALTER TABLE bills ADD COLUMN fees INTEGER NOT NULL DEFAULT 0;
  ALTER TABLE bills ADD COLUMN payments INTEGER; -- installments: how many
  ALTER TABLE bills ADD COLUMN payments_made INTEGER NOT NULL DEFAULT 0;

  ALTER TABLE goals ADD COLUMN plan INTEGER CHECK (plan > 0); -- planned saving per month

  CREATE TABLE undo (token TEXT PRIMARY KEY, data TEXT NOT NULL); -- only the latest change
`;

const NOTES = `
  CREATE TABLE notes (
    id    INTEGER PRIMARY KEY,
    title TEXT NOT NULL,
    body  TEXT NOT NULL DEFAULT '',
    date  TEXT, -- the calendar day it is pinned to; empty means not pinned
    color TEXT NOT NULL DEFAULT 'gold' CHECK (color IN ('gold', 'teal', 'rose', 'sky')),
    done  INTEGER NOT NULL DEFAULT 0
  );
`;

// Where the money is kept. Accounts split up money Montra already counts; they never add a second copy of it.
const ACCOUNTS = `
  CREATE TABLE accounts (
    id      INTEGER PRIMARY KEY,
    name    TEXT NOT NULL,
    type    TEXT NOT NULL CHECK (type IN ('ewallet', 'bank', 'cash')),
    use     TEXT NOT NULL CHECK (use IN ('everyday', 'savings')),
    counted INTEGER NOT NULL DEFAULT 1, -- 0 leaves it out of net savings only
    opening INTEGER NOT NULL DEFAULT 0,
    checked TEXT NOT NULL               -- the day its balance was last compared with the real one
  );
  CREATE TABLE transfers (
    id          INTEGER PRIMARY KEY,
    from_id     INTEGER REFERENCES accounts(id) ON DELETE SET NULL,
    to_id       INTEGER REFERENCES accounts(id) ON DELETE SET NULL,
    amount      INTEGER NOT NULL CHECK (amount > 0),
    cash_change INTEGER NOT NULL, -- what it did to everyday money; kept so deleting an account changes nothing
    date        TEXT NOT NULL
  );
  ALTER TABLE transactions ADD COLUMN account_id INTEGER REFERENCES accounts(id) ON DELETE SET NULL;
  ALTER TABLE goals ADD COLUMN account_id INTEGER REFERENCES accounts(id) ON DELETE SET NULL;      -- where its money is kept
  ALTER TABLE goal_moves ADD COLUMN account_id INTEGER REFERENCES accounts(id) ON DELETE SET NULL; -- the everyday side
  ALTER TABLE goal_moves ADD COLUMN kept_in INTEGER REFERENCES accounts(id) ON DELETE SET NULL;    -- the savings side
`;

// Credit cards: money owed, kept apart from cash. SQLite can't change a CHECK, so the table is copied into a new one.
const CARDS = `
  CREATE TABLE accounts_new (
    id           INTEGER PRIMARY KEY,
    name         TEXT NOT NULL,
    type         TEXT NOT NULL CHECK (type IN ('ewallet', 'bank', 'cash', 'credit')),
    use          TEXT NOT NULL CHECK (use IN ('everyday', 'savings', 'credit')),
    counted      INTEGER NOT NULL DEFAULT 1,
    opening      INTEGER NOT NULL DEFAULT 0, -- below zero on a credit card: what was already owed
    checked      TEXT NOT NULL,
    color        TEXT NOT NULL DEFAULT '',   -- empty means the usual color for its type
    credit_limit INTEGER CHECK (credit_limit > 0),
    due_day      INTEGER CHECK (due_day BETWEEN 1 AND 31),
    CHECK ((type = 'credit') = (use = 'credit'))
  );
  INSERT INTO accounts_new (id, name, type, use, counted, opening, checked)
    SELECT id, name, type, use, counted, opening, checked FROM accounts;
  DROP TABLE accounts;
  ALTER TABLE accounts_new RENAME TO accounts;

  -- The savings jar is one goal with a fixed amount to drop in. Its money is protected like any other goal's.
  ALTER TABLE goals ADD COLUMN jar_amount INTEGER CHECK (jar_amount > 0);
  ALTER TABLE goals ADD COLUMN jar_every TEXT CHECK (jar_every IN ('day', 'week'));
`;

// What an amount was before its currency was changed (convert.js).
const CURRENCY = ['settings', 'accounts', 'categories', 'income', 'bills', 'goals', 'transactions', 'goal_moves', 'transfers']
  .map((table) => `ALTER TABLE ${table} ADD COLUMN was TEXT;`).join('\n');

// Paydays Montra knows by itself, and income it adds on the day.
const PAYDAYS = `
  ALTER TABLE income ADD COLUMN pay_days TEXT;                      -- days of the month, such as "15,30"
  ALTER TABLE income ADD COLUMN early INTEGER NOT NULL DEFAULT 0;   -- 1: paid on Friday when payday is on a weekend
  ALTER TABLE income ADD COLUMN auto INTEGER NOT NULL DEFAULT 0;    -- 1: recorded on payday without asking
  ALTER TABLE income ADD COLUMN waiting INTEGER NOT NULL DEFAULT 0; -- 1: this payday is late, so ask instead
  ALTER TABLE income ADD COLUMN account_id INTEGER REFERENCES accounts(id) ON DELETE SET NULL;
  ALTER TABLE transactions ADD COLUMN income_id INTEGER REFERENCES income(id) ON DELETE SET NULL;
  ALTER TABLE transactions ADD COLUMN auto_on TEXT;                 -- the payday it was added for, until the person has checked it
  ALTER TABLE settings ADD COLUMN pay_days TEXT;                    -- the budget cycle starts on these days
`;

function upgradeToMontra(db, today) {
  const old = db.prepare('SELECT weekly_allowance, week_start FROM settings').get();
  const used = old.weekly_allowance != null || Boolean(db.prepare(`
    SELECT 1 FROM transactions UNION ALL SELECT 1 FROM bills UNION ALL SELECT 1 FROM goals LIMIT 1`).get());
  db.exec(MONTRA);
  if (used) {
    // The first version worked in weeks, so its limits and allowance stay weekly.
    db.exec("UPDATE categories SET plan_every = 'week'; UPDATE settings SET cycle_type = 'weekly', onboarded = 1;");
  }
  if (old.weekly_allowance != null) {
    const week = startOfWeek(today, old.week_start);
    const received = db.prepare('SELECT 1 FROM transactions WHERE allowance_week BETWEEN ? AND ?').get(week, addDays(week, 6));
    db.prepare("INSERT INTO income (name, amount, repeats, next_date) VALUES ('Weekly allowance', ?, 'weekly', ?)")
      .run(old.weekly_allowance, received ? addDays(week, 7) : week);
  }
}

export function openDatabase(file, today) {
  const existing = file !== ':memory:' && existsSync(file);
  if (file !== ':memory:') mkdirSync(dirname(file), { recursive: true });
  const db = new DatabaseSync(file);
  db.exec('PRAGMA foreign_keys = ON;');
  const { user_version: version } = db.prepare('PRAGMA user_version').get();
  if (version >= VERSION) return db;

  // Keep an untouched copy of the file from before the upgrade.
  if (existing && version < 4 && !existsSync(`${file}.before-montra`)) copyFileSync(file, `${file}.before-montra`);

  if (existing && version === 5 && !existsSync(`${file}.before-accounts`)) copyFileSync(file, `${file}.before-accounts`);
  if (existing && version === 6 && !existsSync(`${file}.before-cards`)) copyFileSync(file, `${file}.before-cards`);

  // Off while the accounts table is replaced, so the entries that point at it keep their account.
  db.exec('PRAGMA foreign_keys = OFF;');

  inTransaction(db, () => {
    if (version < 4) {
      db.exec(SCHEMA);
      if (!db.prepare('SELECT 1 FROM settings').get()) {
        db.exec('INSERT INTO settings (id) VALUES (1)');
        const add = db.prepare('INSERT INTO categories (name) VALUES (?)');
        for (const name of STARTER_CATEGORIES) add.run(name);
      }
      upgradeToMontra(db, today);
    }
    if (version < 5) db.exec(NOTES);
    if (version < 6) db.exec(ACCOUNTS);
    if (version < 7) db.exec(CARDS);
    if (version < 8) db.exec(CURRENCY);
    if (version < 9) db.exec(PAYDAYS);
    if (db.prepare('PRAGMA foreign_key_check').all().length) throw new Error('The upgrade left records without an account.');
    db.exec(`PRAGMA user_version = ${VERSION}`);
  });
  db.exec('PRAGMA foreign_keys = ON;');
  return db;
}

/** Runs fn so that either all of its changes are saved or none are. */
export function inTransaction(db, fn) {
  db.exec('BEGIN');
  try {
    const result = fn();
    db.exec('COMMIT');
    return result;
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}
