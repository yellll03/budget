// The rules for account details. The browser uses them while someone is typing,
// and the server uses the same ones to decide. Only the server is trusted.

export const PASSWORD_MIN = 8;

const COMMON = new Set(['password', 'passw0rd', 'qwerty', 'qwertyuiop', 'iloveyou', 'mahalkita', 'pilipinas', 'philippines', 'admin', 'welcome', 'letmein', 'asdfghjkl', 'abcdefgh', 'changeme', 'montra']);

/** Each function returns what is wrong, or '' when the value is valid. */
export function emailProblem(value) {
  const email = value.trim();
  if (!email) return 'Email address is required.';
  const [name, domain, ...rest] = email.split('@');
  const fine = rest.length === 0 && email.length <= 254
    && /^[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]{1,64}$/.test(name) && !/^\.|\.$|\.\./.test(name)
    && /^([A-Za-z0-9]([A-Za-z0-9-]*[A-Za-z0-9])?\.)+[A-Za-z]{2,}$/.test(domain ?? '');
  return fine ? '' : 'Enter a valid email address, such as name@example.com.';
}

export function usernameProblem(value) {
  const name = value.trim();
  if (!name) return 'Username is required.';
  if (name.length < 3) return 'Username must be at least 3 characters.';
  if (name.length > 30) return 'Username must be 30 characters or fewer.';
  if (!/^[A-Za-z0-9_.-]+$/.test(name)) return 'Username can only contain letters, numbers, periods, hyphens and underscores.';
  return '';
}

/** True when two digits side by side count up or down, as in 12, 123 or 98. */
export const hasConsecutiveNumbers = (text) =>
  [...text].some((c, i) => i > 0 && /[0-9]/.test(c) && /[0-9]/.test(text[i - 1]) && Math.abs(c - text[i - 1]) === 1);

/** The checklist shown under a new password: [requirement, whether it is met, message when it isn't]. */
export const passwordRules = (password) => [
  [`At least ${PASSWORD_MIN} characters`, password.length >= PASSWORD_MIN, `Password must be at least ${PASSWORD_MIN} characters.`],
  ['At least one letter', /\p{L}/u.test(password), 'Password must include at least one letter.'],
  ['At least one special character (! @ # $ %)', /[^\p{L}\p{N}\s]/u.test(password), 'Password must include at least one special character.'],
  ['No consecutive numbers (12, 123)', password !== '' && !hasConsecutiveNumbers(password), 'Password must not contain consecutive numbers, such as 12 or 123.'],
  ['No spaces', password !== '' && !/\s/.test(password), 'Password must not contain spaces.'],
];

export function passwordProblem(password, { username = '', email = '' } = {}) {
  if (!password) return 'Password is required.';
  if (password.length > 200) return 'Password must be 200 characters or fewer.';
  const unmet = passwordRules(password).find(([, met]) => !met);
  if (unmet) return unmet[2];
  const lower = password.toLowerCase();
  const personal = [username, email.split('@')[0]].map((part) => part.trim().toLowerCase()).filter((part) => part.length >= 3);
  if (personal.some((part) => lower.includes(part))) return 'Password must not contain your username or email address.';
  if (COMMON.has(lower.replace(/[^a-z]/g, '')) || new Set(lower).size < 4) return 'This password is too easy to guess.';
  return '';
}
