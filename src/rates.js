// Exchange rates, looked up at most every few hours. Neither service needs a key.

import { CURRENCIES } from './budget.js';

const HOURS = 6;
const DAYS = 7; // a rate this old is still better than none
const SOURCES = [
  // The European Central Bank's daily rates.
  ['https://api.frankfurter.dev/v1/latest', (data) => ({ date: data.date, per: { EUR: 1, ...data.rates } })],
  ['https://open.er-api.com/v6/latest/USD', (data) => ({ date: new Date(data.time_last_update_unix * 1000).toISOString().slice(0, 10), per: data.rates })],
];

/** Returns get(): { date, rate(from, to) }, or null when no rate can be found. */
export function createRates({ request = fetch } = {}) {
  let kept = null;
  let asking = null;

  async function look() {
    for (const [url, read] of SOURCES) {
      try {
        const response = await request(url, { signal: AbortSignal.timeout(6000) });
        if (!response.ok) throw new Error(`answered ${response.status}`);
        const { date, per } = read(await response.json());
        if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !CURRENCIES.every((code) => Number.isFinite(per[code]) && per[code] > 0)) throw new Error('a rate is missing');
        kept = { at: Date.now(), date, rate: (from, to) => per[to] / per[from] };
        return;
      } catch (error) { console.error(`Exchange rates from ${new URL(url).host}:`, error.message); }
    }
  }
  return async function get() {
    if (!kept || Date.now() - kept.at > HOURS * 3_600_000) {
      asking ??= look().finally(() => { asking = null; });
      await asking;
    }
    return kept && Date.now() - kept.at < DAYS * 86_400_000 ? kept : null;
  };
}
