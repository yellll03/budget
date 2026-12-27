import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, it } from 'node:test';
import { createApp } from '../src/app.js';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { openAccounts } from '../src/accounts.js';
import { nextDue, startOfWeek, todayIn } from '../src/dates.js';
import { openDatabase } from '../src/db.js';

// Every test runs on Wednesday 14 January 2026 with a fresh temporary
// folder, signed in as "tester".
// That week runs Monday 12 to Sunday 18 January.
let today;
let server;
let accounts;
let folder;
let base;
let cookie; // the signed-in person's session

async function api(method, path, body, headers = {}) {
  const response = await fetch(base + path, {
    method, headers: { 'Content-Type': 'application/json', cookie, ...headers },
    body: method === 'GET' ? undefined : JSON.stringify(body ?? {}),
  });
  const setCookie = response.headers.get('set-cookie');
  return { status: response.status, data: await response.json(), setCookie, session: setCookie?.split(';')[0] };
}
const PASSWORD = 'correct horse battery';
const signUp = (username, extra) => api('POST', '/api/signup', { username, email: `${username}@example.com`, password: PASSWORD, ...extra });
const week = async (date) => (await api('GET', `/api/week${date ? `?date=${date}` : ''}`)).data;
const spend = (amount, extra = {}) =>
  api('POST', '/api/transactions', { type: 'expense', amount, date: '2026-01-14', category_id: 1, ...extra });
const setAllowance = (amount) => api('PUT', '/api/settings', { weekly_allowance: amount, week_start: 1 });

async function start(options = {}) {
  accounts = openAccounts(folder, () => today);
  server = createApp({ accounts, ...options });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  base = `http://localhost:${server.address().port}`;
}
function stop() {
  server.closeAllConnections();
  server.close();
  accounts.close();
}

beforeEach(async () => {
  today = '2026-01-14';
  cookie = '';
  folder = mkdtempSync(join(tmpdir(), 'baon-'));
  await start();
  cookie = (await signUp('tester')).session;
});
afterEach(() => { stop(); rmSync(folder, { recursive: true, force: true }); });

describe('dates', () => {
  it('finds the start of the week', () => {
    assert.equal(startOfWeek('2026-01-18', 1), '2026-01-12'); // Sunday belongs to the Monday before
    assert.equal(startOfWeek('2026-01-12', 1), '2026-01-12');
    assert.equal(startOfWeek('2026-01-14', 0), '2026-01-11');
  });
  it('uses the date in Manila, not the server\u2019s', () => {
    assert.equal(todayIn('Asia/Manila', new Date('2026-01-14T17:00:00Z')), '2026-01-15');
  });
  it('keeps a bill due on the 31st at the end of short months', () => {
    assert.equal(nextDue('2026-01-31', 'monthly', 31), '2026-02-28');
    assert.equal(nextDue('2026-02-28', 'monthly', 31), '2026-03-31');
    assert.equal(nextDue('2026-12-15', 'monthly', 15), '2027-01-15');
  });
});

describe('weekly allowance', () => {
  it('takes spending, savings and bills due this week off the allowance', async () => {
    await setAllowance(100000);
    await spend(25050);
    const goal = await api('POST', '/api/goals', { name: 'Laptop', target: 2000000 });
    await api('POST', `/api/goals/${goal.data.id}/moves`, { direction: 'in', amount: 10000 });
    await api('POST', '/api/bills', { name: 'Load', amount: 9900, due_date: '2026-01-16', repeats: 'monthly' });
    await api('POST', '/api/bills', { name: 'Rent', amount: 300000, due_date: '2026-01-31', repeats: 'monthly' });
    const data = await week();
    assert.equal(data.left, 100000 - 25050 - 10000 - 9900);
    assert.equal(data.days_left, 5); // Wednesday to Sunday
    assert.equal(data.per_day, Math.floor(data.left / 5));
  });
  it('adds extra income but does not count the allowance twice', async () => {
    await setAllowance(100000);
    await api('POST', '/api/allowance');
    await api('POST', '/api/transactions', { type: 'income', amount: 5000, date: '2026-01-13' });
    const data = await week();
    assert.equal(data.left, 105000);
    assert.equal(data.on_hand, 105000);
  });
  it('can be received only once a week', async () => {
    await setAllowance(100000);
    assert.equal((await api('POST', '/api/allowance')).status, 201);
    assert.equal((await api('POST', '/api/allowance')).status, 409);
    today = '2026-01-19';
    assert.equal((await api('POST', '/api/allowance')).status, 201);
  });
  it('keeps the old amount for past weeks after the allowance changes', async () => {
    await setAllowance(100000);
    await api('POST', '/api/allowance');
    today = '2026-01-21';
    await setAllowance(150000);
    assert.equal((await week('2026-01-14')).allowance, 100000);
    assert.equal((await week()).allowance, 150000);
  });
  it('does not assume an allowance for past weeks', async () => {
    await setAllowance(100000);
    assert.equal((await week('2026-01-07')).left, 0);
  });
  it('ignores spending from other weeks', async () => {
    await setAllowance(100000);
    await spend(500, { date: '2026-01-11' });
    await spend(700, { date: '2026-01-18' });
    assert.equal((await week()).spent, 700);
  });
});

describe('category limits', () => {
  it('compares spending with the limit', async () => {
    await api('PUT', '/api/categories/1', { name: 'Food', weekly_limit: 50000 });
    await spend(60000);
    const food = (await week()).categories.find((c) => c.id === 1);
    assert.deepEqual([food.weekly_limit, food.spent], [50000, 60000]);
  });
  it('keeps expenses when their category is deleted', async () => {
    await spend(1000);
    await api('DELETE', '/api/categories/1');
    const data = await week();
    assert.deepEqual([data.spent, data.uncategorised], [1000, 1000]);
  });
  it('refuses duplicate names, ignoring capitals', async () => {
    assert.equal((await api('POST', '/api/categories', { name: 'FOOD' })).status, 400);
  });
});

describe('savings goals', () => {
  it('works out how much to save each week', async () => {
    const { data } = await api('POST', '/api/goals', { name: 'Trip', target: 40000, deadline: '2026-02-11' });
    assert.equal(data.per_week, 10000); // four weeks away
  });
  it('does not allow taking out more than was saved', async () => {
    await api('POST', '/api/goals', { name: 'Trip', target: 40000 });
    await api('POST', '/api/goals/1/moves', { direction: 'in', amount: 5000 });
    assert.equal((await api('POST', '/api/goals/1/moves', { direction: 'out', amount: 5001 })).status, 400);
    assert.equal((await api('POST', '/api/goals/1/moves', { direction: 'out', amount: 5000 })).data.saved, 0);
  });
});

describe('bills', () => {
  const bill = { name: 'Internet', amount: 50000, due_date: '2026-01-15', repeats: 'monthly', category_id: 4 };

  it('records an expense and moves to the next month when paid', async () => {
    await api('POST', '/api/bills', bill);
    const paid = await api('POST', '/api/bills/1/pay', { amount: 50000, date: '2026-01-14' });
    assert.equal(paid.data.due_date, '2026-02-15');
    const data = await week();
    assert.deepEqual([data.spent, data.bills_due], [50000, 0]);
  });
  it('becomes due again when the payment is deleted', async () => {
    await api('POST', '/api/bills', bill);
    await api('POST', '/api/bills/1/pay', { amount: 50000, date: '2026-01-14' });
    const [payment] = (await api('GET', '/api/transactions')).data;
    await api('DELETE', `/api/transactions/${payment.id}`);
    assert.equal((await api('GET', '/api/bills')).data[0].due_date, '2026-01-15');
  });
  it('cannot be paid twice if it does not repeat', async () => {
    await api('POST', '/api/bills', { ...bill, repeats: 'never' });
    const payment = { amount: 50000, date: '2026-01-14' };
    assert.equal((await api('POST', '/api/bills/1/pay', payment)).status, 200);
    assert.equal((await api('POST', '/api/bills/1/pay', payment)).status, 409);
  });
  it('counts overdue bills against this week', async () => {
    await api('POST', '/api/bills', { ...bill, due_date: '2026-01-02' });
    assert.equal((await week()).bills_due, 50000);
  });
});

describe('bad input', () => {
  for (const [name, change] of [
    ['zero', { amount: 0 }], ['negative', { amount: -100 }], ['part of a centavo', { amount: 10.5 }],
    ['text amount', { amount: '100' }], ['impossible date', { date: '2026-02-30' }],
    ['unknown type', { type: 'gift' }], ['long note', { note: 'x'.repeat(201) }],
  ]) {
    it(`rejects ${name}`, async () => {
      const response = await spend(100, change);
      assert.equal(response.status, 400);
      assert.ok(response.data.error);
    });
  }
  it('returns 404 for things that do not exist', async () => {
    assert.equal((await api('DELETE', '/api/bills/99')).status, 404);
    assert.equal((await spend(100, { category_id: 99 })).status, 404);
    assert.equal((await api('GET', '/api/nothing')).status, 404);
  });
  it('rejects requests that are not JSON', async () => {
    assert.equal((await api('POST', '/api/allowance', {}, { 'Content-Type': 'text/plain' })).status, 415);
  });
  it('treats SQL in a note as ordinary text', async () => {
    const note = "'); DROP TABLE transactions; --";
    await spend(100, { note });
    assert.equal((await api('GET', '/api/transactions')).data[0].note, note);
  });
  it('does not serve files outside the public folder', async () => {
    assert.equal((await fetch(`${base}/..%2fpackage.json`)).status, 404);
  });
});

describe('accounts', () => {
  it('requires signing in for every budget route', async () => {
    cookie = '';
    for (const path of ['week', 'transactions', 'settings', 'categories', 'goals', 'bills']) {
      assert.equal((await api('GET', `/api/${path}`)).status, 401, path);
    }
    assert.equal((await spend(100)).status, 401);
    assert.equal((await api('DELETE', '/api/account', { password: PASSWORD })).status, 401);
  });
  it('keeps people\u2019s budgets apart', async () => {
    await spend(12300, { note: 'private' });
    cookie = (await signUp('another')).session;
    assert.deepEqual((await api('GET', '/api/transactions')).data, []);
    assert.equal((await api('DELETE', '/api/transactions/1')).status, 404);
  });
  it('signs in and out', async () => {
    const wrong = await api('POST', '/api/signin', { login: 'tester', password: 'not the password' });
    const unknown = await api('POST', '/api/signin', { login: 'nobody', password: PASSWORD });
    assert.deepEqual([wrong.status, wrong.data], [unknown.status, unknown.data]); // does not reveal who has an account
    const old = cookie;
    cookie = (await api('POST', '/api/signin', { login: 'TESTER', password: PASSWORD })).session;
    assert.equal((await api('GET', '/api/week')).status, 200);
    await api('POST', '/api/signout');
    assert.equal((await api('GET', '/api/week')).status, 401);
    cookie = old; // another device stays signed in
    assert.equal((await api('GET', '/api/week')).status, 200);
  });
  it('blocks repeated wrong passwords', async () => {
    let last;
    for (let i = 0; i < 11; i++) last = await api('POST', '/api/signin', { login: 'tester', password: 'wrong password' });
    assert.equal(last.status, 429);
  });
  it('says what is wrong with each field at once', async () => {
    const { status, data } = await api('POST', '/api/signup', { email: 'nope', username: 'a!', password: 'short' });
    assert.equal(status, 400);
    assert.deepEqual(Object.keys(data.fields), ['email', 'username', 'password']);
    assert.equal((await api('POST', '/api/signup', { email: 5, username: null })).status, 400);
  });
  for (const email of ['plain', '@example.com', 'a@b', 'a b@example.com', 'a@@example.com', 'a..b@example.com', 'a@-bad.com', 'a@example.c0m']) {
    it(`refuses the email ${email}`, async () => {
      assert.ok((await signUp('someone', { email })).data.fields.email);
    });
  }
  it('accepts ordinary emails and ignores spaces and capitals around them', async () => {
    cookie = (await signUp('juan', { email: '  Juan.dela-Cruz+baon@Mail.Example.PH ' })).session;
    assert.equal((await api('GET', '/api/session')).data.email, 'juan.dela-cruz+baon@mail.example.ph');
  });
  for (const password of ['short', 'password123', 'aaaaaaaaaaaa', 'xx-someone-99', '']) {
    it(`refuses the password "${password}"`, async () => {
      assert.ok((await signUp('someone', { password })).data.fields.password);
    });
  }
  it('allows one account per username and per email', async () => {
    const both = await signUp('Tester', { email: 'TESTER@example.com' });
    assert.equal(both.status, 409);
    assert.deepEqual(Object.keys(both.data.fields), ['email', 'username']);
    const twins = await Promise.all([signUp('twin1', { email: 'twin@example.com' }), signUp('twin2', { email: 'twin@example.com' })]);
    assert.deepEqual(twins.map((r) => r.status).sort(), [200, 409]);
  });
  it('signs in with the email too', async () => {
    cookie = (await api('POST', '/api/signin', { login: ' Tester@Example.com ', password: PASSWORD })).session;
    assert.equal((await api('GET', '/api/session')).data.username, 'tester');
  });
  it('asks for missing sign-in details', async () => {
    const { status, data } = await api('POST', '/api/signin', {});
    assert.deepEqual([status, Object.keys(data.fields)], [400, ['login', 'password']]);
  });
  it('remembers the device only when asked', async () => {
    const signIn = (remember) => api('POST', '/api/signin', { login: 'tester', password: PASSWORD, remember });
    assert.doesNotMatch((await signIn(false)).setCookie, /Max-Age/);
    assert.match((await signIn(true)).setCookie, /Max-Age=2592000/);
  });
  it('changes the email with the right password', async () => {
    await signUp('another');
    const change = (email, password = PASSWORD) => api('PUT', '/api/account/email', { email, password });
    assert.ok((await change('new@example.com', 'wrong one here')).data.fields.password);
    assert.ok((await change('another@example.com')).data.fields.email);
    assert.equal((await change('new@example.com')).status, 200);
    assert.equal((await api('GET', '/api/session')).data.email, 'new@example.com');
  });
  it('does not count typing mistakes as sign-ups', async () => {
    for (let i = 0; i < 15; i++) await signUp('someone', { password: 'short' });
    assert.equal((await signUp('someone')).status, 200);
  });
  it('keeps accounts from version 2, which had no email', async () => {
    await spend(4500);
    const old = new DatabaseSync(join(folder, 'accounts.db'));
    stop();
    old.exec('DROP INDEX idx_users_email; ALTER TABLE users DROP COLUMN email');
    old.close();
    await start();
    assert.equal((await week()).spent, 4500);
    assert.equal((await api('GET', '/api/session')).data.email, null);
    assert.equal((await api('PUT', '/api/account/email', { email: 'late@example.com', password: PASSWORD })).status, 200);
    assert.equal((await api('POST', '/api/signin', { login: 'late@example.com', password: PASSWORD })).status, 200);
  });
  it('asks for the invite code when one is set', async () => {
    stop();
    await start({ inviteCode: 'merienda' });
    assert.equal((await signUp('friend', { code: 'wrong' })).status, 403);
    assert.equal((await signUp('friend', { code: 'merienda' })).status, 200);
  });
  it('signs out other devices when the password changes', async () => {
    const old = cookie;
    assert.equal((await api('PUT', '/api/account/password', { password: 'wrong one here', new_password: 'a brand new password' })).status, 403);
    const changed = await api('PUT', '/api/account/password', { password: PASSWORD, new_password: 'a brand new password' });
    assert.equal((await api('GET', '/api/week')).status, 401);
    cookie = changed.session;
    assert.notEqual(cookie, old);
    assert.equal((await api('GET', '/api/week')).status, 200);
  });
  it('deletes an account and its data', async () => {
    await spend(100);
    assert.equal((await api('DELETE', '/api/account', { password: 'wrong one here' })).status, 403);
    assert.equal((await api('DELETE', '/api/account', { password: PASSWORD })).status, 200);
    assert.equal((await api('GET', '/api/week')).status, 401);
    cookie = (await signUp('tester')).session;
    assert.deepEqual((await api('GET', '/api/transactions')).data, []);
  });
  it('keeps data and sessions after a restart', async () => {
    await spend(4500);
    stop();
    await start();
    assert.equal((await week()).spent, 4500);
  });
  it('refuses changes sent from another website', async () => {
    assert.equal((await api('POST', '/api/allowance', {}, { Origin: 'https://evil.example' })).status, 403);
  });
  it('uses secure, script-proof cookies online', async () => {
    stop();
    await start({ online: true });
    assert.match((await signUp('online')).setCookie, /HttpOnly; SameSite=Lax; .*Secure/);
  });
  it('gives data from version 1 to the first account only', async () => {
    stop();
    rmSync(folder, { recursive: true });
    const old = openDatabase(join(folder, 'budget.db'));
    old.exec("INSERT INTO transactions (type, amount, date) VALUES ('expense', 777, '2026-01-14')");
    old.close();
    await start();
    cookie = (await signUp('first')).session;
    assert.equal((await week()).spent, 777);
    cookie = (await signUp('second')).session;
    assert.equal((await week()).spent, 0);
  });
});
