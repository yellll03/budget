// Accounts, passwords and sign-in sessions.
//
// accounts.db holds usernames, sessions and the devices that get reminders. Each person's budget is
// kept apart, so one person's queries can never reach another's data: in Firestore when that is set
// up (cloud.js), or else in a separate file, users/<id>.db.

import { createHash, randomBytes, randomUUID, scrypt, timingSafeEqual } from 'node:crypto';
import { existsSync, mkdirSync, renameSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { DatabaseSync } from 'node:sqlite';
import { emailProblem, passwordProblem, usernameProblem } from '../public/rules.js';
import { createBudget, InputError } from './budget.js';
import { MOVED } from './cloud.js';
import { openDatabase } from './db.js';

export const SESSION_DAYS = 30; // with "Keep me signed in"
const SHORT_SESSION_DAYS = 1; // without it; the browser also forgets the cookie when it closes
const DAY = 86_400_000;
const RESET_HOURS = 24; // how long a password set from a reset link can still be brought to Montra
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

/** Collects every problem first, so a form can show them all at once. */
function refuse(problems, status = 400) {
  const fields = Object.fromEntries(Object.entries(problems).filter(([, message]) => message));
  if (Object.keys(fields).length) throw new InputError(Object.values(fields)[0], status, fields);
}

const typed = (value, max = 200) => (typeof value === 'string' ? value.slice(0, max) : '');
// Only a hash of the session token is stored, so a leaked database cannot be used to sign in.
const tokenHash = (token) => createHash('sha256').update(token).digest('hex');

/** cloud is what createCloud() returns, or null to keep records in files. */
export function openAccounts(dataDir, today, cloud = null) {
  mkdirSync(join(dataDir, 'users'), { recursive: true });
  const db = new DatabaseSync(join(dataDir, 'accounts.db'));
  db.exec(`
    PRAGMA foreign_keys = ON;
    CREATE TABLE IF NOT EXISTS users (
      id            INTEGER PRIMARY KEY AUTOINCREMENT, -- never reuses the id of a deleted account
      username      TEXT NOT NULL UNIQUE COLLATE NOCASE,
      password_hash TEXT NOT NULL,
      email         TEXT, -- empty only for accounts made before version 3
      google_id     TEXT, -- set once someone has signed in with Google
      cloud_key     TEXT, -- where this person's records are in Firestore; random, so it can't be guessed or reused
      reminded_on   TEXT, -- the last day reminders were looked at
      reset_until   INTEGER -- a reset email was sent: until then, a password set from its link is accepted once
    );
    CREATE TABLE IF NOT EXISTS sessions (
      token_hash TEXT PRIMARY KEY,
      user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      expires_at INTEGER NOT NULL
    );
    -- Tied to the session, so signing out also stops the reminders on that device.
    CREATE TABLE IF NOT EXISTS devices (
      token      TEXT PRIMARY KEY,
      token_hash TEXT NOT NULL REFERENCES sessions(token_hash) ON DELETE CASCADE
    );
  `);
  // Version 2 had no email column. Add it without touching the accounts already there.
  const columns = db.prepare('PRAGMA table_info(users)').all().map((column) => column.name);
  if (!columns.includes('email')) db.exec('ALTER TABLE users ADD COLUMN email TEXT');
  if (!columns.includes('google_id')) db.exec('ALTER TABLE users ADD COLUMN google_id TEXT');
  for (const name of ['cloud_key', 'reminded_on']) if (!columns.includes(name)) db.exec(`ALTER TABLE users ADD COLUMN ${name} TEXT`);
  if (!columns.includes('reset_until')) db.exec('ALTER TABLE users ADD COLUMN reset_until INTEGER');
  db.exec('CREATE UNIQUE INDEX IF NOT EXISTS idx_users_google ON users(google_id)');
  db.exec('CREATE UNIQUE INDEX IF NOT EXISTS idx_users_email ON users(email COLLATE NOCASE)');

  const get = (sql, ...args) => db.prepare(sql).get(...args);
  const run = (sql, ...args) => db.prepare(sql).run(...args);

  if (!cloud && get('SELECT 1 FROM users WHERE cloud_key IS NOT NULL')) {
    db.close();
    throw new Error('These accounts keep their records in Firestore. Set FIREBASE_SERVICE_ACCOUNT, or people would see empty budgets.');
  }

  // ---------- Budgets ----------

  const open = new Map(); // user id -> { database, budget }, least recently used first
  const budgetFile = (userId) => join(dataDir, 'users', `${userId}.db`);

  function closeBudget(userId) {
    open.get(userId)?.database.close();
    open.delete(userId);
  }

  function budgetFor(userId) {
    let entry = open.get(userId);
    if (!entry) {
      const database = openDatabase(budgetFile(userId), today());
      entry = { database, budget: createBudget(database, today) };
    }
    open.delete(userId);
    open.set(userId, entry); // now the most recently used
    if (open.size > MAX_OPEN_BUDGETS) closeBudget(open.keys().next().value);
    return entry.budget;
  }

  /** Runs work(budget) on one person's records, and finishes once anything it changed is saved. */
  async function withBudget(userId, work) {
    const upToDate = (budget) => { budget.collect(); return work(budget); }; // pay that came since last time goes in first
    if (!cloud) return upToDate(budgetFor(userId));
    return cloud.use(cloudKey(userId), budgetFile(userId), upToDate);
  }
  function cloudKey(userId) {
    const user = get('SELECT cloud_key FROM users WHERE id = ?', userId);
    if (!user) throw new InputError('Sign in to continue.', 401); // deleted a moment ago
    if (user.cloud_key) return user.cloud_key;
    const key = randomUUID();
    run('UPDATE users SET cloud_key = ? WHERE id = ?', key, userId);
    return key;
  }
  /** Sets up a new person's records. If that fails, the account still works and they are set up when it opens. */
  async function prepare(userId, work = () => {}) {
    try { await withBudget(userId, work); } catch (error) { console.error('New records were not set up yet.', error.message); }
  }

  // ---------- Sessions ----------

  function startSession(userId, remember = true) {
    run('DELETE FROM sessions WHERE expires_at < ?', Date.now());
    const token = randomBytes(32).toString('base64url');
    run('INSERT INTO sessions VALUES (?, ?, ?)', tokenHash(token), userId,
      Date.now() + (remember ? SESSION_DAYS : SHORT_SESSION_DAYS) * DAY);
    return token;
  }

  const userForToken = (token) => token ? get(
    `SELECT u.id, u.username, u.email, u.google_id FROM sessions s JOIN users u ON u.id = s.user_id
      WHERE s.token_hash = ? AND s.expires_at > ?`, tokenHash(token), Date.now()) : undefined;

  const signOut = (token) => { if (token) run('DELETE FROM sessions WHERE token_hash = ?', tokenHash(token)); };

  // ---------- Devices that get reminders ----------

  const isDevice = (token) => typeof token === 'string' && /^[\w:-]{20,1000}$/.test(token);
  function addDevice(session, token) {
    if (!isDevice(token)) throw new InputError('Reminders could not be turned on. Try again.');
    const hashed = tokenHash(session);
    run('INSERT INTO devices VALUES (?, ?) ON CONFLICT (token) DO UPDATE SET token_hash = excluded.token_hash', token, hashed);
    run('DELETE FROM devices WHERE token_hash = ? AND token <> ?', hashed, token); // a browser has one token at a time
  }
  const removeDevice = (token) => { if (isDevice(token)) run('DELETE FROM devices WHERE token = ?', token); };
  const removeOwnDevice = (session) => run('DELETE FROM devices WHERE token_hash = ?', tokenHash(session));
  const devicesOf = (userId) => db.prepare('SELECT d.token FROM devices d JOIN sessions s ON s.token_hash = d.token_hash WHERE s.user_id = ? AND s.expires_at > ?')
    .all(userId, Date.now()).map((row) => row.token);
  const peopleToRemind = (day) => db.prepare(`SELECT DISTINCT u.id FROM users u JOIN sessions s ON s.user_id = u.id JOIN devices d ON d.token_hash = s.token_hash
      WHERE s.expires_at > ? AND u.reminded_on IS NOT ?`).all(Date.now(), day).map((row) => row.id);
  const markReminded = (userId, day) => run('UPDATE users SET reminded_on = ? WHERE id = ?', day, userId);

  // ---------- Accounts ----------

  const emailTaken = (email, exceptId = 0) =>
    Boolean(get('SELECT 1 FROM users WHERE email = ? COLLATE NOCASE AND id <> ?', email, exceptId));

  /** Checks a sign-up form without saving anything. Returns the tidied details. */
  function checkSignUp(input) {
    const details = {
      email: typed(input.email, 300).trim().toLowerCase(),
      username: typed(input.username).trim(),
      password: typeof input.password === 'string' ? input.password : '',
      name: [input.first_name, input.last_name].map((part) => typed(part, 40).trim()).filter(Boolean).join(' ').slice(0, 40).trim(),
    };
    refuse({
      first_name: !typed(input.first_name).trim() && 'First name is required.',
      email: emailProblem(details.email),
      username: usernameProblem(details.username),
      password: passwordProblem(details.password, details),
    });
    return details;
  }

  /** Saves a new account from what checkSignUp() returned, and signs it in. */
  async function createAccount({ email, username, password, name }) {
    const passwordHash = await hashPassword(password);
    // Checked after the slow hashing, so two sign-ups at once cannot both pass.
    refuse({
      email: emailTaken(email) && 'This email address is already registered.',
      username: get('SELECT 1 FROM users WHERE username = ?', username) && 'This username is already taken.',
    }, 409);
    const first = !get('SELECT 1 FROM users');
    const id = Number(run('INSERT INTO users (username, email, password_hash) VALUES (?, ?, ?)', username, email, passwordHash)
      .lastInsertRowid);

    // Version 1 had no accounts. Give its data to the first account made on the same computer.
    const oldFile = join(dataDir, 'budget.db');
    if (first && existsSync(oldFile)) renameSync(oldFile, budgetFile(id));
    await prepare(id, (budget) => { if (name) budget.saveSettings({ display_name: name }); });
    return startSession(id);
  }

  const usernameTaken = (username) => Boolean(get('SELECT 1 FROM users WHERE username = ?', typed(username).trim()));

  /** A free username made from an email address. The person can still sign in with the email. */
  function usernameFrom(email) {
    const base = email.split('@')[0].replace(/[^A-Za-z0-9_.-]/g, '').slice(0, 24).padEnd(3, '0');
    let name = base;
    for (let i = 2; usernameTaken(name); i++) name = `${base}${i}`;
    return name;
  }

  /**
   * Signs in someone Google has vouched for. An account that already uses the address asks for its
   * password once before the two are joined: Montra never checked that address, so whoever made the
   * account might not be the person who owns it.
   */
  async function signInWithGoogle({ uid, email, name }, { password, mayCreate = true }) {
    const known = get('SELECT id FROM users WHERE google_id = ?', uid);
    if (known) return startSession(known.id);
    const user = get('SELECT * FROM users WHERE email = ? COLLATE NOCASE', email);
    if (user) {
      if (password === undefined) refuse({ password: `${email} already has a Montra account. Enter its password once to connect Google.` }, 409);
      if (!(await passwordMatches(typed(password), user.password_hash))) refuse({ password: password ? 'Incorrect password.' : 'Password is required.' }, 403);
      run('UPDATE users SET google_id = ? WHERE id = ?', uid, user.id);
      return startSession(user.id);
    }
    if (!mayCreate) throw new InputError('Create your account with an invite code first. You can connect Google after that.', 403);
    const passwordHash = await hashPassword(randomBytes(32).toString('base64url')); // nobody knows it; Forgot Password sets a real one
    const again = get('SELECT id FROM users WHERE google_id = ? OR email = ? COLLATE NOCASE', uid, email);
    if (again) throw new InputError('Google sign-in did not finish. Try again.', 409);
    const id = Number(run('INSERT INTO users (username, email, password_hash, google_id) VALUES (?, ?, ?, ?)', usernameFrom(email), email, passwordHash, uid).lastInsertRowid);
    await prepare(id, (budget) => { if (name.trim()) budget.saveSettings({ display_name: name.trim().slice(0, 40) }); });
    return startSession(id);
  }

  const hasEmail = (email) => emailTaken(typed(email, 300).trim());

  /** Checks a new password for the owner of a reset link, before the link is used up. */
  function checkReset(email, password) {
    const user = get('SELECT username, email FROM users WHERE email = ? COLLATE NOCASE', email);
    if (!user) throw new InputError('No Montra account uses this email address any more.', 404);
    refuse({ password: passwordProblem(typeof password === 'string' ? password : '', user) });
  }
  async function resetPassword(email, password) {
    const passwordHash = await hashPassword(password);
    const user = get('SELECT id FROM users WHERE email = ? COLLATE NOCASE', email);
    if (!user) throw new InputError('No Montra account uses this email address any more.', 404);
    run('UPDATE users SET password_hash = ?, reset_until = NULL WHERE id = ?', passwordHash, user.id);
    run('DELETE FROM sessions WHERE user_id = ?', user.id);
  }

  const allowReset = (email) => run('UPDATE users SET reset_until = ? WHERE email = ? COLLATE NOCASE', Date.now() + RESET_HOURS * 3_600_000, email);

  /**
   * Someone opened their reset link, set a password on Firebase's page, and now signs in with it.
   * That proves the inbox is theirs, so the password becomes their Montra password. Firebase's rules for
   * passwords are looser, so a weak one is only used as proof, and they choose another.
   */
  async function finishReset(user, input, password, provesInbox) {
    if (!(await provesInbox(user.email, password))) return false;
    const next = input.new_password === undefined ? password : String(input.new_password);
    const problem = passwordProblem(next, user);
    if (problem) throw new InputError(problem, 409, { new_password: problem });
    const passwordHash = await hashPassword(next);
    // Only once: a second request with the same proof finds the reset already used.
    if (!run('UPDATE users SET password_hash = ?, reset_until = NULL WHERE id = ? AND reset_until = ?', passwordHash, user.id, user.reset_until).changes) return false;
    run('DELETE FROM sessions WHERE user_id = ?', user.id);
    return true;
  }

  /** Usernames cannot contain @, so a login with one in it must be an email. */
  async function signIn(input, provesInbox = null) {
    const login = typed(input.login, 300).trim();
    const password = typed(input.password);
    refuse({
      login: !login && 'Username or email address is required.',
      password: !password && 'Password is required.',
    });
    const user = get(`SELECT * FROM users WHERE ${login.includes('@') ? 'email' : 'username'} = ? COLLATE NOCASE`, login);
    const matches = await passwordMatches(password, user?.password_hash ?? DUMMY);
    // The same message either way, so this form does not reveal who has an account.
    const reset = !matches && provesInbox && user?.email && user.reset_until > Date.now() && await finishReset(user, input, password, provesInbox);
    if (!user || !(matches || reset)) throw new InputError('Incorrect username, email address or password.', 401);
    return startSession(user.id, input.remember === true);
  }

  async function confirmPassword(userId, password) {
    const user = get('SELECT password_hash FROM users WHERE id = ?', userId);
    if (!user || !(await passwordMatches(typed(password), user.password_hash))) {
      refuse({ password: password ? 'Incorrect password.' : 'Password is required.' }, 403);
    }
  }

  /** Changes the password and signs out every device, then signs this one back in. */
  async function changePassword(userId, input) {
    const next = typeof input.new_password === 'string' ? input.new_password : '';
    const user = get('SELECT username, email FROM users WHERE id = ?', userId);
    refuse({ new_password: passwordProblem(next, { username: user.username, email: user.email ?? '' }) });
    await confirmPassword(userId, input.password);
    run('UPDATE users SET password_hash = ?, reset_until = NULL WHERE id = ?', await hashPassword(next), userId);
    run('DELETE FROM sessions WHERE user_id = ?', userId);
    return startSession(userId);
  }

  async function changeEmail(userId, input) {
    const email = typed(input.email, 300).trim().toLowerCase();
    refuse({ email: emailProblem(email) });
    await confirmPassword(userId, input.password);
    refuse({ email: emailTaken(email, userId) && 'This email address is already registered.' }, 409);
    run('UPDATE users SET email = ?, reset_until = NULL WHERE id = ?', email, userId);
  }

  async function deleteAccount(userId, input) {
    await confirmPassword(userId, input.password);
    if (cloud) await cloud.remove(cloudKey(userId), budgetFile(userId)); // if this fails, the account stays
    run('DELETE FROM users WHERE id = ?', userId);
    closeBudget(userId);
    for (const ending of ['', MOVED, '.before-montra', '.before-accounts', '.before-cards']) rmSync(budgetFile(userId) + ending, { force: true });
  }

  function close() {
    for (const id of [...open.keys()]) closeBudget(id);
    cloud?.close();
    db.close();
  }

  return { withBudget, addDevice, removeDevice, removeOwnDevice, devicesOf, peopleToRemind, markReminded, userForToken, usernameTaken, hasEmail, checkSignUp, createAccount, allowReset, signIn, signInWithGoogle, checkReset, resetPassword, signOut, changeEmail, changePassword, deleteAccount, close };
}
