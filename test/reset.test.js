import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, it, mock } from 'node:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openAccounts } from '../src/accounts.js';
import { createApp } from '../src/app.js';
import { createFirebase } from '../src/firebase.js';

// A stand-in for Firebase's list of people. Its reset page is the setOnPage() helper.
const OLD = 'correct-horse-battery';
const NEW = 'Brand-new-secret';
let people; let mails; let folder; let accounts; let server; let base;
const reply = (status, data) => new Response(JSON.stringify(data), { status });

async function publicApi(url, options) {
  const body = JSON.parse(options.body);
  if (url.includes(':sendOobCode')) { mails.push(body); return reply(200, {}); }
  assert.ok(url.includes(':signInWithPassword'));
  return people.get(body.email)?.password === body.password ? reply(200, { idToken: 'x' }) : reply(400, { error: { message: 'INVALID_LOGIN_CREDENTIALS' } });
}
async function adminApi(url, { body }) {
  assert.match(url, /\/projects\/montra-test\/accounts/);
  if (url.endsWith(':lookup')) return people.has(body.email[0]) ? { users: [{ localId: body.email[0] }] } : {};
  if (url.endsWith(':update')) { assert.ok(Number(body.validSince) > 0); people.set(body.localId, { password: body.password }); return {}; }
  people.set(body.email, { password: body.password });
  return {};
}
const setOnPage = (password) => people.set('ana@example.com', { password });
async function api(method, path, body, cookie = '') {
  const response = await fetch(base + path, { method, headers: { 'Content-Type': 'application/json', cookie }, body: method === 'GET' ? undefined : JSON.stringify(body) });
  return { status: response.status, data: await response.json(), cookie: response.headers.get('set-cookie')?.split(';')[0] };
}
const signIn = (password, extra = {}) => api('POST', '/api/signin', { login: 'ana', password, ...extra });
async function forgot() {
  assert.equal((await api('POST', '/api/forgot', { email: 'ana@example.com' })).status, 200);
  await new Promise((done) => setTimeout(done, 40));
}

beforeEach(async () => {
  mock.method(console, 'error', () => {});
  people = new Map(); mails = [];
  folder = mkdtempSync(join(tmpdir(), 'montra-'));
  accounts = openAccounts(folder, () => '2026-01-14');
  server = createApp({ accounts, firebase: createFirebase({ apiKey: 'k', projectId: 'montra-test', request: publicApi, call: adminApi, returnTo: 'https://montra.test' }) });
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  base = `http://127.0.0.1:${server.address().port}`;
  await api('POST', '/api/signup', { first_name: 'Ana', username: 'ana', email: 'ana@example.com', password: OLD });
});
afterEach(async () => { server.closeAllConnections(); await new Promise((done) => server.close(done)); accounts.close(); rmSync(folder, { recursive: true, force: true }); mock.restoreAll(); });

describe('resetting through Firebase\u2019s own page', () => {
  it('takes the new password once, retires the old one and signs other devices out', async () => {
    const { cookie } = await signIn(OLD);
    await forgot();
    assert.deepEqual([mails[0].requestType, mails[0].continueUrl], ['PASSWORD_RESET', 'https://montra.test/?reset=done']);
    setOnPage(NEW);
    assert.equal((await signIn(NEW)).status, 200);
    assert.equal((await api('GET', '/api/state', null, cookie)).status, 401);
    assert.equal((await signIn(OLD)).status, 401);
    people.clear(); // from now on Montra knows it by itself
    assert.equal((await signIn(NEW)).status, 200);
    setOnPage('Another-secret'); // no reset was asked for, so Firebase's password means nothing
    assert.equal((await signIn('Another-secret')).status, 401);
  });
  it('is no use to someone who signed up at Firebase with that address first', async () => {
    setOnPage('Attackers-secret');
    assert.equal((await signIn('Attackers-secret')).status, 401); // nothing was asked for yet
    await forgot();
    assert.equal((await signIn('Attackers-secret')).status, 401); // replaced before the email went out
    assert.equal((await signIn(OLD)).status, 200); // and the owner's password still works
  });
  it('accepts nothing when the Firebase password could not be replaced', async () => {
    setOnPage('Attackers-secret');
    const { startReset } = createFirebase({ apiKey: 'k', projectId: 'montra-test', request: publicApi, call: async () => { throw new Error('down'); } });
    await assert.rejects(startReset('ana@example.com', () => accounts.allowReset('ana@example.com')));
    assert.equal(mails.length, 0);
    assert.equal((await signIn('Attackers-secret')).status, 401);
  });
  it('asks for a stronger password when Firebase allowed a weak one', async () => {
    await forgot(); setOnPage('kape12');
    const weak = await signIn('kape12');
    assert.equal(weak.status, 409);
    assert.ok(weak.data.fields.new_password);
    assert.equal(weak.cookie, undefined);
    assert.equal((await signIn('wrong', { new_password: NEW })).status, 401);
    assert.equal((await signIn('kape12', { new_password: NEW })).status, 200);
    assert.equal((await signIn(NEW)).status, 200);
    assert.equal((await signIn('kape12', { new_password: 'Third-secret' })).status, 401);
  });
  it('ends after a day, and when the email address or password is changed', async () => {
    await forgot(); setOnPage(NEW);
    const { cookie } = await signIn(OLD);
    const now = Date.now();
    mock.method(Date, 'now', () => now + 25 * 3_600_000);
    assert.equal((await signIn(NEW)).status, 401);
    Date.now.mock.restore();
    await api('PUT', '/api/account/email', { email: 'new@example.com', password: OLD }, cookie);
    people.set('new@example.com', { password: NEW });
    assert.equal((await signIn(NEW)).status, 401);
  });
});
