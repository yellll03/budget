// Checks that need the person's own records. The first group stops a save (the server repeats those);
// the second group only warns, because the person may well mean it.
import { daysBetween } from './dates.js';
import { money, parseMoney, shortDate } from './format.js';

const same = (a, b) => a.trim().toLowerCase() === b.trim().toLowerCase();

/** True until the person has told Montra how much they have, or recorded any income. Nothing can be "too much" yet. */
export const balanceUnknown = (state) => !state.settings.opening_cash && !state.moves.length && !state.transactions.some((t) => t.type === 'income');

/** The line that explains money kept for a coming payday that can't cover its own bills. */
export const carried = (view) => (view.carry > 0 ? [['bills', 'Kept for next payday’s bills', -view.carry]] : []);

// ---------- Stops the save ----------

/** For things that already happened: spending, income received, payments made. */
export const notFuture = (today, hint = '') => (value) => (value > today ? `Date cannot be in the future.${hint && ` ${hint}`}` : '');
export const mustBeFuture = (today, unchanged) => (value) => (value <= today && value !== unchanged ? 'Target date must be in the future.' : '');

/** Why money can't come from this account (or from money outside the accounts, when there is none chosen), or ''. */
export function sourceProblem(view, id, amount) {
  const everyday = view.accounts.filter((a) => a.use === 'everyday');
  const account = everyday.find((a) => a.id === Number(id));
  if (account) return amount > account.balance ? `${account.name} only has ${money(Math.max(0, account.balance))}.${everyday.length > 1 ? ' Choose another account or a smaller amount.' : ''}` : '';
  return everyday.length && amount > view.loose ? `Only ${money(Math.max(0, view.loose))} is outside your accounts. Choose the account it comes from.` : '';
}
/** Where money for savings should come from: the fullest account, or money outside them when only that is enough. */
export function sourceFor(view, amount = 0) {
  const [fullest] = view.accounts.filter((a) => a.use === 'everyday').sort((a, b) => b.balance - a.balance);
  return !fullest || (fullest.balance < amount && view.loose >= amount) ? null : fullest.id;
}

export function savingProblem(goal, view, direction) {
  const { cash } = view;
  return (value, values = {}) => {
    const amount = parseMoney(value);
    if (direction === 'out') return amount > goal.saved ? `Amount must not exceed your savings of ${money(goal.saved)}.` : '';
    if (amount > goal.left) return `This goal only needs ${money(goal.left)} more.`;
    if (amount > cash) return `Amount must not exceed your current balance of ${money(Math.max(0, cash))}.`;
    return sourceProblem(view, values.account_id, amount);
  };
}

// ---------- Warns, and still allows it ----------

/** Four fifths of a budget is used: early enough to slow down. */
export const nearLimit = (spent, plan) => plan > 0 && spent <= plan && spent >= plan * 0.8;

/** The most useful thing to know before saving this transaction, or ''. `before` is the saved version when editing. */
export function transactionWarning(state, view, values, before) {
  const amount = parseMoney(values.amount ?? '');
  if (!(amount > 0)) return '';
  const type = values.type ?? before?.type ?? 'expense';
  const category = values.category_id ? Number(values.category_id) : null;
  const twin = state.transactions.find((t) => t.id !== before?.id && !t.bill_due && t.type === type && t.amount === amount
    && t.date === values.date && (type === 'income' || (t.category_id ?? null) === category));
  if (twin) return `You already recorded ${money(amount)} on ${shortDate(values.date)}. Save this only if it is a separate transaction.`;
  const added = type === 'income' && !before && state.transactions.find((t) => t.auto_on && Math.abs(daysBetween(t.date, values.date || state.today)) <= 4);
  if (added) return `Montra already added ${money(added.amount)} for your ${added.note} on ${shortDate(added.date)}. Save this only if it is other money.`;
  if (type !== 'expense') return '';

  if (balanceUnknown(state)) return '';
  const back = before?.type === 'expense' ? before.amount : 0; // editing gives the old amount back first
  const account = view.accounts.find((a) => a.id === Number(values.account_id));
  const room = account && before?.account_id === account.id ? back : 0;
  const credit = account?.use === 'credit';
  if (credit && account.available != null && amount > account.available + room) return `This is ${money(amount - account.available - room)} over the credit limit of ${account.name}.`;
  if (account && !credit && amount <= view.cash + back && amount > account.balance + room) return `${account.name} only has ${money(Math.max(0, account.balance + room))}. Check the account, or record a transfer first.`;
  if (!credit && amount > view.cash + back) return `This is more than your current balance of ${money(Math.max(0, view.cash + back))}. Check the amount, or update your balance.`;
  if (amount > view.safe + back) return `This uses ${money(Math.min(amount, amount - view.safe - back))} set aside for your bills${view.owed > 0 ? ', cards' : ''} and savings.`;
  const plan = view.categories.find((c) => c.id === category);
  if (plan?.cycle_plan && values.date >= view.cycle.start && values.date <= view.cycle.end) {
    const left = plan.left + (before?.category_id === category ? back : 0);
    if (amount > left) return `This puts ${plan.name} ${money(amount - left)} over its budget.`;
    if (amount < left && nearLimit(plan.spent + amount - (before?.category_id === category ? back : 0), plan.cycle_plan)) return `This leaves ${money(left - amount)} of your ${plan.name} budget until ${shortDate(view.cycle.end)}.`;
  }
  return '';
}

/** For paying a bill: the record is allowed, because it may really have happened, but the gap is pointed out. */
export function payingWarning(view, id, amount) {
  const account = view.accounts.find((a) => a.id === Number(id));
  if (account?.use === 'credit') return account.available != null && amount > account.available ? `This is ${money(amount - account.available)} over the credit limit of ${account.name}.` : '';
  if (amount > view.cash) return `This is more than your current balance of ${money(Math.max(0, view.cash))}. Check it, or update your balance.`;
  const short = sourceProblem(view, id, amount);
  return short && `${short.split('. ')[0].replace(/\.$/, '')}. Check the account, or record a transfer first.`;
}

export function savingWarning(goal, view, value) {
  const amount = parseMoney(value ?? '');
  const free = Math.max(0, view.safe + goal.still_to_save);
  return amount > free && amount <= view.cash ? `This uses ${money(amount - free)} set aside for your bills and other goals.` : '';
}

export const duplicateName = (list, kind, id) => (value) =>
  (list.some((item) => item.id !== id && same(item.name, String(value))) ? `You already have ${kind} called ${value.trim()}.` : '');

export const pastDue = (today) => (value) => (value && value < today ? 'This date has passed, so the bill will show as overdue.' : '');

/** Custom and irregular cycles don't repeat by themselves, so someone has to start the next one. */
export const cycleEnded = (state, view) => ['custom', 'irregular'].includes(view.cycle.type) && view.cycle.end < state.today;

/** Where a goal's money goes when the goal is deleted. Only the plan is removed: savings stay in their account. */
export function afterDeleting(view, goal) {
  if (!(goal.saved > 0)) return '';
  const place = view.accounts.find((a) => a.id === goal.account_id);
  return place ? ` The ${money(goal.saved)} saved stays in ${place.name}, no longer for a goal. To spend it, transfer it to an everyday account.`
    : ` The ${money(goal.saved)} saved returns to your balance to spend.`;
}
