// The two jobs Firebase does for Montra: proving who someone is with Google, and emailing password
// reset links. Accounts, passwords and records all stay in Montra's own files.

import { createPublicKey, randomBytes, verify } from 'node:crypto';
import { InputError } from './budget.js';

const API = 'https://identitytoolkit.googleapis.com/v1/accounts';
const KEYS = 'https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com';
const USED = 'This link has expired or was already used. Ask for a new one.';
const DOWN = 'Google can’t be reached right now. Try again in a moment.';

export function createFirebase({ apiKey, projectId, request = fetch }) {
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
    settings: { apiKey, projectId }, whoIs, sendReset,
    /** Whose link this is. Does not use it up. */
    readCode: async (code) => withCode({ oobCode: codeText(code) }),
    /** Uses the link up. The new password itself is never sent to Firebase. */
    useCode: async (code) => withCode({ oobCode: codeText(code), newPassword: randomBytes(24).toString('base64url') }),
  };
}
