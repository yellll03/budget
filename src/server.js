// Starts the app: npm start

import { fileURLToPath } from 'node:url';
import { openAccounts } from './accounts.js';
import { createApp } from './app.js';
import { todayIn } from './dates.js';
import { createFirebase } from './firebase.js';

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

const accounts = openAccounts(dataDir, () => todayIn(timeZone));
// Anyone can sign up unless INVITE_ONLY is "true", which also needs a SIGNUP_CODE.
const inviteOnly = env.INVITE_ONLY === 'true';
if (inviteOnly && !env.SIGNUP_CODE) {
  console.error('INVITE_ONLY is on, so set SIGNUP_CODE to the code people should type.');
  process.exit(1);
}
// Google sign-in and reset emails switch on when both are set. Neither is a secret: Firebase puts them in every web page.
const firebase = env.FIREBASE_API_KEY && env.FIREBASE_PROJECT_ID
  ? createFirebase({ apiKey: env.FIREBASE_API_KEY.trim(), projectId: env.FIREBASE_PROJECT_ID.trim() }) : null;
const server = createApp({ accounts, online, inviteCode: inviteOnly ? env.SIGNUP_CODE : '', firebase });

server.on('error', (error) => {
  if (error.code !== 'EADDRINUSE') throw error;
  console.error(`Port ${port} is already in use. Close the other program, or set a different PORT.`);
  process.exit(1);
});

// Offline, only this computer can connect. Railway needs the app open to its network.
server.listen(port, online ? '0.0.0.0' : '127.0.0.1', () => {
  console.log(online ? `Montra is running on port ${port}` : `Montra is running at http://localhost:${port}`);
  console.log(`Data is saved in ${dataDir}`);
});

for (const signal of ['SIGTERM', 'SIGINT']) {
  process.on(signal, () => {
    server.close(() => { accounts.close(); process.exit(0); });
    server.closeIdleConnections();
    setTimeout(() => process.exit(0), 5000).unref();
  });
}
