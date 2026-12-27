// The database code from Baon version 3, kept only to test upgrading old files.
// Opens the SQLite database and creates the tables the first time.
// All money is stored as whole centavos (₱1.00 = 100) because decimals such as
// 0.1 + 0.2 are not exact in floating point.

import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';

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

export function openDatabase(file) {
  if (file !== ':memory:') mkdirSync(dirname(file), { recursive: true });
  const db = new DatabaseSync(file);
  db.exec('PRAGMA foreign_keys = ON;');
  db.exec(SCHEMA);

  const firstRun = !db.prepare('SELECT 1 FROM settings').get();
  if (firstRun) {
    db.exec('INSERT INTO settings (id) VALUES (1)');
    const add = db.prepare('INSERT INTO categories (name) VALUES (?)');
    for (const name of STARTER_CATEGORIES) add.run(name);
  }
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
