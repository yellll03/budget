// The rules for account details. The browser uses them to help while someone is
// typing, and the server uses the same ones to decide. Only the server is trusted.

export const PASSWORD_MIN = 10;

const COMMON = new Set([
  '1234567890', '0123456789', '12345678910', '1234512345', '1122334455', 'qwertyuiop', 'qwerty12345', 'qwerty123456',
  'password12', 'password123', 'password1234', 'password12345', 'passw0rd123', 'iloveyou12', 'iloveyou123', 'iloveyou1234',
  'mahalkita123', 'mahalkita1', 'pilipinas123', 'philippines', 'abcdefghij', 'abcd123456', 'abc1234567', 'admin12345',
  'welcome123', 'welcome1234', 'letmein123', 'asdfghjkl1', 'asdfghjkl123', '1q2w3e4r5t', '1qaz2wsx3edc', 'changeme123',
]);

/** Each function returns what is wrong, or '' when the value is fine. */
export function emailProblem(value) {
  const email = value.trim();
  if (!email) return 'Enter your email address.';
  const [name, domain, ...rest] = email.split('@');
  const fine = rest.length === 0 && email.length <= 254
    && /^[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]{1,64}$/.test(name) && !/^\.|\.$|\.\./.test(name)
    && /^([A-Za-z0-9]([A-Za-z0-9-]*[A-Za-z0-9])?\.)+[A-Za-z]{2,}$/.test(domain ?? '');
  return fine ? '' : 'Enter an email address like name@example.com.';
}

export function usernameProblem(value) {
  const name = value.trim();
  if (!name) return 'Choose a username.';
  if (name.length < 3) return 'Use at least 3 characters.';
  if (name.length > 30) return 'Use 30 characters or fewer.';
  if (!/^[A-Za-z0-9_.-]+$/.test(name)) return 'Use only letters, numbers, dots, dashes and underscores.';
  return '';
}

/** The checklist shown under a new password: [rule, whether it is met]. */
export function passwordRules(password, { username = '', email = '' } = {}) {
  const lower = password.toLowerCase();
  const personal = [username, email.split('@')[0]].map((part) => part.trim().toLowerCase()).filter((part) => part.length >= 3);
  return [
    [`At least ${PASSWORD_MIN} characters`, password.length >= PASSWORD_MIN],
    ['Doesn’t contain your username or email name', password !== '' && !personal.some((part) => lower.includes(part))],
    ['Isn’t easy to guess, like password123', password !== '' && !COMMON.has(lower) && new Set(lower).size >= 5],
  ];
}

export function passwordProblem(password, person) {
  if (!password) return 'Enter a password.';
  if (password.length > 200) return 'Use 200 characters or fewer.';
  const [length, personal, guessable] = passwordRules(password, person);
  if (!length[1]) return `Use at least ${PASSWORD_MIN} characters.`;
  if (!personal[1]) return 'Leave your username and email name out of your password.';
  if (!guessable[1]) return 'That password is too easy to guess. Try a few unrelated words.';
  return '';
}
