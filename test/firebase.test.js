import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, it } from 'node:test';
import { generateKeyPairSync, sign } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openAccounts } from '../src/accounts.js';
import { createApp } from '../src/app.js';
import { createFirebase } from '../src/firebase.js';

// Nothing here reaches Google: a stand-in signs the tokens and "sends" the emails.
const keys = generateKeyPairSync('rsa', { modulusLength: 2048 });
const stranger = generateKeyPairSync('rsa', { modulusLength: 2048 });
const PASSWORD = 'correct-horse-battery';
let sent;
let codes;
let folder;
let accounts;
let server;
let base;

async function request(url, options) {
  const reply = (status, data) => new Response(JSON.stringify(data), { status });
  if (url.includes('x509')) return reply(200, { k1: keys.publicKey.export({ type: 'spki', format: 'pem' }) });
  const body = JSON.parse(options.body);
  if (url.includes(':signUp')) return reply(400, { error: { message: 'EMAIL_EXISTS' } });
  if (url.includes(':sendOobCode')) { sent.push(body.email); codes.set('code1', body.email); return reply(200, { email: body.email }); }
  if (!codes.has(body.oobCode)) return reply(400, { error: { message: 'INVALID_OOB_CODE' } });
  const email = codes.get(body.oobCode);
  if (body.newPassword) { assert.notEqual(body.newPassword, 'Brand-new-secret'); codes.delete(body.oobCode); }
  return reply(200, { email, requestType: 'PASSWORD_RESET' });
}
const encode = (value) => Buffer.from(JSON.stringify(value)).toString('base64url');
function token(changes = {}, { key = keys.privateKey, header = { alg: 'RS256', kid: 'k1' } } = {}) {
  const now = Math.floor(Date.now() / 1000);
  const text = `${encode(header)}.${encode({ aud: 'montra-test', iss: 'https://securetoken.google.com/montra-test', iat: now, exp: now + 3600, sub: 'g1', email: 'ana@example.com', email_verified: true, name: 'Ana Reyes', firebase: { sign_in_provider: 'google.com' }, ...changes })}`;
  return `${text}.${sign('RSA-SHA256', Buffer.from(text), key).toString('base64url')}`;
}
async function api(method, path, body, cookie = '') {
  const response = await fetch(base + path, { method, headers: { 'Content-Type': 'application/json', cookie }, body: method === 'GET' ? undefined : JSON.stringify(body) });
  return { status: response.status, data: await response.json(), cookie: response.headers.get('set-cookie')?.split(';')[0] };
}
const signUp = () => api('POST', '/api/signup', { first_name: 'Test', username: 'ana', email: 'ana@example.com', password: PASSWORD });
const signIn = (password) => api('POST', '/api/signin', { login: 'ana', password });

async function start(options = {}) {
  sent = []; codes = new Map();
  folder = mkdtempSync(join(tmpdir(), 'montra-'));
  accounts = openAccounts(folder, () => '2026-01-14');
  server = createApp({ accounts, firebase: createFirebase({ apiKey: 'k', projectId: 'montra-test', request }), ...options });
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  base = `http://127.0.0.1:${server.address().port}`;
}
async function stop() { server.closeAllConnections(); await new Promise((done) => server.close(done)); accounts.close(); rmSync(folder, { recursive: true, force: true }); }
beforeEach(() => start());
afterEach(stop);

describe('Firebase’s sign-in pages on Montra’s own address', () => {
  const page = async (path, options) => { const r = await fetch(base + path, options); return { status: r.status, type: r.headers.get('content-type'), text: await r.text() }; };
  it('passes on the sign-in pages and nothing else', async () => {
    await stop();
    const asked = [];
    await start({ firebase: createFirebase({ apiKey: 'k', projectId: 'montra-test', request: async (url) => { asked.push(url); return url.includes('gone') ? new Response('', { status: 404 }) : new Response('<p>helper</p>', { headers: { 'content-type': 'text/html', 'set-cookie': 'x=1' } }); } }) });
    assert.deepEqual(await page('/__/auth/handler?state=a%20b'), { status: 200, type: 'text/html', text: '<p>helper</p>' });
    assert.equal((await fetch(`${base}/__/auth/iframe.js`)).headers.get('set-cookie'), null);
    assert.equal((await page('/__/auth/gone')).status, 404);
    for (const path of ['/__/other', '/__/auth/a/b', '/__/auth/%2e%2e%2fx', '/__/auth/@evil.example']) assert.equal((await page(path)).status, 404);
    assert.equal((await page('/__/auth/handler', { method: 'POST' })).status, 404);
    assert.deepEqual(asked, ['handler?state=a%20b', 'iframe.js', 'gone'].map((x) => `https://montra-test.firebaseapp.com/__/auth/${x}`));
  });
  it('is not there without Firebase', async () => { await stop(); await start({ firebase: null }); assert.equal((await page('/__/auth/handler')).status, 404); });
});

describe('signing in with Google', () => {
  it('makes an account the first time and opens the same one after that', async () => {
    const first = await api('POST', '/api/google', { token: token() });
    const session = (await api('GET', '/api/session', null, first.cookie)).data;
    assert.deepEqual([session.username, session.email, session.google], ['ana', 'ana@example.com', true]);
    assert.equal((await api('GET', '/api/state', null, first.cookie)).data.state.settings.display_name, 'Ana Reyes');
    const again = await api('POST', '/api/google', { token: token({ email: 'new@example.com' }) }); // the same person, with a new address
    assert.equal((await api('GET', '/api/session', null, again.cookie)).data.username, 'ana');
  });
  it('asks for the password before joining an account that uses the same address', async () => {
    await signUp();
    const asked = await api('POST', '/api/google', { token: token() });
    assert.equal(asked.status, 409);
    assert.ok(asked.data.fields.password);
    assert.equal(asked.cookie, undefined);
    assert.equal((await api('POST', '/api/google', { token: token(), password: 'wrong one' })).status, 403);
    assert.equal((await api('POST', '/api/google', { token: token(), password: PASSWORD })).status, 200);
    assert.equal((await api('POST', '/api/google', { token: token() })).status, 200);
  });
  it('refuses tokens that Google did not issue for this app', async () => {
    const past = Math.floor(Date.now() / 1000) - 10;
    const bad = [token({ aud: 'other-app' }), token({ iss: 'https://securetoken.google.com/other' }), token({ exp: past }), token({ email_verified: false }),
      token({ firebase: { sign_in_provider: 'password' } }), token({ sub: '' }), token({}, { key: stranger.privateKey }), token({}, { header: { alg: 'none', kid: 'k1' } }),
      token({}, { header: { alg: 'RS256', kid: 'toString' } }), `${token().split('.').slice(0, 2).join('.')}.`, 'a.b.c', 'null.null.x', '', null, { a: 1 }];
    for (const value of bad) assert.equal((await api('POST', '/api/google', { token: value })).status, 401);
  });
  it('does not get around an invite code', async () => {
    await stop();
    await start({ inviteCode: 'secret' });
    assert.equal((await api('POST', '/api/google', { token: token() })).status, 403);
  });
});

describe('forgot password', () => {
  it('sends a link that sets a new password once and signs every device out', async () => {
    const { cookie } = await signUp();
    assert.equal((await api('POST', '/api/forgot', { email: 'ANA@example.com' })).status, 200);
    await new Promise((done) => setTimeout(done, 30));
    assert.deepEqual(sent, ['ana@example.com']);
    assert.equal((await api('POST', '/api/reset/check', { code: 'code1' })).data.email, 'ana@example.com');
    const weak = await api('POST', '/api/reset', { code: 'code1', password: 'short' }); // a refused password does not use the link up
    assert.ok(weak.data.fields.password);
    assert.equal((await api('POST', '/api/reset', { code: 'code1', password: 'Brand-new-secret' })).status, 200);
    assert.equal((await api('GET', '/api/state', null, cookie)).status, 401);
    assert.equal((await signIn(PASSWORD)).status, 401);
    assert.equal((await signIn('Brand-new-secret')).status, 200);
    assert.equal((await api('POST', '/api/reset', { code: 'code1', password: 'Another-secret' })).status, 400);
  });
  it('does not say who has an account, and writes to nobody else', async () => {
    const [known, unknown] = [await signUp().then(() => api('POST', '/api/forgot', { email: 'ana@example.com' })), await api('POST', '/api/forgot', { email: 'nobody@example.com' })];
    assert.deepEqual([known.status, known.data], [unknown.status, unknown.data]);
    for (let i = 0; i < 5; i++) await api('POST', '/api/forgot', { email: 'ana@example.com' });
    await new Promise((done) => setTimeout(done, 30));
    assert.deepEqual(sent, Array(3).fill('ana@example.com')); // at most three an hour
  });
});

describe('without Firebase', () => {
  it('leaves Google and reset emails switched off', async () => {
    await stop();
    await start({ firebase: null });
    assert.equal((await api('GET', '/api/session')).data.firebase, null);
    for (const path of ['google', 'forgot', 'reset', 'reset/check']) assert.equal((await api('POST', `/api/${path}`, { email: 'ana@example.com' })).status, 401);
    const page = await fetch(base);
    assert.doesNotMatch(page.headers.get('content-security-policy'), /google/); // only Google's icon may come from outside
  });
  it('says whether a username is taken', async () => {
    await signUp();
    assert.deepEqual([(await api('POST', '/api/username', { username: 'ANA' })).data, (await api('POST', '/api/username', { username: 'ben' })).data], [{ taken: true }, { taken: false }]);
  });
});
