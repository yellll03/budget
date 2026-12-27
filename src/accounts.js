// Accounts, passwords and sign-in sessions.
//
// accounts.db holds usernames and sessions. Each person's budget is a separate
// file, users/<id>.db, so one person's queries can never reach another's data.

import { createHash, randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { existsSync, mkdirSync, renameSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { DatabaseSync } from 'node:sqlite';
import { createBudget, InputError } from './budget.js';
import { openDatabase } from './db.js';

export const SESSION_DAYS = 30;
const DAY = 86_400_000;
const MAX_OPEN_BUDGETS = 100;

// ---------- Passwords ----------
// scrypt is slow on purpose, which makes stolen hashes expensive to guess.

const scryptAsync = promisify(scrypt);
const hash = (password, salt) => scryptAsync(password.normalize('NFKC'), salt, 32, { N: 16384, r: 8, p: 5 });

async function hashPassword(password) {
  const salt = randomBytes(16);
  return `${salt.toString('hex')}:${(await hash(password, salt)).toString('hex')}`;
}

async function passwordMatches(password, stored) {
  const [salt, expected] = stored.split(':').map((part) => Buffer.from(part, 'hex'));
  return timingSafeEqual(await hash(password, salt), expected);
}

// Compared against when a username does not exist, so both cases take equally long.
const DUMMY = `${'00'.repeat(16)}:${'00'.repeat(32)}`;

function checkUsername(value) {
  const name = typeof value === 'string' ? value.trim() : '';
  if (!/^[A-Za-z0-9_.-]{3,30}$/.test(name)) {
    throw new InputError('Username must be 3 to 30 letters, numbers, dots, dashes or underscores.');
  }
  return name;
}

function checkNewPassword(value) {
  if (typeof value !== 'string' || value.length < 10) throw new InputError('Password must be at least 10 characters.');
  if (value.length > 200) throw new InputError('Password can be at most 200 characters.');
  return value;
}

const typed = (value) => (typeof value === 'string' ? value.slice(0, 200) : '');
// Only a hash of the session token is stored, so a leaked database cannot be used to sign in.
const tokenHash = (token) => createHash('sha256').update(token).digest('hex');

export function openAccounts(dataDir, today) {
  mkdirSync(join(dataDir, 'users'), { recursive: true });
  const db = new DatabaseSync(join(dataDir, 'accounts.db'));
  db.exec(`
    PRAGMA foreign_keys = ON;
    CREATE TABLE IF NOT EXISTS users (
      id            INTEGER PRIMARY KEY AUTOINCREMENT, -- never reuses the id of a deleted account
      username      TEXT NOT NULL UNIQUE COLLATE NOCASE,
      password_hash TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS sessions (
      token_hash TEXT PRIMARY KEY,
      user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      expires_at INTEGER NOT NULL
    );
  `);
  const get = (sql, ...args) => db.prepare(sql).get(...args);
  const run = (sql, ...args) => db.prepare(sql).run(...args);

  // ---------- Budget files ----------

  const open = new Map(); // user id -> { database, budget }, least recently used first
  const budgetFile = (userId) => join(dataDir, 'users', `${userId}.db`);

  function closeBudget(userId) {
    open.get(userId)?.database.close();
    open.delete(userId);
  }

  function budgetFor(userId) {
    let entry = open.get(userId);
    if (!entry) {
      const database = openDatabase(budgetFile(userId));
      entry = { database, budget: createBudget(database, today) };
    }
    open.delete(userId);
    open.set(userId, entry); // now the most recently used
    if (open.size > MAX_OPEN_BUDGETS) closeBudget(open.keys().next().value);
    return entry.budget;
  }

  // ---------- Sessions ----------

  function startSession(userId) {
    run('DELETE FROM sessions WHERE expires_at < ?', Date.now());
    const token = randomBytes(32).toString('base64url');
    run('INSERT INTO sessions VALUES (?, ?, ?)', tokenHash(token), userId, Date.now() + SESSION_DAYS * DAY);
    return token;
  }

  const userForToken = (token) => token ? get(
    `SELECT u.id, u.username FROM sessions s JOIN users u ON u.id = s.user_id
      WHERE s.token_hash = ? AND s.expires_at > ?`, tokenHash(token), Date.now()) : undefined;

  const signOut = (token) => { if (token) run('DELETE FROM sessions WHERE token_hash = ?', tokenHash(token)); };

  // ---------- Accounts ----------

  async function signUp(input) {
    const username = checkUsername(input.username);
    const passwordHash = await hashPassword(checkNewPassword(input.password));
    if (get('SELECT 1 FROM users WHERE username = ?', username)) throw new InputError('That username is taken.', 409);
    const first = !get('SELECT 1 FROM users');
    const id = Number(run('INSERT INTO users (username, password_hash) VALUES (?, ?)', username, passwordHash).lastInsertRowid);

    // Version 1 had no accounts. Give its data to the first account made on the same computer.
    const oldFile = join(dataDir, 'budget.db');
    if (first && existsSync(oldFile)) renameSync(oldFile, budgetFile(id));
    return startSession(id);
  }

  async function signIn(input) {
    const user = get('SELECT * FROM users WHERE username = ?', typed(input.username).trim());
    const matches = await passwordMatches(typed(input.password), user?.password_hash ?? DUMMY);
    if (!user || !matches) throw new InputError('Wrong username or password.', 401);
    return startSession(user.id);
  }

  async function confirmPassword(userId, password) {
    const user = get('SELECT password_hash FROM users WHERE id = ?', userId);
    if (!user || !(await passwordMatches(typed(password), user.password_hash))) {
      throw new InputError('Your current password is not correct.', 403);
    }
  }

  /** Changes the password and signs out every device, then signs this one back in. */
  async function changePassword(userId, input) {
    const next = checkNewPassword(input.new_password);
    await confirmPassword(userId, input.password);
    run('UPDATE users SET password_hash = ? WHERE id = ?', await hashPassword(next), userId);
    run('DELETE FROM sessions WHERE user_id = ?', userId);
    return startSession(userId);
  }

  async function deleteAccount(userId, input) {
    await confirmPassword(userId, input.password);
    run('DELETE FROM users WHERE id = ?', userId);
    closeBudget(userId);
    rmSync(budgetFile(userId), { force: true });
  }

  function close() {
    for (const id of [...open.keys()]) closeBudget(id);
    db.close();
  }

  return { budgetFor, userForToken, signUp, signIn, signOut, changePassword, deleteAccount, close };
}
