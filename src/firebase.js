// The two jobs Firebase does for Montra: proving who someone is with Google, and emailing password
// reset links. Accounts, passwords and records all stay in Montra's own files.

import { createPublicKey, randomBytes, verify } from 'node:crypto';
import { InputError } from './budget.js';

const API = 'https://identitytoolkit.googleapis.com/v1/accounts';
const KEYS = 'https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com';
const USED = 'This link has expired or was already used. Ask for a new one.';
const DOWN = 'Google can’t be reached right now. Try again in a moment.';

/**
 * call      what createGoogle() returns, or null. With it, resets work through Firebase's own page: Firebase
 *           does not let every project point its emails somewhere else.
 * returnTo  the address of Montra, for the Continue button on that page
 */
export function createFirebase({ apiKey, projectId, request = fetch, call: admin = null, returnTo = '' }) {
  /** Calls Firebase. Its error names, such as INVALID_OOB_CODE, become error.reason. */
  async function call(action, body) {
    let response;
    try {
      response = await request(`${API}:${action}?key=${encodeURIComponent(apiKey)}`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(10_000),
      });
    } catch { throw new InputError(DOWN, 502); }
    const data = await response.json().catch(() => ({}));
    if (response.ok) return data;
    throw Object.assign(new Error(`Firebase ${action}: ${data.error?.message ?? response.status}`), { reason: String(data.error?.message ?? '').split(/[ :]/)[0] });
  }

  /** Firebase's own sign-in pages, passed on from Montra's address. iPhones need them there (see account.js). */
  async function helper(path) {
    let response;
    try { response = await request(`https://${projectId}.firebaseapp.com${path}`, { redirect: 'manual', signal: AbortSignal.timeout(10_000) }); } catch { throw new InputError(DOWN, 502); }
    if (response.status !== 200) throw new InputError(response.status === 404 ? 'Not found.' : DOWN, response.status === 404 ? 404 : 502);
    const headers = {};
    for (const name of ['content-type', 'cache-control', 'content-security-policy']) if (response.headers.get(name)) headers[name] = response.headers.get(name);
    return { headers, content: Buffer.from(await response.arrayBuffer()) };
  }

  let keys = { until: 0, certificates: {} };
  async function keyFor(id) {
    if (Date.now() > keys.until || !keys.certificates[id]) {
      try {
        const response = await request(KEYS, { signal: AbortSignal.timeout(10_000) });
        if (!response.ok) throw new Error(String(response.status));
        keys = { until: Date.now() + 3_600_000, certificates: await response.json() };
      } catch { throw new InputError(DOWN, 502); }
    }
    return Object.hasOwn(keys.certificates, id) ? createPublicKey(keys.certificates[id]) : null;
  }

  /** Checks a token from the browser the way Google documents it. Returns { uid, email, name }. */
  async function whoIs(token) {
    const refuse = () => new InputError('Google sign-in did not finish. Try again.', 401);
    const [head, payload, signature, ...rest] = typeof token === 'string' && token.length < 5000 ? token.split('.') : [];
    if (!signature || rest.length) throw refuse();
    let header;
    let claims;
    try {
      header = JSON.parse(Buffer.from(head, 'base64url'));
      claims = JSON.parse(Buffer.from(payload, 'base64url'));
    } catch { throw refuse(); }
    if (header?.alg !== 'RS256' || typeof header.kid !== 'string') throw refuse();
    const key = await keyFor(header.kid);
    if (!key || !verify('RSA-SHA256', Buffer.from(`${head}.${payload}`), key, Buffer.from(signature, 'base64url'))) throw refuse();
    const now = Date.now() / 1000;
    const fine = claims.aud === projectId && claims.iss === `https://securetoken.google.com/${projectId}` && claims.exp > now && claims.iat < now + 60
      && typeof claims.sub === 'string' && claims.sub && claims.firebase?.sign_in_provider === 'google.com' && claims.email_verified === true && claims.email;
    if (!fine) throw refuse();
    return { uid: claims.sub, email: String(claims.email).toLowerCase(), name: typeof claims.name === 'string' ? claims.name : '' };
  }

  /**
   * Replaces the password this address has at Firebase with one nobody knows, and ends its sessions there.
   * Anyone can sign up at Firebase with someone else's address, so without this they could know it already.
   * After it, only a password set from the emailed link can work.
   */
  async function lock(email) {
    const url = `https://identitytoolkit.googleapis.com/v1/projects/${projectId}/accounts`;
    const password = randomBytes(24).toString('base64url');
    const find = async () => (await admin(`${url}:lookup`, { method: 'POST', body: { email: [email] } })).users?.[0];
    let person = await find();
    if (!person) {
      try { await admin(url, { method: 'POST', body: { email, password } }); return; } catch (error) {
        person = await find(); // someone added it a moment ago
        if (!person) throw error;
      }
    }
    await admin(`${url}:update`, { method: 'POST', body: { localId: person.localId, password, validSince: String(Math.floor(Date.now() / 1000)) } });
  }
  /** Sends the link to Firebase's own page. `ready` runs once the old Firebase password can no longer work. */
  async function startReset(email, ready) {
    await lock(email);
    ready();
    await call('sendOobCode', { requestType: 'PASSWORD_RESET', email, ...(returnTo ? { continueUrl: `${returnTo}/?reset=done` } : {}) });
  }
  /** Whether this is the password someone set from their reset link. */
  async function provesInbox(email, password) {
    try {
      await call('signInWithPassword', { email, password, returnSecureToken: true });
      return true;
    } catch (error) {
      if (['INVALID_LOGIN_CREDENTIALS', 'INVALID_PASSWORD', 'EMAIL_NOT_FOUND', 'TOO_MANY_ATTEMPTS_TRY_LATER', 'USER_DISABLED', 'INVALID_EMAIL'].includes(error.reason)) return false;
      throw error;
    }
  }

  /** Firebase only writes to people it knows, so the address is added there first with a password nobody has. */
  async function sendReset(email) {
    try {
      await call('signUp', { email, password: randomBytes(24).toString('base64url') });
    } catch (error) { if (error.reason !== 'EMAIL_EXISTS') throw error; }
    await call('sendOobCode', { requestType: 'PASSWORD_RESET', email });
  }

  async function withCode(body) {
    try {
      const { email } = await call('resetPassword', body);
      if (!email) throw new InputError(USED, 400);
      return email.toLowerCase();
    } catch (error) {
      if (['INVALID_OOB_CODE', 'EXPIRED_OOB_CODE', 'USER_DISABLED', 'MISSING_OOB_CODE'].includes(error.reason)) throw new InputError(USED, 400);
      throw error;
    }
  }
  const codeText = (code) => { if (typeof code !== 'string' || !code || code.length > 500) throw new InputError(USED, 400); return code; };

  return {
    helper,
    settings: { apiKey, projectId }, whoIs, sendReset, ...(admin ? { startReset, provesInbox } : {}),
    /** Whose link this is. Does not use it up. */
    readCode: async (code) => withCode({ oobCode: codeText(code) }),
    /** Uses the link up. The new password itself is never sent to Firebase. */
    useCode: async (code) => withCode({ oobCode: codeText(code), newPassword: randomBytes(24).toString('base64url') }),
  };
}
