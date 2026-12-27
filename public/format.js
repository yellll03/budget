// How money and dates are written across the app.

let currency = 'PHP';
let formats = {};
export function useCurrency(code) {
  if (code === currency && formats.whole) return;
  currency = code;
  const make = (digits) => new Intl.NumberFormat('en-PH', {
    style: 'currency', currency: code, currencyDisplay: 'narrowSymbol', minimumFractionDigits: digits, maximumFractionDigits: digits,
  });
  formats = { whole: make(0), exact: make(2) };
}
useCurrency('PHP');

/** Hides every amount on screen, for when someone is beside you. Boxes you type in still show what you type. */
let hidden = false;
export const hideMoney = (on) => { hidden = on; };
export const cover = (text) => (hidden ? String(text).replace(/([₱$€£¥])\s?[\d,]+(\.\d+)?/g, '$1••••') : text);

export function money(centavos) {
  if (hidden) return `${symbol()}••••`;
  const size = Math.abs(centavos);
  const text = (size % 100 ? formats.exact : formats.whole).format(size / 100);
  return centavos < 0 ? `−${text}` : text;
}
export const symbol = () => formats.whole.formatToParts(0).find((part) => part.type === 'currency').value;

const MOST = 100_000_000_00; // the server's limit, in centavos

/** "1,250.50" -> 125050. Works on the text itself, so there are no rounding errors. NaN when it isn't an amount. */
export function parseMoney(value) {
  const text = String(value).replace(/[^\d.,-]/g, '');
  const match = /^(\d{1,3}(?:,\d{3})+|\d*)(?:\.(\d{0,2}))?$/.exec(text);
  if (!match || !/\d/.test(text)) return NaN;
  const whole = match[1].replace(/,/g, '');
  return whole.length > 9 ? NaN : Number(whole) * 100 + Number((match[2] ?? '').padEnd(2, '0'));
}
/** What is wrong with a typed amount, in words that say how to fix it, or ''. */
export function amountProblem(value, zero = false) {
  const text = String(value).trim();
  if (text.includes('-')) return 'Amount cannot be negative.';
  if (/^[\d,]*\.\d{3,}$/.test(text)) return 'Use up to 2 decimal places, such as 1,250.50.';
  if (text.replace(/\D/g, '').length > 11 && !/[.].*[.]/.test(text)) return `Amount must not exceed ${money(MOST)}.`;
  const amount = parseMoney(text);
  if (Number.isNaN(amount)) return /^\d{10,}$/.test(text) ? `Amount must not exceed ${money(MOST)}.` : 'Enter a valid amount, such as 1,250.50.';
  if (amount > MOST) return `Amount must not exceed ${money(MOST)}.`;
  return amount === 0 && !zero ? 'Amount must be greater than 0.' : '';
}
export const moneyInput = (centavos) => (centavos == null ? '' : (centavos / 100).toFixed(centavos % 100 ? 2 : 0));

const date = (options) => {
  const formatter = new Intl.DateTimeFormat('en-PH', { ...options, timeZone: 'UTC' });
  return (value) => formatter.format(new Date(`${value}T00:00:00Z`));
};
const dayMonth = date({ month: 'short', day: 'numeric' });
const monthYear = date({ month: 'long', year: 'numeric' });
export const shortDate = (value, monthOnly = false) => (monthOnly ? monthYear(value) : dayMonth(value));
export const fullDate = date({ month: 'short', day: 'numeric', year: 'numeric' });
export const longDate = date({ weekday: 'long', month: 'long', day: 'numeric' });

export function dueIn(days, value) {
  if (days < -1) return `${-days} days overdue`;
  if (days === -1) return '1 day overdue';
  if (days === 0) return 'Due today';
  if (days === 1) return 'Due tomorrow';
  return days <= 6 ? `Due in ${days} days` : `Due ${dayMonth(value)}`;
}
