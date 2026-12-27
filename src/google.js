// Signs Montra's server in to Google with a service account key, for Firestore and notifications.

import { createPrivateKey, sign } from 'node:crypto';

const SCOPES = 'https://www.googleapis.com/auth/datastore https://www.googleapis.com/auth/firebase.messaging https://www.googleapis.com/auth/identitytoolkit';
const encode = (value) => Buffer.from(JSON.stringify(value)).toString('base64url');

/** Reads the key file's contents: the JSON itself, or the same text in base64. Never prints any of it. */
export function readServiceAccount(text) {
  const problem = 'FIREBASE_SERVICE_ACCOUNT is not a valid key. Paste the whole JSON file that Firebase gave you.';
  try {
    const clean = text.trim();
    const key = JSON.parse(clean.startsWith('{') ? clean : Buffer.from(clean, 'base64').toString());
    if (!key.project_id || !key.client_email) throw new Error();
    return { projectId: key.project_id, email: key.client_email, privateKey: createPrivateKey(key.private_key) };
  } catch { throw new Error(problem); }
}

/**
 * Returns call(url, { method, body }). It gives back the answer as an object.
 * A refusal throws an error with .status and .reason. No answer at all throws one with .status 0.
 */
export function createGoogle({ email, privateKey, request = fetch }) {
  let token = { text: '', until: 0 };
  let asking = null;

  async function send(url, options) {
    let response;
    let data;
    try {
      response = await request(url, { ...options, signal: AbortSignal.timeout(20_000) });
      const text = await response.text();
      data = text ? JSON.parse(text) : {};
    } catch (error) { throw Object.assign(new Error(`Google gave no clear answer: ${error.message}`), { status: 0 }); }
    if (response.ok) return data;
    const detail = data.error?.details?.find((d) => d.errorCode)?.errorCode ?? data.error?.status ?? data.error;
    throw Object.assign(new Error(`Google answered ${response.status}: ${data.error?.message ?? data.error_description ?? ''}`), { status: response.status, reason: String(detail) });
  }

  async function newToken() {
    const now = Math.floor(Date.now() / 1000);
    const text = `${encode({ alg: 'RS256', typ: 'JWT' })}.${encode({ iss: email, scope: SCOPES, aud: 'https://oauth2.googleapis.com/token', iat: now, exp: now + 3600 })}`;
    const assertion = `${text}.${sign('RSA-SHA256', Buffer.from(text), privateKey).toString('base64url')}`;
    let data;
    try {
      data = await send('https://oauth2.googleapis.com/token', { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion }) });
    } catch (error) { throw Object.assign(error, { status: error.status || 401 }); } // nothing was sent yet, so nothing can have been saved
    token = { text: data.access_token, until: Date.now() + (data.expires_in - 120) * 1000 };
  }

  return async function call(url, { method = 'GET', body } = {}) {
    if (Date.now() > token.until) {
      asking ??= newToken().finally(() => { asking = null; });
      await asking;
    }
    return send(url, { method, headers: { Authorization: `Bearer ${token.text}`, ...(body ? { 'Content-Type': 'application/json' } : {}) }, body: body && JSON.stringify(body) });
  };
}
