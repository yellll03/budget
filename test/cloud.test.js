import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, it, mock } from 'node:test';
import { generateKeyPairSync, randomUUID, verify } from 'node:crypto';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openAccounts } from '../src/accounts.js';
import { createApp } from '../src/app.js';
import { createCloud } from '../src/cloud.js';
import { createGoogle, readServiceAccount } from '../src/google.js';
import { createPush, createReminders, remindersFor, toMessage } from '../src/reminders.js';
import { fakeGoogle } from './fake-google.js';

const PASSWORD = 'correct-horse-battery';
const DEVICE = 'device-token-of-the-first-phone';
let folder; let google; let accounts; let server; let base; let cookie; let today;

async function api(method, path, body, headers = {}) {
  const response = await fetch(base + path, { method, headers: { 'Content-Type': 'application/json', cookie, ...headers }, body: method === 'GET' ? undefined : JSON.stringify(body ?? {}) });
  return { status: response.status, data: await response.json(), session: response.headers.get('set-cookie')?.split(';')[0] };
}
const signUp = (username) => api('POST', '/api/signup', { first_name: 'Test', username, email: `${username}@example.com`, password: PASSWORD });
const state = async () => (await api('GET', '/api/state')).data.state;
const spend = (amount, headers) => api('POST', '/api/transactions', { type: 'expense', amount, date: '2026-01-14' }, headers);
const send = (...args) => createPush({ projectId: 'montra-test', call: google.call })(...args);

async function start(cloud = true) {
  const now = () => today;
  accounts = openAccounts(folder, now, cloud ? createCloud({ projectId: 'montra-test', call: google.call, today: now }) : null);
  server = createApp({ accounts, reminders: cloud ? { settings: { vapidKey: 'v' }, send } : null });
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  base = `http://127.0.0.1:${server.address().port}`;
}
async function stop() { server.closeAllConnections(); await new Promise((done) => server.close(done)); accounts.close(); }
const restart = async () => { await stop(); await start(); };

beforeEach(async () => {
  mock.method(console, 'error', () => {});
  today = '2026-01-14'; cookie = '';
  folder = mkdtempSync(join(tmpdir(), 'montra-')); google = fakeGoogle();
  await start();
  cookie = (await signUp('ana')).session;
});
afterEach(async () => { await stop(); rmSync(folder, { recursive: true, force: true }); mock.restoreAll(); });

describe('records in Firestore', () => {
  it('saved before paydays existed still open, and pay that comes later is kept online', async () => {
    await api('POST', '/api/income', { name: 'Salary', amount: 1750000, repeats: 'semimonthly', next_date: '2026-01-15' });
    await api('POST', '/api/bills', { name: 'Rent', amount: 700000, due_date: '2026-02-01', repeats: 'monthly', kind: 'bill' });
    await spend(5000);
    const added = ['pay_days', 'early', 'auto', 'waiting', 'income_id', 'auto_on'];
    for (const [name, { fields }] of google.documents) { // as the version before this one wrote them
      for (const field of [...added, ...(name.includes('/income/') ? ['account_id'] : [])]) delete fields[field];
      if (fields.save_number) fields.version = { integerValue: '8' };
    }
    await restart();
    const old = await state();
    assert.deepEqual([old.transactions.length, old.bills.length, old.income[0].next_date, old.income[0].auto], [1, 1, '2026-01-15', 0]);
    await api('PUT', '/api/income/1', { name: 'Salary', amount: 1750000, repeats: 'semimonthly', pay_days: '15,30', auto: true });
    today = '2026-01-30';
    assert.equal((await state()).transactions.filter((t) => t.type === 'income').length, 2);
    await restart();
    assert.equal((await state()).transactions.filter((t) => t.type === 'income').length, 2);
  });
  it('come back exactly the same after a restart, more than one page of them too', async () => {
    await api('POST', '/api/sample');
    await accounts.withBudget(1, (budget) => { for (let i = 0; i < 320; i++) budget.saveTransaction(null, { type: 'expense', amount: 100 + i, date: '2026-01-10', note: 'Kape ☕' }); });
    const before = await state();
    await restart();
    assert.deepEqual(await state(), before);
    assert.ok(!existsSync(join(folder, 'users', '1.db')));
  });
  it('sends only what changed', async () => {
    await api('POST', '/api/sample');
    const names = new Map([...google.documents].map(([name, d]) => [name, d.updateTime]));
    await spend(5000);
    const touched = [...google.documents].filter(([name, d]) => names.get(name) !== d.updateTime);
    assert.equal(touched.length, 2); // the new transaction, and the person's own document
    const commits = google.commits;
    await state();
    assert.equal(google.commits, commits);
  });
  it('removes deleted records, and undo brings them back', async () => {
    const { data } = await spend(5000);
    const { id } = data.state.transactions[0];
    const deleted = await api('DELETE', `/api/transactions/${id}`);
    assert.ok(!google.paths().some((path) => path.includes('/transactions/')));
    await api('POST', '/api/undo', { token: deleted.data.undo });
    await restart();
    assert.equal((await state()).transactions[0].amount, 5000);
  });
  it('says so and keeps nothing when a save is refused', async () => {
    google.fail = 'refuse';
    const { status, data } = await spend(5000);
    assert.equal(status, 502);
    assert.match(data.error, /not saved/);
    assert.equal((await state()).transactions.length, 0);
    assert.equal((await spend(5000)).status, 200);
  });
  it('does not save twice when the answer was lost and the person tries again', async () => {
    const id = { 'X-Request-Id': randomUUID() };
    google.fail = 'lose-answer';
    assert.equal((await spend(5000, id)).status, 503);
    const again = await spend(5000, id);
    assert.equal(again.status, 200);
    assert.equal(again.data.state.transactions.length, 1);
    assert.equal((await api('POST', '/api/undo', { token: again.data.undo })).status, 409); // the older copy is gone
  });
  it('never overwrites a change made by another copy of the server', async () => {
    const other = createCloud({ projectId: 'montra-test', call: google.call, today: () => today });
    const key = google.paths()[0].split('/')[1];
    await other.use(key, null, (budget) => budget.saveTransaction(null, { type: 'expense', amount: 700, date: today }));
    assert.equal((await spend(5000)).status, 502);
    assert.equal((await spend(5000)).status, 200);
    assert.deepEqual((await state()).transactions.map((t) => t.amount), [5000, 700]);
    other.close();
  });
  it('keeps changes made at the same moment', async () => {
    const results = await Promise.all(Array.from({ length: 12 }, (_, i) => spend(100 + i)));
    assert.ok(results.every((r) => r.status === 200));
    await restart();
    assert.equal((await state()).transactions.length, 12);
  });
  it('keeps people apart, and deleting one account removes only their records', async () => {
    await spend(5000);
    const ana = cookie;
    cookie = (await signUp('ben')).session;
    assert.equal((await state()).transactions.length, 0);
    await spend(900);
    google.fail = 'refuse';
    assert.equal((await api('DELETE', '/api/account', { password: PASSWORD })).status, 502);
    assert.equal((await state()).transactions.length, 1); // refused, so nothing was lost
    assert.equal((await api('DELETE', '/api/account', { password: PASSWORD })).status, 200);
    cookie = ana;
    assert.equal((await state()).transactions[0].amount, 5000);
    assert.equal(new Set(google.paths().map((path) => path.split('/')[1])).size, 1);
  });
  it('brings along records that were kept in a file, once', async () => {
    await stop(); rmSync(folder, { recursive: true }); google.documents.clear();
    await start(false);
    cookie = (await signUp('old')).session;
    await api('POST', '/api/sample');
    const before = await state();
    await restart();
    assert.deepEqual(await state(), before);
    assert.ok(existsSync(join(folder, 'users', '1.db.moved-to-firestore')) && !existsSync(join(folder, 'users', '1.db')));
    await restart();
    assert.deepEqual(await state(), before);
  });
  it('explains when Firestore is out of reach, and lets people sign up anyway', async () => {
    await restart();
    google.fail = 'read';
    assert.equal((await api('GET', '/api/state')).status, 502);
    cookie = (await signUp('cara')).session;
    google.fail = null;
    assert.equal((await state()).categories.length, 6);
  });
  it('refuses to start without Firestore once records are there', () => {
    assert.throws(() => openAccounts(folder, () => today), /Firestore/);
  });
});

describe('what to remind people about', () => {
  const lines = (bills, income = []) => remindersFor({ today, settings: { sample: 0 }, transactions: [], income,
    bills: bills.map(([name, due_date, extra], id) => ({ id, name, due_date, due_day: Number(due_date.slice(8)), amount: 100, repeats: 'monthly', kind: 'bill', paid: 0, payments_made: 0, ...extra })) });
  it('covers tomorrow, today, overdue and paydays', () => {
    assert.deepEqual(lines([['Water', '2026-01-15'], ['Rent', '2026-01-14'], ['Power', '2026-01-13'], ['Later', '2026-01-16'], ['Old', '2026-01-10'], ['A week and a day', '2026-01-06']],
      [{ name: 'Salary', next_date: '2026-01-14' }, { name: 'Bonus', next_date: '2026-01-20' }]),
    ['A week and a day is overdue', 'Power is overdue', 'Rent is due today', 'Water is due tomorrow', 'Salary is expected today']);
  });
  it('leaves out paid bills and names a late weekly bill once', () => {
    assert.deepEqual(lines([['Paid', '2026-01-14', { paid: 1, repeats: 'never' }], ['Weekly', '2026-01-06', { repeats: 'weekly' }]]), ['Weekly is overdue']);
  });
  it('puts several in one notification, without amounts', () => {
    assert.deepEqual(toMessage(['a', 'b', 'c', 'd', 'e', 'f']), { title: '6 reminders from Montra', body: 'a\nb\nc\nd\nand 2 more', link: '/#calendar' });
  });
});

describe('sending reminders', () => {
  let time;
  let reminders;
  const at = (hour) => { time = new Date(`2026-01-14T${String(hour).padStart(2, '0')}:05:00+08:00`); };
  beforeEach(async () => {
    at(9);
    reminders = createReminders({ accounts, send, today: () => today, timeZone: 'Asia/Manila', now: () => time });
    await api('POST', '/api/bills', { name: 'Rent', amount: 500000, due_date: '2026-01-15', repeats: 'monthly' });
    assert.equal((await api('PUT', '/api/device', { token: DEVICE, hello: true })).status, 200);
    assert.equal(google.sent.pop().title, 'Reminders are on');
  });
  it('sends once a day, in the daytime', async () => {
    at(7); await reminders.check(); at(22); await reminders.check();
    assert.equal(google.sent.length, 0);
    at(8); await reminders.check(); await reminders.check();
    assert.deepEqual(google.sent.map((m) => [m.token, m.title]), [[DEVICE, 'Rent is due tomorrow']]);
    today = '2026-01-15'; await reminders.check();
    assert.equal(google.sent.at(-1).title, 'Rent is due today');
  });
  it('tries again when nothing got through', async () => {
    google.fail = 'push'; await reminders.check();
    google.fail = null; await reminders.check();
    assert.equal(google.sent.length, 1);
  });
  it('stops after signing out, turning them off, or when the device is gone', async () => {
    google.gone.add(DEVICE); await reminders.check();
    assert.deepEqual(accounts.devicesOf(1), []);
    await api('PUT', '/api/device', { token: DEVICE });
    await api('DELETE', '/api/device');
    assert.deepEqual(accounts.devicesOf(1), []);
    await api('PUT', '/api/device', { token: DEVICE });
    await api('POST', '/api/signout');
    assert.deepEqual(accounts.peopleToRemind(today), []);
  });
  it('gives a shared browser to whoever turned them on last', async () => {
    cookie = (await signUp('ben')).session;
    await api('PUT', '/api/device', { token: DEVICE });
    assert.deepEqual([accounts.devicesOf(1), accounts.devicesOf(2)], [[], [DEVICE]]);
  });
  it('needs a signed-in person and a sensible token', async () => {
    assert.equal((await api('PUT', '/api/device', { token: '<script>' })).status, 400);
    cookie = '';
    assert.equal((await api('PUT', '/api/device', { token: DEVICE })).status, 401);
  });
});

describe('signing the server in to Google', () => {
  const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const file = JSON.stringify({ project_id: 'p', client_email: 'a@p.iam.gserviceaccount.com', private_key: privateKey.export({ type: 'pkcs8', format: 'pem' }) });
  it('reads the key as JSON or base64, and never repeats a bad one', () => {
    assert.equal(readServiceAccount(file).projectId, 'p');
    assert.equal(readServiceAccount(Buffer.from(file).toString('base64')).projectId, 'p');
    assert.throws(() => readServiceAccount('{"private_key":"SECRET"}'), (error) => !error.message.includes('SECRET'));
  });
  it('asks for one token and uses it again', async () => {
    let asked = 0;
    const call = createGoogle({ ...readServiceAccount(file), request: async (url, options) => {
      if (url.includes('oauth2')) {
        asked += 1;
        const [head, claims, signature] = JSON.parse(options.body).assertion.split('.');
        assert.ok(verify('RSA-SHA256', Buffer.from(`${head}.${claims}`), publicKey, Buffer.from(signature, 'base64url')));
        assert.equal(JSON.parse(Buffer.from(claims, 'base64url')).iss, 'a@p.iam.gserviceaccount.com');
        return new Response(JSON.stringify({ access_token: 'T', expires_in: 3600 }));
      }
      assert.equal(options.headers.Authorization, 'Bearer T');
      if (url.endsWith('/bad')) return new Response(JSON.stringify({ error: { message: 'no', status: 'NOT_FOUND', details: [{ errorCode: 'UNREGISTERED' }] } }), { status: 404 });
      return new Response('{"ok":1}');
    } });
    assert.deepEqual(await Promise.all([call('https://x/a'), call('https://x/b')]), [{ ok: 1 }, { ok: 1 }]);
    assert.equal(asked, 1);
    await assert.rejects(call('https://x/bad'), { status: 404, reason: 'UNREGISTERED' });
  });
});
