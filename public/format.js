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

export function money(centavos) {
  const size = Math.abs(centavos);
  const text = (size % 100 ? formats.exact : formats.whole).format(size / 100);
  return centavos < 0 ? `−${text}` : text;
}
export const symbol = () => formats.whole.formatToParts(0).find((part) => part.type === 'currency').value;

/** "1,250.50" -> 125050. Works on the text itself, so there are no rounding errors. */
export function parseMoney(value) {
  const match = /^(\d{1,9})(?:\.(\d{1,2}))?$/.exec(String(value).replace(/[^\d.]/g, ''));
  return match ? Number(match[1]) * 100 + Number((match[2] ?? '').padEnd(2, '0')) : NaN;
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
