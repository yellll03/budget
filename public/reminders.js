// Turning reminders on and off in this browser.
import { api } from './ui.js';

const KEY = 'montra-reminders'; // who turned them on here, so they come back when that person signs in again
const recall = () => { try { return localStorage.getItem(KEY); } catch { return null; } };
const remember = (who) => { try { if (who) localStorage.setItem(KEY, who); else localStorage.removeItem(KEY); } catch { /* storage is off */ } };

/** 'hidden' (not set up on the server), 'install', 'unsupported', 'blocked', 'on' or 'off'. */
export function reminderStatus(session) {
  if (!session.reminders) return 'hidden';
  if (!('serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window)) {
    const apple = /iPhone|iPad/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
    return apple ? 'install' : 'unsupported';
  }
  if (Notification.permission === 'denied') return 'blocked';
  return Notification.permission === 'granted' && recall() === session.username ? 'on' : 'off';
}

/** The browser's push service never answers on some networks, so waiting has to end. */
const within = (seconds, work) => Promise.race([work, new Promise((done, fail) => { setTimeout(() => fail(new Error('No answer')), seconds * 1000); })]);

let messaging = null;
async function tokenFor({ vapidKey, ...config }) {
  messaging ??= Promise.all([import('./vendor/firebase-app.js'), import('./vendor/firebase-messaging.js')])
    .then(([{ initializeApp }, sdk]) => ({ sdk, at: sdk.getMessaging(initializeApp(config, 'reminders')) }))
    .catch((error) => { messaging = null; throw error; });
  const { sdk, at } = await messaging;
  await navigator.serviceWorker.register('/firebase-messaging-sw.js');
  return sdk.getToken(at, { vapidKey, serviceWorkerRegistration: await navigator.serviceWorker.ready });
}

/** Call from a click, because browsers only ask for permission then. */
export async function turnOn(session) {
  const answer = await Notification.requestPermission();
  if (answer === 'denied') throw new Error('Your browser blocks notifications from Montra. Allow them in the site settings, then try again.');
  if (answer !== 'granted') return false;
  let token;
  try { token = await within(20, tokenFor(session.reminders)); } catch { throw new Error('Reminders could not be turned on. Check your connection, then try again.'); }
  await api('PUT', 'device', { token, hello: true });
  remember(session.username);
  return true;
}
export async function turnOff() {
  await api('DELETE', 'device');
  remember(null);
}

/** After signing in: the server ties reminders to the session, and the browser may have a new token. */
export async function keepOn(session) {
  if (reminderStatus(session) !== 'on') return;
  try { await api('PUT', 'device', { token: await tokenFor(session.reminders) }); } catch { /* tried again next time Montra opens */ }
}
