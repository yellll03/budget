// Counts attempts per key (such as an IP address) and refuses once there are too
// many. Kept in memory, so it resets when the app restarts.

import { InputError } from './budget.js';

export function createLimiter(max, minutes) {
  const attempts = new Map();
  return {
    check(key) {
      const now = Date.now();
      if (attempts.size > 10_000) for (const [k, entry] of attempts) if (entry.until < now) attempts.delete(k);
      const entry = attempts.get(key);
      if (!entry || entry.until < now) {
        attempts.set(key, { count: 1, until: now + minutes * 60_000 });
      } else if (++entry.count > max) {
        throw new InputError(`Too many tries. Wait ${minutes} minutes, then try again.`, 429);
      }
    },
    clear: (key) => attempts.delete(key),
  };
}
