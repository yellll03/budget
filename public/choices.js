// The options in the dropdowns, and the fields built from them.
import { nextPayday, payDaysOf, readDays } from './dates.js';
import { money, parseMoney, shortDate } from './format.js';
import { PAYS_A_MONTH } from './money.js';

export const OTHER = 'Other';
export const INCOME_SOURCES = ['Salary', 'Allowance', 'Freelance Work', 'Business Income', 'Commission', 'Remittance', 'Scholarship or Stipend', 'Pension'];
export const BILL_GROUPS = [
  ['Household', ['Rent', 'Electricity', 'Water', 'Internet', 'Mobile Plan or Load', 'Meal Plan']],
  ['Financial', ['Loan Payment', 'Credit Card', 'Insurance', 'Family Support', 'Tuition Fee']],
  ['Subscriptions', ['Netflix', 'Spotify', 'YouTube Premium', 'Cloud Storage', 'Gym Membership']],
];
const SUBSCRIPTIONS = new Set(BILL_GROUPS[2][1]);
export const billKind = (name) => (SUBSCRIPTIONS.has(name) ? 'subscription' : 'bill');
export const GOAL_TYPES = ['Emergency Fund', 'Health and Medical', 'Travel', 'Education', 'Gadget', 'Home', 'Vehicle', 'Special Occasion', 'Retirement'];

const pairs = (list) => [...list, OTHER].map((name) => [name, name]);
/** Splits a saved name back into "picked from the list" and "typed by the person". */
const split = (name, list) => (!name ? {} : list.includes(name) ? { picked: name } : { picked: OTHER, custom: name });

/** A dropdown, plus a box to type a name when Other is chosen. */
export const pick = (label, customLabel, list) => [
  { name: 'picked', label, kind: 'select', required: true, placeholder: `Select ${/^[aeiou]/i.test(label) ? 'an' : 'a'} ${label.toLowerCase()}`, options: pairs(list) },
  { name: 'custom', label: customLabel, required: true, max: 60, show: (v) => v.picked === OTHER },
];
export const picked = (name, list) => split(name, list);
export const nameOf = ({ picked: choice, custom, ...rest }) => ({ ...rest, name: choice === OTHER ? custom : choice });

/** Goals always have an optional name, so "Travel" can become "Siargao with friends". */
export const goalFields = [
  { name: 'picked', label: 'Goal Type', kind: 'select', required: true, placeholder: 'Select a goal type', options: pairs(GOAL_TYPES) },
  { name: 'custom', label: 'Goal Name', max: 60, hint: 'Give it your own name, such as “Siargao Trip”.', show: (v) => v.picked !== OTHER },
  { name: 'custom_required', label: 'Goal Name', max: 60, required: true, show: (v) => v.picked === OTHER },
];
export const goalName = ({ picked: choice, custom, custom_required: typed, ...rest }) => ({ ...rest, name: (choice === OTHER ? typed : custom?.trim() || choice) });

// ---------- When pay comes ----------

export const payAmount = { name: 'amount', label: 'Take-Home Pay Each Time', kind: 'money', required: true, hint: 'What really arrives, after tax, SSS, PhilHealth and Pag-IBIG.' };

const PAIRS = [['15,30', '15 and 30'], ['15,31', '15 and last day'], ['10,25', '10 and 25'], ['5,20', '5 and 20'], ['1,16', '1 and 16'], ['other', 'Other days']];
const MONTH_DAYS = [...Array.from({ length: 30 }, (_, i) => [String(i + 1), String(i + 1)]), ['31', 'Last day']];
const dayName = (day) => (day === 31 ? 'last day' : String(day));
export const FREQUENCY = [['semimonthly', 'Twice a month'], ['monthly', 'Monthly'], ['weekly', 'Weekly'], ['irregular', 'Irregular']];

const daysIn = (v) => (v.repeats === 'monthly' ? String(v.day) : v.repeats !== 'semimonthly' ? null : v.pair !== 'other' ? v.pair : [Number(v.first_day), Number(v.second_day)].sort((a, b) => a - b).join(','));
/** "15 and 30", or "" for income that doesn't follow days of the month. */
export const payDaysText = (source) => (payDaysOf(source) ?? []).map(dayName).join(' and ');

/** The two-days-a-month choice. The budget cycle asks the same thing. */
export const pairFields = (show) => [
  { name: 'pair', label: 'Paydays', kind: 'select', quiet: true, options: PAIRS, show },
  { name: 'first_day', label: 'First Payday', kind: 'select', quiet: true, half: true, options: MONTH_DAYS, show: (v) => show(v) && v.pair === 'other' },
  { name: 'second_day', label: 'Second Payday', kind: 'select', quiet: true, half: true, options: MONTH_DAYS, show: (v) => show(v) && v.pair === 'other',
    check: (value, v) => (value === v.first_day ? 'Choose a different day from the first one.' : '') },
];
export function pairStart(days) {
  const text = days?.join(',') ?? '15,30';
  return { pair: PAIRS.some(([pair]) => pair === text) ? text : 'other', first_day: String(days?.[0] ?? 15), second_day: String(days?.[1] ?? 30) };
}
export const pairOf = daysIn;

/** Everything about when income comes, and whether Montra adds it by itself. */
export const payFields = (today) => {
  const next = (v) => {
    const days = daysIn(v);
    return days && readDays(days, v.repeats === 'monthly' ? 1 : 2) ? `Next payday: ${shortDate(nextPayday({ repeats: v.repeats, pay_days: days, early: Number(v.early) }, today))}.` : '';
  };
  /** Said out loud, because a monthly salary typed as twice-a-month pay would count double. */
  const aMonth = (v) => { const amount = parseMoney(v.amount ?? ''); return PAYS_A_MONTH[v.repeats] && v.repeats !== 'monthly' && amount > 0 ? `That is about ${money(Math.round((amount * PAYS_A_MONTH[v.repeats]) / 100) * 100)} a month.` : ''; };
  const byDay = (v) => v.repeats === 'semimonthly' || v.repeats === 'monthly';
  return [
    { name: 'repeats', label: 'Frequency', kind: 'select', quiet: true, options: FREQUENCY, note: aMonth },
    ...pairFields((v) => v.repeats === 'semimonthly'),
    { name: 'day', label: 'Payday', kind: 'select', quiet: true, options: MONTH_DAYS, show: (v) => v.repeats === 'monthly' },
    { name: 'next_date', label: 'Next Payment Date', kind: 'date', required: true, show: (v) => v.repeats === 'weekly' },
    { name: 'early', label: 'When Payday Is on a Weekend', kind: 'select', numeric: true, quiet: true, options: [[0, 'I am paid on that day'], [1, 'I am paid the Friday before']], show: byDay, note: next },
    { name: 'auto', label: 'Add it to my balance on payday', kind: 'checkbox', hint: 'You can still say it has not come yet, or change the amount.', show: (v) => v.repeats !== 'irregular' },
  ];
};
/** What the form starts with, for a new income or one that is being changed. */
export function payStart(source) {
  if (!source?.repeats) return { repeats: 'semimonthly', day: '30', early: 0, auto: true, ...pairStart(), ...source };
  const days = payDaysOf(source);
  return { ...source, ...pairStart(source.repeats === 'semimonthly' ? days : null), day: String(source.repeats === 'monthly' ? days[0] : 30), auto: Boolean(source.auto) };
}
/** What the form holds, in the words the server uses. */
export function payReady({ pair, first_day, second_day, day, ...v }, today) {
  const days = daysIn({ ...v, pair, first_day, second_day, day });
  const early = Number(v.early ?? 0);
  return { ...v, early, auto: Boolean(v.auto), pay_days: days, next_date: days ? nextPayday({ repeats: v.repeats, pay_days: days, early }, today) : v.next_date ?? null };
}
/** The budget cycle that starts again on each payday. */
export const cycleFor = (income) => (!income ? {} : { cycle_type: income.repeats, ...(income.pay_days ? { pay_days: income.pay_days } : {}) });
