// Turns HTTP requests into calls on the budget rules, and serves the web page.

import { createHash, randomBytes } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { SESSION_DAYS } from './accounts.js';
import { CURRENCIES, InputError } from './budget.js';
import { createLimiter } from './limiter.js';
import { emailProblem } from '../public/rules.js';

const PUBLIC = fileURLToPath(new URL('../public', import.meta.url));
const TYPES = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8', '.svg': 'image/svg+xml', '.woff2': 'font/woff2',
  '.png': 'image/png', '.webmanifest': 'application/manifest+json',
};

function buildRoutes() {
  // [method, path, handler]. ":id" becomes a number passed as `id`.
  // `budget` is always the signed-in person's own budget.
  // Every change answers with the full, updated records and a token that can undo it.
  return [
    ['GET', '/api/state', ({ budget }) => budget.getState()],
    ['POST', '/api/undo', ({ budget, body }) => budget.undo(body)],
    ['PUT', '/api/settings', ({ budget, body, rates }) => budget.saveSettings(body, rates)],
    ['PUT', '/api/autoplan', ({ budget, body }) => budget.saveAutoplan(body)],
    ['POST', '/api/transactions/:id/check', ({ budget, id, body }) => budget.checkPay(id, body)],
    ['PUT', '/api/plans', ({ budget, body }) => budget.savePlans(body)],
    ['POST', '/api/setup', ({ budget, body }) => budget.setUp(body)],
    ['POST', '/api/sample', ({ budget }) => budget.loadSample()],
    ['POST', '/api/erase', ({ budget }) => budget.erase()],
    ['POST', '/api/transactions', ({ budget, body }) => budget.saveTransaction(null, body)],
    ['PUT', '/api/transactions/:id', ({ budget, id, body }) => budget.saveTransaction(id, body)],
    ['DELETE', '/api/transactions/:id', ({ budget, id }) => budget.deleteTransaction(id)],
    ['POST', '/api/categories', ({ budget, body }) => budget.saveCategory(null, body)],
    ['PUT', '/api/categories/:id', ({ budget, id, body }) => budget.saveCategory(id, body)],
    ['DELETE', '/api/categories/:id', ({ budget, id }) => budget.deleteCategory(id)],
    ['POST', '/api/income', ({ budget, body }) => budget.saveIncome(null, body)],
    ['PUT', '/api/income/:id', ({ budget, id, body }) => budget.saveIncome(id, body)],
    ['DELETE', '/api/income/:id', ({ budget, id }) => budget.deleteIncome(id)],
    ['POST', '/api/income/:id/receive', ({ budget, id, body }) => budget.receiveIncome(id, body)],
    ['POST', '/api/goals', ({ budget, body }) => budget.saveGoal(null, body)],
    ['PUT', '/api/jar', ({ budget, body }) => budget.saveJar(body)],
    ['POST', '/api/jar/drop', ({ budget, body }) => budget.dropInJar(body)],
    ['POST', '/api/jar/take-back', ({ budget, body }) => budget.takeBack(body)],
    ['PUT', '/api/goals/:id', ({ budget, id, body }) => budget.saveGoal(id, body)],
    ['DELETE', '/api/goals/:id', ({ budget, id }) => budget.deleteGoal(id)],
    ['POST', '/api/set-aside', ({ budget, body }) => budget.setAside(body)],
    ['POST', '/api/goals/:id/moves', ({ budget, id, body }) => budget.moveGoalMoney(id, body)],
    ['POST', '/api/accounts', ({ budget, body }) => budget.saveAccount(null, body)],
    ['PUT', '/api/accounts/:id', ({ budget, id, body }) => budget.saveAccount(id, body)],
    ['DELETE', '/api/accounts/:id', ({ budget, id }) => budget.deleteAccount(id)],
    ['POST', '/api/accounts/:id/check', ({ budget, id, body }) => budget.checkBalance(id, body)],
    ['POST', '/api/transfers', ({ budget, body }) => budget.transfer(body)],
    ['DELETE', '/api/transfers/:id', ({ budget, id }) => budget.deleteTransfer(id)],
    ['POST', '/api/notes', ({ budget, body }) => budget.saveNote(null, body)],
    ['PUT', '/api/notes/:id', ({ budget, id, body }) => budget.saveNote(id, body)],
    ['DELETE', '/api/notes/:id', ({ budget, id }) => budget.deleteNote(id)],
    ['POST', '/api/bills', ({ budget, body }) => budget.saveBill(null, body)],
    ['PUT', '/api/bills/:id', ({ budget, id, body }) => budget.saveBill(id, body)],
    ['DELETE', '/api/bills/:id', ({ budget, id }) => budget.deleteBill(id)],
    ['POST', '/api/bills/:id/pay', ({ budget, id, body }) => budget.payBill(id, body)],
  ].map(([method, path, handler]) => ({
    method, handler, pattern: new RegExp(`^${path.replace(':id', '(\\d{1,15})')}$`),
  }));
}

/** Changes whenever a file the browser loads does, so an open tab can tell that it is out of date. */
const VERSION = (() => {
  const hash = createHash('sha256');
  for (const entry of readdirSync(PUBLIC, { recursive: true, withFileTypes: true })) if (entry.isFile()) hash.update(entry.name).update(readFileSync(join(entry.parentPath, entry.name)));
  return hash.digest('hex').slice(0, 12);
})();

async function readJson(request) {
  // Other websites cannot send this content type here without the browser blocking it.
  if (!request.headers['content-type']?.startsWith('application/json')) {
    throw new InputError('Send the request as application/json.', 415);
  }
  const chunks = [];
  let size = 0;
  for await (const chunk of request) {
    size += chunk.length;
    if (size > 20_000) throw new InputError('That request is too large.', 413);
    chunks.push(chunk);
  }
  let body;
  try {
    body = JSON.parse(Buffer.concat(chunks).toString() || '{}');
  } catch {
    throw new InputError('The request is not valid JSON.');
  }
  if (body === null || typeof body !== 'object') throw new InputError('Send a JSON object.');
  return body;
}

function sendJson(response, status, data) {
  response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  response.end(JSON.stringify(data ?? { ok: true }));
}

/** Google's sign-in window and reminders need these. Without Firebase, nothing outside Montra is allowed. */
const googlePolicy = (projectId) => `; script-src 'self' https://apis.google.com; connect-src 'self' https://identitytoolkit.googleapis.com https://securetoken.googleapis.com https://firebaseinstallations.googleapis.com https://fcmregistrations.googleapis.com; frame-src 'self' https://${projectId}.firebaseapp.com`;

/** Firebase's sign-in pages, which iPhones open from Montra's own address. */
const HELPER = /^\/__\/(auth\/[a-z]+(\.js)?|firebase\/init\.json)$/;

async function sendFile(response, pathname, extraPolicy = '') {
  const file = normalize(join(PUBLIC, pathname === '/' ? 'index.html' : pathname));
  if (!file.startsWith(PUBLIC + sep)) throw new InputError('Not found.', 404);
  let content;
  try {
    content = await readFile(file);
  } catch {
    throw new InputError('Not found.', 404);
  }
  response.writeHead(200, {
    'Content-Type': TYPES[extname(file)] ?? 'application/octet-stream',
    'Cache-Control': 'no-cache',
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'same-origin',
    'Content-Security-Policy': "default-src 'self'; img-src 'self' https://www.gstatic.com; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'" + extraPolicy,
  });
  response.end(content);
}

// The second name is the cookie from before the rename, so nobody is signed out by it. It can go after SESSION_DAYS.
const COOKIE = 'montra_session';
const OLD_COOKIE = 'baon_session';
const readToken = (request) => [COOKIE, OLD_COOKIE]
  .map((name) => new RegExp(`(?:^|;\\s*)${name}=([\\w-]+)`).exec(request.headers.cookie ?? '')?.[1]).find(Boolean);

/**
 * accounts    what openAccounts() returns
 * online      true behind Railway's HTTPS: secure cookies, and trust its X-Real-IP header
 * inviteCode  when set, people need this code to create an account; normally empty
 * firebase    what createFirebase() returns, or null: then there is no Google button and no reset email
 * getRates    what createRates() returns, or null: then amounts can't be converted
 * reminders   { settings, send }, or null: then reminders can't be turned on
 */
export function createApp({ accounts, online = false, inviteCode = '', firebase = null, reminders = null, getRates = null }) {
  const extraPolicy = firebase ? googlePolicy(firebase.settings.projectId) : '';
  const routes = buildRoutes();
  const signInLimit = createLimiter(10, 15);
  const signUpTries = createLimiter(60, 60);
  const signUpLimit = createLimiter(10, 60);
  const nameLimit = createLimiter(200, 60);
  const googleLimit = createLimiter(30, 15);
  const resetLimit = createLimiter(10, 60);
  const deviceLimit = createLimiter(30, 60);
  const inboxLimit = createLimiter(3, 60); // emails to one address

  /** Without `remember`, the cookie has no end date and the browser drops it when it closes. */
  function setCookie(response, token, remember = true) {
    const age = !token ? '; Max-Age=0' : remember ? `; Max-Age=${SESSION_DAYS * 86_400}` : '';
    const rest = `; Path=/; HttpOnly; SameSite=Lax${online ? '; Secure' : ''}`;
    const cookies = [`${COOKIE}=${token ?? ''}${rest}${age}`];
    if (response.req.headers.cookie?.includes(OLD_COOKIE)) cookies.push(`${OLD_COOKIE}=${rest}; Max-Age=0`);
    response.setHeader('Set-Cookie', cookies);
  }

  /** The routes that work without being signed in. Returns undefined for any other route. */
  async function publicRoute(request, response, path, body) {
    const ip = (online && request.headers['x-real-ip']) || request.socket.remoteAddress;
    switch (`${request.method} ${path}`) {
      case 'GET /api/session': {
        const user = accounts.userForToken(readToken(request));
        return { username: user?.username ?? null, email: user?.email ?? null, google: Boolean(user?.google_id), invite_only: Boolean(inviteCode), firebase: firebase?.settings ?? null, reminders: reminders?.settings ?? null, version: VERSION };
      }
      case 'POST /api/signup': {
        signUpTries.check(ip);
        const details = accounts.checkSignUp(body); // typing mistakes don't use up the stricter limit below
        if (inviteCode && body.code !== inviteCode) {
          const message = 'Invalid invite code.';
          throw new InputError(message, 403, { code: message });
        }
        signUpLimit.check(ip);
        setCookie(response, await accounts.createAccount(details));
        return { ok: true };
      }
      case 'POST /api/signin': {
        const key = `${ip} ${String(body.login).trim().toLowerCase().slice(0, 254)}`;
        signInLimit.check(key);
        setCookie(response, await accounts.signIn(body, firebase?.provesInbox), body.remember === true);
        signInLimit.clear(key);
        return { ok: true };
      }
      case 'POST /api/username': // asked while someone types, so a taken name shows right away
        nameLimit.check(ip);
        return { taken: accounts.usernameTaken(body.username) };
      case 'POST /api/google': {
        if (!firebase) return undefined;
        googleLimit.check(ip);
        const person = await firebase.whoIs(body.token);
        if (body.password !== undefined) signInLimit.check(`google ${person.uid}`);
        setCookie(response, await accounts.signInWithGoogle(person, { password: body.password, mayCreate: !inviteCode }));
        return { ok: true };
      }
      case 'POST /api/forgot': {
        if (!firebase) return undefined;
        resetLimit.check(ip);
        const email = String(body.email ?? '').trim().toLowerCase().slice(0, 254);
        const problem = emailProblem(email);
        if (problem) throw new InputError(problem, 400, { email: problem });
        // The answer is the same, and just as fast, whether or not the address has an account.
        if (accounts.hasEmail(email)) {
          try {
            inboxLimit.check(email);
            const sending = firebase.startReset ? firebase.startReset(email, () => accounts.allowReset(email)) : firebase.sendReset(email);
            sending.catch((error) => console.error('Reset email was not sent.', error.message));
          } catch { /* enough emails were sent to this address already */ }
        }
        return { ok: true };
      }
      case 'POST /api/reset/check':
        if (!firebase) return undefined;
        resetLimit.check(`check ${ip}`);
        return { email: await firebase.readCode(body.code) };
      case 'POST /api/reset': {
        if (!firebase) return undefined;
        resetLimit.check(`reset ${ip}`);
        accounts.checkReset(await firebase.readCode(body.code), body.password);
        await accounts.resetPassword(await firebase.useCode(body.code), body.password);
        setCookie(response, null);
        return { ok: true };
      }
      case 'POST /api/signout':
        accounts.signOut(readToken(request));
        setCookie(response, null);
        return { ok: true };
      default:
        return undefined;
    }
  }

  async function accountRoute(request, response, path, body, user) {
    const action = `${request.method} ${path}`;
    const actions = ['PUT /api/account/password', 'PUT /api/account/email', 'DELETE /api/account'];
    if (!actions.includes(action)) return undefined;
    const key = `account ${user.id}`;
    signInLimit.check(key);
    if (path === '/api/account/email') await accounts.changeEmail(user.id, body);
    else if (request.method === 'PUT') setCookie(response, await accounts.changePassword(user.id, body));
    else {
      await accounts.deleteAccount(user.id, body);
      setCookie(response, null);
    }
    signInLimit.clear(key);
    return { ok: true };
  }

  /** This browser asks for reminders, or stops them. `hello` sends one right away, so the person sees that it works. */
  async function deviceRoute(request, path, body, user) {
    if (path !== '/api/device' || !reminders || !['PUT', 'DELETE'].includes(request.method)) return undefined;
    const session = readToken(request);
    if (request.method === 'DELETE') { accounts.removeOwnDevice(session); return { ok: true }; }
    deviceLimit.check(user.id);
    accounts.addDevice(session, body.token);
    if (body.hello !== true) return { ok: true };
    const failed = () => { accounts.removeOwnDevice(session); return new InputError('Reminders could not be turned on. Try again in a moment.', 502); };
    let sent;
    try {
      sent = await reminders.send(body.token, { title: 'Reminders are on', body: 'Montra will tell you about bills and paydays.', link: '/#calendar' });
    } catch (error) { console.error('The first reminder was not sent.', error.message); throw failed(); }
    if (!sent) throw failed();
    return { ok: true };
  }

  return createServer(async (request, response) => {
    try {
      const url = new URL(request.url, 'http://localhost');
      if (online) response.setHeader('Strict-Transport-Security', 'max-age=31536000');
      if (url.pathname === '/healthz') return sendJson(response, 200);
      if (!url.pathname.startsWith('/api/')) {
        if (request.method !== 'GET') throw new InputError('Not found.', 404);
        if (firebase && HELPER.test(url.pathname)) {
          const page = await firebase.helper(url.pathname + url.search);
          response.writeHead(200, { ...page.headers, 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'same-origin' });
          return response.end(page.content);
        }
        return await sendFile(response, decodeURIComponent(url.pathname), extraPolicy);
      }

      // Browsers name the site a change came from. Refuse changes sent by other sites.
      const { origin, host } = request.headers;
      if (request.method !== 'GET' && origin && origin.replace(/^https?:\/\//, '') !== host) {
        throw new InputError('That request came from another website.', 403);
      }

      const body = request.method === 'GET' ? {} : await readJson(request);
      const open = await publicRoute(request, response, url.pathname, body);
      if (open) return sendJson(response, 200, open);

      const user = accounts.userForToken(readToken(request));
      if (!user) throw new InputError('Sign in to continue.', 401);
      const account = await accountRoute(request, response, url.pathname, body, user);
      if (account) return sendJson(response, 200, account);
      const device = await deviceRoute(request, url.pathname, body, user);
      if (device) return sendJson(response, 200, device);

      if (request.method === 'GET' && url.pathname === '/api/rates') {
        const found = await getRates?.();
        return sendJson(response, 200, found ? { date: found.date, per: Object.fromEntries(CURRENCIES.map((code) => [code, found.rate('PHP', code)])) } : { per: null });
      }

      const matches = routes.filter((route) => route.pattern.test(url.pathname));
      const route = matches.find((candidate) => candidate.method === request.method);
      if (!route) throw new InputError('Not found.', matches.length ? 405 : 404);

      const id = Number(url.pathname.match(route.pattern)[1]);
      const rates = url.pathname === '/api/settings' && 'currency' in body ? await getRates?.() : null; // looked up before the records are opened
      const result = await accounts.withBudget(user.id, (budget) => {
        const run = () => route.handler({ budget, id, body, rates, query: url.searchParams });
        return request.method === 'GET' || url.pathname === '/api/undo' ? run() : budget.once(request.headers['x-request-id'], run);
      });
      sendJson(response, 200, result);
    } catch (error) {
      if (error instanceof InputError) return sendJson(response, error.status, { error: error.message, fields: error.fields });
      if (error instanceof URIError || error.code === 'ERR_INVALID_URL') return sendJson(response, 400, { error: 'Bad address.' });
      const reference = randomBytes(4).toString('hex'); // the same code in the log and on the screen
      console.error(`[${reference}] ${request.method} ${request.url}`, error);
      sendJson(response, 500, { error: `Something went wrong and your change was not saved. Try again. Reference: ${reference}` });
    }
  });
}
