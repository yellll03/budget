// Starts the app: npm start

import { fileURLToPath } from 'node:url';
import { openAccounts } from './accounts.js';
import { createApp } from './app.js';
import { createCloud } from './cloud.js';
import { todayIn } from './dates.js';
import { createFirebase } from './firebase.js';
import { createGoogle, readServiceAccount } from './google.js';
import { createRates } from './rates.js';
import { createPush, createReminders } from './reminders.js';

const { env } = process;
const online = Boolean(env.RAILWAY_ENVIRONMENT_ID); // Railway sets this itself
const port = Number(env.PORT) || 3000;
const timeZone = env.TIME_ZONE || 'Asia/Manila';
const dataDir = env.DATA_DIR || env.RAILWAY_VOLUME_MOUNT_PATH || fileURLToPath(new URL('../data', import.meta.url));

if (online && !env.RAILWAY_VOLUME_MOUNT_PATH) {
  // Without a volume, Railway erases every file on each deploy.
  console.error('Attach a volume to this service first, or everyone’s data would be lost on the next deploy.');
  process.exit(1);
}

const today = () => todayIn(timeZone);
const stop = (message) => { console.error(message); process.exit(1); };

// With a service account, records are kept in Firestore and reminders can be sent. This one IS a secret.
let google = null;
let accounts;
try {
  if (env.FIREBASE_SERVICE_ACCOUNT) {
    const key = readServiceAccount(env.FIREBASE_SERVICE_ACCOUNT);
    if (env.FIREBASE_PROJECT_ID && env.FIREBASE_PROJECT_ID.trim() !== key.projectId) throw new Error('FIREBASE_SERVICE_ACCOUNT belongs to a different project than FIREBASE_PROJECT_ID.');
    google = { projectId: key.projectId, call: createGoogle(key) };
  }
  accounts = openAccounts(dataDir, today, google && createCloud({ ...google, today }));
} catch (error) { stop(error.message); }
// Anyone can sign up unless INVITE_ONLY is "true", which also needs a SIGNUP_CODE.
const inviteOnly = env.INVITE_ONLY === 'true';
if (inviteOnly && !env.SIGNUP_CODE) {
  console.error('INVITE_ONLY is on, so set SIGNUP_CODE to the code people should type.');
  process.exit(1);
}
// Google sign-in and reset emails switch on when both are set. Neither is a secret: Firebase puts them in every web page.
const firebase = env.FIREBASE_API_KEY && env.FIREBASE_PROJECT_ID
  ? createFirebase({ apiKey: env.FIREBASE_API_KEY.trim(), projectId: env.FIREBASE_PROJECT_ID.trim(), call: google?.call,
    returnTo: env.RAILWAY_PUBLIC_DOMAIN ? `https://${env.RAILWAY_PUBLIC_DOMAIN}` : '' }) : null;
const [apiKey, appId, vapidKey] = [env.FIREBASE_API_KEY, env.FIREBASE_APP_ID, env.FIREBASE_VAPID_KEY].map((value) => value?.trim());
const reminders = google && firebase && appId && vapidKey
  ? { settings: { apiKey, projectId: google.projectId, appId, messagingSenderId: appId.split(':')[1], vapidKey }, send: createPush(google) } : null;
const server = createApp({ accounts, online, inviteCode: inviteOnly ? env.SIGNUP_CODE : '', firebase, reminders, getRates: createRates() });
if (reminders) createReminders({ accounts, send: reminders.send, today, timeZone }).start();

server.on('error', (error) => {
  if (error.code !== 'EADDRINUSE') throw error;
  console.error(`Port ${port} is already in use. Close the other program, or set a different PORT.`);
  process.exit(1);
});

// Offline, only this computer can connect. Railway needs the app open to its network.
server.listen(port, online ? '0.0.0.0' : '127.0.0.1', () => {
  console.log(online ? `Montra is running on port ${port}` : `Montra is running at http://localhost:${port}`);
  console.log(google ? `Records are saved in Firestore (${google.projectId}), accounts in ${dataDir}` : `Data is saved in ${dataDir}`);
});

for (const signal of ['SIGTERM', 'SIGINT']) {
  process.on(signal, () => {
    server.close(() => { accounts.close(); process.exit(0); });
    server.closeIdleConnections();
    setTimeout(() => process.exit(0), 5000).unref();
  });
}
