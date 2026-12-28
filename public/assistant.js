// Montra's assistant. It follows the written rules below; no AI service is connected.
// It reads figures from money.js and explains them. It never changes anything:
// each suggestion carries an `action`, which runs only when the person confirms it.

import { addDays, addMonths, daysBetween, startOfWeek } from './dates.js';
import { amountDue, obligations, paidTowards, purchase } from './money.js';
import { money, shortDate, symbol } from './format.js';
import { balanceUnknown, nearLimit } from './checks.js';
import { mainIncome } from './autoplan.js';
import { FOOD, TRAVEL, amountsIn, categoriesFor, clauses, findAccount, findBills, findGoals, guessCategory, isNo, isQuestion, lastCycle, noteOf, otherCurrency, plain, readAmount, readDay, readDue, readPayments, readPeriod, saysPaid, saysReceived, saysSpent, thisCycle, topicOf, withoutTime } from './understand.js';

export { readAmount };

const sum = (list, pick) => list.reduce((total, item) => total + pick(item), 0);
const down = (amount, step = 1000) => Math.floor(amount / step) * step; // to ₱10
const RIDE = /ride|grab|taxi|angkas|joyride|cab/i;

export const allowed = (state, topic) => state.settings.preferences.use?.[topic] !== false;

const spentIn = (state, period, categoryId) => state.transactions.filter((t) =>
  t.type === 'expense' && !t.bill_due && t.category_id === categoryId && t.date >= period.start && t.date <= period.end);

// ---------- Suggestions ----------

function overPlan(state, view) {
  if (!allowed(state, 'history')) return null;
  const period = lastCycle(state);
  const past = view.categories.filter((c) => c.cycle_plan > 0).map((c) => {
    const entries = spentIn(state, period, c.id);
    return { ...c, entries, before: sum(entries, (t) => t.amount) };
  });
  const over = past.filter((c) => c.before > c.cycle_plan).sort((a, b) => (b.before - b.cycle_plan) - (a.before - a.cycle_plan))[0];
  if (!over) return null;
  const gap = over.before - over.cycle_plan;
  const donor = past.filter((c) => c.id !== over.id && c.before > 0 && c.cycle_plan - c.before >= 5000)
    .sort((a, b) => (b.cycle_plan - b.before) - (a.cycle_plan - a.before))[0];
  const move = donor && donor.plan_every === over.plan_every ? down(Math.min(gap, donor.cycle_plan - donor.before)) : 0;
  const count = over.entries.length;
  const each = Math.round(over.before / count);
  const name = over.name;
  const food = FOOD.test(name);
  const meals = food && allowed(state, 'lifestyle') && state.settings.preferences.meals;

  let body = `Last cycle this came to ${money(over.before)}. This cycle’s plan is ${money(over.cycle_plan)}, so it may feel tight.`;
  if (meals) body += ` Your meal plan already covers ${meals.toLowerCase()}, so keeping orders for other times would cost you the least comfort.`;
  if (move) body += ` You could add ${money(move)} from ${donor.name}, where you had room to spare.`;
  return {
    brief: `You spent ${money(over.before)} last cycle. This cycle’s budget is ${money(over.cycle_plan)}.`,
    id: 'over-plan', topic: food ? 'Food' : name, title: `${name} went over budget last cycle`, body,
    facts: [
      ['Last cycle', `${money(over.before)} over ${count} ${count === 1 ? 'purchase' : 'purchases'}`],
      ['Average each', money(each)],
      [move ? `Plan with ${money(move)} added` : 'This cycle’s plan', `${money(over.cycle_plan + move)}, about ${Math.max(1, Math.round((over.cycle_plan + move) / each))} purchases`],
    ],
    action: move ? {
      type: 'plans', label: 'Review Changes',
      categories: [{ id: over.id, name, from: over.plan, plan: over.plan + move }, { id: donor.id, name: donor.name, from: donor.plan, plan: donor.plan - move }], goals: [],
    } : { type: 'category', label: 'Edit Budget', id: over.id },
  };
}

function commute(state, view) {
  if (!allowed(state, 'history')) return null;
  const category = view.categories.find((c) => TRAVEL.test(c.name));
  if (!category) return null;
  const rides = spentIn(state, lastCycle(state), category.id).filter((t) => RIDE.test(t.note));
  if (rides.length < 4) return null;
  const total = sum(rides, (t) => t.amount);
  const fare = Math.round(total / rides.length);
  const p = allowed(state, 'lifestyle') ? state.settings.preferences : {};
  if (!p.commute_fare) {
    return {
      brief: `They came to ${money(total)}.`,
      id: 'commute', topic: 'Transportation', title: `${rides.length} booked rides last cycle`,
      body: `They came to ${money(total)}. Tell me the fare and travel time of another way home, and I can compare them properly instead of guessing.`,
      facts: [['Average ride', money(fare)]], action: { type: 'lifestyle', label: 'Add Details' },
    };
  }
  const late = Math.min(p.late_trips ?? Math.ceil(rides.length / 2), rides.length);
  const other = rides.length - late;
  const mixed = late * fare + other * p.commute_fare;
  const extra = (p.commute_minutes ?? 0) - (p.ride_minutes ?? 0);
  return {
    brief: `Mixing booked rides with your other option could free up ${money(total - mixed)}.`,
    id: 'commute', topic: 'Transportation', title: 'Save on some trips home',
    body: `Booking a ride is worth it when it’s late or you’re tired. Keeping your ${late} late trips as rides and taking the ${p.commute_name || 'other option'} for the other ${other} would free up ${money(total - mixed)}${extra > 0 ? `, for about ${extra} more minutes on those trips` : ''}. If the rides are what make the week manageable, keeping them all is a fair choice too.`,
    facts: [
      [`All ${rides.length} by ride`, money(total)],
      [`${late} rides, ${other} by ${p.commute_name || 'other option'}`, money(mixed)],
    ],
    action: null,
  };
}

function lateGoal(state, view) {
  if (!allowed(state, 'goals')) return null;
  const goal = view.goals.find((g) => g.late && g.suggested);
  if (!goal) return null;
  return {
    brief: `Saving ${money(goal.suggested)} a month would keep it on schedule.`,
    id: `goal-${goal.id}`, topic: 'Savings', title: `${goal.name} is behind schedule`,
    body: `At ${money(goal.plan)} a month you’d reach it in ${shortDate(goal.finish, true)}. You can move the date, or save ${money(goal.suggested)} a month to make it on time. Either is fine.`,
    facts: [['Still to save', money(goal.left)], ['To be on time', `${money(goal.suggested)} a month`]],
    action: { type: 'goal', label: 'Edit Goal', id: goal.id },
  };
}

const kept = (view) => (view.carry > 0 ? [['Kept for next payday’s bills', money(view.carry)]] : []);
const onCards = (view) => (view.owed > 0 ? [['Owed on credit cards', money(view.owed)]] : []);

function shortfall(state, view) {
  if (view.safe >= 0 || balanceUnknown(state)) return null;
  return {
    brief: `${view.owed > 0 ? 'Bills, cards and planned savings' : 'Bills and planned savings'} need ${money(-view.safe)} more than your balance.`,
    id: 'short', topic: 'Alert', title: 'Your balance won’t cover everything planned',
    body: `This looks ahead to ${shortDate(view.until)}. Saving a little less this cycle or asking to move a due date are both reasonable ways to close the gap.`,
    facts: [['Cash now', money(view.cash)], ['Bills to pay', money(view.reserved)], ...kept(view), ['Planned savings', money(view.to_save)], ...onCards(view)],
    action: { type: 'go', label: 'View Bills', to: 'budget', tab: 'bills' },
  };
}

function noPlan(state, view) {
  if (view.everyday_plan > 0 || view.safe <= 0) return null;
  return {
    brief: 'Give one or two categories a limit, such as food or transportation.',
    id: 'plan', topic: 'Budget', title: 'Set your first category budget',
    body: 'Give one or two categories an amount, such as food or transport. You don’t need to plan every peso.',
    facts: [], action: mainIncome(state) ? { type: 'autoplan', label: 'Plan It for Me' } : { type: 'go', label: 'Set Budget', to: 'budget', tab: 'plan' },
  };
}

export const suggestions = (state, view) =>
  [shortfall, noPlan, overPlan, commute, lateGoal].map((rule) => rule(state, view)).filter(Boolean);

// ---------- Saving more this month ----------

/** Trims everyday plans by the same share, and never by more than a fifth. */
export function savePlan(state, view, target) {
  const planned = sum(view.goals, (g) => Math.max(g.put_in, g.planned));
  const need = target - planned;
  const goal = view.goals.filter((g) => g.left > 0).find((g, i, open) => g.left >= need || i === open.length - 1);
  const base = {
    id: 'save', topic: 'Savings',
    facts: [['You asked to save', money(target)], ['Already planned', money(planned)]],
  };
  if (!goal) return { ...base, title: 'Pick what you’re saving for', body: 'Add a goal first, so the money has somewhere protected to go.', action: { type: 'new-goal', label: 'Add Goal' } };
  if (need <= 0) return { ...base, title: 'You’re already on course', body: `Your goals add up to ${money(planned)} this cycle, which covers it.`, action: null };
  const spare = Math.max(0, view.unplanned);
  const cuts = [];
  let missing = Math.max(0, need - spare);
  const flexible = view.categories.filter((c) => c.left > 0 && !/vitamin|health|medic|rent/i.test(c.name));
  const pool = sum(flexible, (c) => c.left);
  const rate = pool ? missing / pool : 1;
  const comfortable = rate <= 0.2;
  const share = Math.min(rate, 0.2);
  let wanted = comfortable ? missing : down(pool * 0.2);
  for (const c of [...flexible].sort((a, b) => b.left - a.left)) {
    const cut = Math.min(wanted, Math.ceil((c.left * share) / 1000) * 1000, c.left);
    if (cut > 0) cuts.push({ id: c.id, name: c.name, from: c.plan, plan: Math.max(0, c.plan - Math.round(cut * (c.plan / c.cycle_plan))), cut });
    wanted -= cut;
  }
  const reach = planned + Math.min(need, spare) + sum(cuts, (c) => c.cut);
  const facts = [...base.facts, ...cuts.map((c) => [c.name, `${money(c.cut)} less`])];
  if (spare) facts.splice(2, 0, ['From money with no plan', money(Math.min(need, spare))]);
  return {
    ...base, facts,
    title: comfortable ? `You can reach ${money(target)}` : `${money(reach)} is a more comfortable target`,
    body: comfortable
      ? `Taking about ${Math.round(share * 100)}% from each flexible category gets you there. Nothing is cut out completely.`
      : `Reaching ${money(target)} would take more than a fifth of your everyday money. Stopping at ${money(reach)} keeps some breathing room.`,
    action: {
      type: 'plans', label: 'Review Changes', categories: cuts,
      goals: [{ id: goal.id, name: goal.name, from: goal.plan, plan: (goal.plan ?? 0) + Math.round((reach - planned) * ({ weekly: 52 / 12, semimonthly: 2 }[view.cycle.type] ?? 1)) }],
    },
  };
}

// ---------- Answers ----------

const say = (text, extra = {}) => ({ text, facts: [], action: null, ...extra });
export const fromSuggestion = (item) => say(`${item.title}. ${item.body}`, { facts: item.facts, action: item.action });

/** Things to try, with amounts that make sense in the person's currency. */
export function examples(code) {
  const [spent, price, saving] = { PHP: [250, 7000, 5000], JPY: [800, 15000, 10000] }[code] ?? [5, 120, 100];
  const write = (amount) => `${symbol()}${amount.toLocaleString('en-PH')}`;
  return [`I spent ${write(spent)} on food today`, `Can I afford a ${write(price)} purchase?`, `Help me save ${write(saving)} this month`, 'What bills are coming up?'];
}
const NAMES = { PHP: 'pesos', USD: 'US dollars', EUR: 'euros', GBP: 'pounds', JPY: 'yen', SGD: 'Singapore dollars', AUD: 'Australian dollars', CAD: 'Canadian dollars' };
const ASK_NEXT = ['How much can I spend?', 'How much did I spend this month?', 'What bills are coming up?', 'When is my next payday?'];
const count = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
const closed = (what) => say(`I’m not allowed to look at your ${what} right now. You can change that under “Data Access”.`);
const noBalance = () => say('I don’t know your balance yet, so I can’t work that out. Enter how much you have now and I’ll take it from there.', { action: { type: 'open', label: 'Update Balance', sheet: 'cash' } });

/** What is wrong with the number that was typed. Nothing is drafted from an amount that isn't certain. */
const WRONG = {
  zero: 'The amount has to be more than 0.', negative: 'The amount can’t be negative. Leave out the minus sign.', large: 'That amount is too large to record. The most is 100,000,000.',
  form: 'I can’t read that amount. Write it like 1,250.50.', decimals: 'An amount can have up to 2 decimal places, such as 1,250.50.',
};

/** An amount as it is typed, for a suggestion that is sent when tapped. It is never hidden, or it could not be read back. */
const written = (amount) => `${symbol()}${(amount / 100).toFixed(amount % 100 ? 2 : 0)}`;

/** The rows under a draft. Worked out from the draft itself, so choosing another category changes them. */
export const draftFacts = (state, draft) => (draft.type === 'income'
  ? [['Income', money(draft.amount)], ['From', draft.note || 'Income'], ['Date', shortDate(draft.date)]]
  : [['Expense', money(draft.amount)], ...(draft.note ? [['For', draft.note]] : []), ['Category', state.categories.find((c) => c.id === draft.category_id)?.name ?? 'Not chosen'], ['Date', shortDate(draft.date)]]);

const drafted = (state, draft, text, extra = {}) => say(text, { facts: draftFacts(state, draft), action: { type: 'transaction', label: draft.type === 'income' ? 'Add Income' : 'Add Expense', unsure: draft.type === 'expense' && draft.category_id == null, draft }, ...extra });

/** A draft again after the person changed something in it. */
export const redraft = (state, draft) => drafted(state, draft, draft.type === 'expense' && draft.category_id == null ? 'Which category does this belong to?' : 'Is this right?');

/** A day that can't be used, said in words. Otherwise null. */
function dayProblem(day, text) {
  if (day.wrong) return say('That date doesn’t exist. Which day was it?', { ask: text });
  if (day.vague) return say('Which day was it? For example, “last Friday” or “Jan 10”.', { ask: text });
  return null;
}

function expense(said, state, view, shared = {}) {
  const { today } = state;
  const day = readDay(said, today);
  const date = day.given ? day.date : shared.date ?? today;
  const account = findAccount(said, view.accounts) ?? shared.account;
  const amount = readAmount(said, today);
  const note = noteOf(said, today, account);
  const category = guessCategory(said, state, date, note);
  const draft = { type: 'expense', amount, date, note: note || category?.name || '', category_id: category?.id ?? null, ...(account && account.use !== 'savings' ? { account_id: account.id } : {}) };
  const saved = account?.use === 'savings' ? ` ${account.name} is a savings account, so this uses your everyday money. Transfer from it first if that’s where the money came from.` : '';
  return drafted(state, draft, `${category ? 'Is this right? You can edit it before saving.' : 'Which category does this belong to?'}${saved}`);
}

/** Pay that is expected now is recorded against its source, so the next payday moves on and nothing is counted twice. */
function income(said, state, view, amount) {
  const { today } = state;
  const day = readDay(said, today);
  const pay = /\b(?:salary|sahod|sumahod|sweldo|sumweldo|got paid|payday)\b/.test(said);
  const due = (s) => s.next_date && s.next_date <= addDays(today, 4);
  const named = state.income.find((s) => said.includes(plain(s.name)));
  const source = [named, pay && mainIncome(state)].find((s) => s && due(s));
  const account = findAccount(said, view.accounts.filter((a) => a.use === 'everyday'));
  if (source && (amount == null || day.date >= addDays(today, -7))) {
    return say(amount && amount !== source.amount ? `${source.name} is usually ${money(source.amount)}. Record ${money(amount)} this time?` : `Record your ${source.name}?`, {
      facts: [['Income', money(amount ?? source.amount)], ['From', source.name], ['Date', shortDate(day.date)]],
      action: { type: 'receive', label: 'Record Income', id: source.id, name: source.name, amount: amount ?? source.amount, date: day.date, due: source.next_date, account_id: account?.id ?? source.account_id ?? undefined },
    });
  }
  if (amount == null) return say('How much did you receive?', { ask: said });
  const kind = [[/refund/, 'Refund'], [/cashback/, 'Cashback'], [/bonus/, 'Bonus'], [/13th month/, '13th month pay'], [/allowance|\bbaon\b/, 'Allowance']].find(([words]) => words.test(said))?.[1];
  const draft = { type: 'income', amount, date: day.date, note: kind ?? (pay ? 'Salary' : 'Income'), category_id: null, ...(account ? { account_id: account.id } : {}) };
  return drafted(state, draft, 'Shall I add this as income?');
}

function payment(said, state, view, bill) {
  if (!allowed(state, 'bills')) return closed('bills');
  const day = readDay(said, state.today);
  const typed = amountsIn(said, state.today)[0];
  if (typed?.problem) return say(WRONG[typed.problem]);
  const amount = typed?.value;
  const left = amountDue(bill) - paidTowards(state, bill);
  const due = view.due.find((d) => d.bill.id === bill.id && d.current);
  if (!due) {
    return say(`${bill.name} has nothing left to pay this cycle. Its next due date is ${shortDate(bill.due_date)}.`, { action: { type: 'open', label: 'Pay It Early', sheet: 'pay', id: bill.id, find: 'bill' } });
  }
  if (amount > left) {
    return say(`Only ${money(left)} is left on ${bill.name}, so I can’t record ${money(amount)}. If the bill is higher this time, change its amount first.`, { facts: [['Bill', bill.name], ['Left to pay', money(left)], ['You said', money(amount)]], action: { type: 'open', label: 'Edit Bill', sheet: 'bill', id: bill.id, find: 'bill' } });
  }
  const account = findAccount(said, view.accounts.filter((a) => a.use !== 'savings' && !plain(bill.name).includes(plain(a.name))));
  const pay = amount ?? left;
  return say(pay < left ? `I’ll record that as a part payment, with ${money(left - pay)} left to pay. Is this right?` : 'Is this right? I’ll record it only if you confirm.', {
    facts: [['Bill', bill.name], ['Amount', money(pay)], ['Paid on', shortDate(day.date)]],
    action: { type: 'pay', label: 'Record Payment', id: bill.id, name: bill.name, amount: pay, date: day.date, due: bill.due_date, ...(account ? { account_id: account.id } : {}) },
  });
}

// ---------- Questions about the records ----------

const listNames = (names) => (names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`);
const ASKING = /\b(?:how|much|did|do|does|have|has|been|i|we|my|me|on|in|for|at|the|a|an|to|so|far|is|was|were|total|money|all|spend|spent|spending|pay|paid|buy|bought|use|used|using|what|which|where|about|and|show|tell|give|list|of|this|last|expenses?|magkano|ang|ng|sa|na|ba|ko|ako|po|yung|nagastos|nagasta|gastos|ginastos|gumastos|kong|ngayong|noong|nung|paano|naman|month|week|cycle|year|today|yesterday|kahapon|ngayon|using|from|with)\b/g;

/** Spending added up over a time, for a category, an account, or whatever was written in the description. */
function spending(said, state, view, before) {
  if (!allowed(state, 'history')) return closed('spending history');
  const period = readPeriod(said, state) ?? before?.period ?? { ...thisCycle(state), end: state.today };
  const account = findAccount(said, view.accounts) ?? null;
  const rest = withoutTime(said).replace(ASKING, ' ');
  const found = topicOf(rest) || state.categories.some((c) => said.includes(plain(c.name))) ? categoriesFor(rest, state.categories) : categoriesFor(rest, state.categories).filter((c) => rest.includes(plain(c.name).split(' ')[0]));
  const inside = state.transactions.filter((t) => t.type === 'expense' && t.date >= period.start && t.date <= period.end && (!account || t.account_id === account.id));
  // "grab" or "jollibee" is one kind of thing inside a category, so the descriptions are searched first.
  const word = rest.replace(readDay(rest, state.today).given ? /\d+/g : /$^/, ' ').split(/[^a-z0-9]+/).filter((w) => w.length > 3 && !(account && plain(account.name).includes(w)));
  const inNames = state.categories.flatMap((c) => plain(c.name).split(/[^a-z0-9]+/));
  const general = word.every((w) => inNames.includes(w)) || /\b(?:food|pagkain|transpo\w*|commute|pamasahe|school|load|groceries|clothes|health|fun|bills?|bayarin)\b/.test(rest);
  const matching = !general && word.length ? inside.filter((t) => !t.bill_due && word.every((w) => plain(t.note).includes(w.replace(/s$/, '')))) : [];
  const chosen = matching.length ? [] : found.length ? found : before && !readPeriodOnly(said, state) ? [] : before?.ids ? state.categories.filter((c) => before.ids.includes(c.id)) : [];
  const everyday = inside.filter((t) => !t.bill_due);
  const list = matching.length ? matching : chosen.length ? everyday.filter((t) => chosen.some((c) => c.id === t.category_id)) : everyday;
  const total = sum(list, (t) => t.amount);
  const about = matching.length ? ` on ${word.join(' ')}` : chosen.length ? ` on ${listNames(chosen.map((c) => c.name))}` : '';
  const from = account ? ` from ${account.name}` : '';
  const topic = { kind: 'spending', period, ids: chosen.map((c) => c.id) };
  if (!general && word.length && !matching.length && !before) return say(`I found nothing called “${word.join(' ')}” ${period.label}.${total ? ` You spent ${money(total)}${about}${from} in all.` : ''}`, { topic, next: ['How much did I spend last month?'] });
  if (!list.length) return say(`You have no recorded spending${about}${from} ${period.label}.`, { topic, next: ['How much did I spend last month?'] });
  const facts = [];
  if (chosen.length || matching.length) {
    facts.push(['Purchases', String(list.length)], ['Average each', money(Math.round(total / list.length))]);
    if (period.start === view.cycle.start && chosen.length) {
      const plans = view.categories.filter((c) => chosen.some((x) => x.id === c.id) && c.cycle_plan > 0);
      const left = sum(plans, (c) => c.left);
      if (plans.length) facts.push([left < 0 ? 'Over budget' : 'Left in budget', money(Math.abs(left))]);
    }
  } else if (period.start === period.end) { // one day is short enough to list
    facts.push(...list.slice(0, 8).map((t) => [t.note || state.categories.find((c) => c.id === t.category_id)?.name || 'Expense', money(t.amount)]));
  } else {
    const by = new Map();
    for (const t of list) by.set(t.category_id, (by.get(t.category_id) ?? 0) + t.amount);
    const rows = [...by].sort((a, b) => b[1] - a[1]).map(([id, amount]) => [state.categories.find((c) => c.id === id)?.name ?? 'No category', amount]);
    facts.push(...rows.slice(0, 5).map(([name, amount]) => [name, money(amount)]));
    if (rows.length > 5) facts.push(['Everything else', money(sum(rows.slice(5), ([, amount]) => amount))]);
  }
  const bills = about ? 0 : sum(inside.filter((t) => t.bill_due), (t) => t.amount);
  if (bills) facts.push(['Bills paid, not included', money(bills)]);
  return say(`You spent ${money(total)}${about}${from} ${period.label}.`, { facts, topic, action: { type: 'go', label: 'View Transactions', to: 'budget', tab: 'transactions' } });
}
const readPeriodOnly = (said, state) => Boolean(readPeriod(said, state));

function biggest(said, state) {
  if (!allowed(state, 'history')) return closed('spending history');
  const period = readPeriod(said, state) ?? { ...thisCycle(state), end: state.today };
  const list = state.transactions.filter((t) => t.type === 'expense' && !t.bill_due && t.date >= period.start && t.date <= period.end);
  if (!list.length) return say(`You have no recorded spending ${period.label}.`, { next: ['What did I spend the most on last month?'] });
  const name = (id) => state.categories.find((c) => c.id === id)?.name ?? 'No category';
  const by = new Map();
  for (const t of list) by.set(t.category_id, (by.get(t.category_id) ?? 0) + t.amount);
  const [[id, amount]] = [...by].sort((a, b) => b[1] - a[1]);
  const top = [...list].sort((a, b) => b.amount - a.amount).slice(0, 3);
  return say(`You spent the most on ${name(id)} ${period.label}: ${money(amount)}, or ${Math.round((amount / sum(list, (t) => t.amount)) * 100)}% of your everyday spending.`, { facts: top.map((t) => [`${t.note || name(t.category_id)}, ${shortDate(t.date)}`, money(t.amount)]) });
}

function budgets(said, state, view) {
  const planned = view.categories.filter((c) => c.cycle_plan > 0);
  if (!planned.length) return noPlan(state, view) ? fromSuggestion(noPlan(state, view)) : say('No category has a budget yet.', { action: { type: 'go', label: 'Set Budget', to: 'budget', tab: 'plan' } });
  const chosen = categoriesFor(said, planned);
  const line = (c) => [c.name, `${money(Math.abs(c.left))} ${c.left < 0 ? 'over' : 'left'} of ${money(c.cycle_plan)}`];
  if (chosen.length) return say(`${listNames(chosen.map((c) => c.name))}: ${money(Math.abs(sum(chosen, (c) => c.left)))} ${sum(chosen, (c) => c.left) < 0 ? 'over budget' : 'left'} until ${shortDate(view.cycle.end)}.`, { facts: chosen.map(line) });
  const over = planned.filter((c) => c.left < 0);
  const near = planned.filter((c) => nearLimit(c.spent, c.cycle_plan));
  return say(over.length ? `${count(over.length, 'category').replace('categorys', 'categories')} ${over.length === 1 ? 'is' : 'are'} over budget: ${listNames(over.map((c) => c.name))}.` : near.length ? `Nothing is over budget. ${listNames(near.map((c) => c.name))} ${near.length === 1 ? 'is' : 'are'} almost used up.` : 'You are on track. No category is over budget.', {
    facts: [...planned].sort((a, b) => a.left / a.cycle_plan - b.left / b.cycle_plan).slice(0, 5).map(line), action: { type: 'go', label: 'View Budget', to: 'budget', tab: 'plan' },
  });
}

function bills(said, state, view) {
  if (!allowed(state, 'bills')) return closed('bills');
  const { today } = state;
  const [bill] = findBills(said, state.bills);
  const before = readPeriod(said, state);
  if (before && before.end < today) {
    const paid = state.transactions.filter((t) => t.bill_due && t.date >= before.start && t.date <= before.end && (!bill || t.bill_id === bill.id));
    return say(paid.length ? `You paid ${money(sum(paid, (t) => t.amount))} ${bill ? `for ${bill.name}` : 'in bills'} ${before.label}.` : `You have no recorded ${bill ? `${bill.name} payment` : 'bill payments'} ${before.label}.`, { facts: paid.slice(0, 6).map((t) => [`${t.note}, ${shortDate(t.date)}`, money(t.amount)]) });
  }
  if (bill) {
    const left = amountDue(bill) - paidTowards(state, bill);
    const due = view.due.find((d) => d.bill.id === bill.id && d.current);
    const settled = !due && bill.payments_made > 0;
    const enough = /\benough|kasya|sapat|afford|cover/.test(said) && !balanceUnknown(state);
    const text = settled ? `${bill.name} is paid. The next one is due ${shortDate(bill.due_date)}.`
      : `${bill.name} is not paid yet. ${money(left)} is ${daysBetween(state.today, bill.due_date) < 0 ? `overdue since ${shortDate(bill.due_date)}` : `due ${shortDate(bill.due_date)}`}.`;
    return say(`${text}${enough && !settled ? view.cash >= left ? ` Your ${money(view.cash)} balance covers it.` : ` Your balance is ${money(left - view.cash)} short.` : ''}`, {
      facts: [['Amount', money(amountDue(bill))], ...(paidTowards(state, bill) ? [['Paid so far', money(paidTowards(state, bill))]] : []), ['Due', shortDate(bill.due_date)]],
      action: settled ? null : { type: 'open', label: 'Pay', sheet: 'pay', id: bill.id, find: 'bill' },
    });
  }
  if (!state.bills.some((b) => !b.paid)) return say('You have no bills to pay. Add rent, load or subscriptions and I’ll set the money aside.', { action: { type: 'bills', label: 'Add Bill' } });
  const week = startOfWeek(today, state.settings.week_start ?? 1);
  const month = `${today.slice(0, 7)}-01`;
  const [from, to, when] = /\btoday|ngayong araw\b/.test(said) ? [today, today, 'today'] : /\btomorrow|bukas\b/.test(said) ? [addDays(today, 1), addDays(today, 1), 'tomorrow']
    : /\b(?:next|susunod na) (?:week|linggo)\b/.test(said) ? [addDays(week, 7), addDays(week, 13), 'next week'] : /\b(?:this|ngayong) (?:week|linggo)\b/.test(said) ? [today, addDays(week, 6), 'this week']
      : /\b(?:next|susunod na) (?:month|buwan)\b/.test(said) ? [addMonths(month, 1), addDays(addMonths(month, 2), -1), 'next month'] : /\b(?:this|ngayong) (?:month|buwan)\b/.test(said) ? [today, addDays(addMonths(month, 1), -1), 'the rest of this month'] : [];
  if (/\b(?:overdue|late|huli)\b/.test(said)) {
    const late = view.due.filter((d) => d.days < 0);
    return say(late.length ? `${money(sum(late, (d) => d.left))} is overdue.` : 'Nothing is overdue.', { facts: late.map((d) => [`${d.bill.name}, ${shortDate(d.due)}`, money(d.left)]) });
  }
  const list = from ? obligations(state, to).filter((d) => d.due >= from) : view.due;
  const total = money(sum(list, (d) => d.left));
  const facts = [...list.slice(0, 6).map((d) => [`${d.bill.name}, ${shortDate(d.due)}`, money(d.left)]), ...(list.length > 6 ? [[`${list.length - 6} more`, money(sum(list.slice(6), (d) => d.left))]] : [])];
  const action = list.length ? { type: 'go', label: 'View Bills', to: 'budget', tab: 'bills' } : null;
  if (from) {
    const late = from === today ? view.due.filter((d) => d.days < 0) : [];
    return say(`${list.length ? `${total} is due ${when.startsWith('the') ? `in ${when}` : when}.` : `Nothing is due ${when.startsWith('the') ? `in ${when}` : when}.`}${late.length ? ` You also have ${money(sum(late, (d) => d.left))} overdue.` : ''}`, { facts, action });
  }
  return say(list.length ? `You have ${total} to pay by ${shortDate(view.until)}. It’s already set aside.` : 'Nothing is due before your next income.', { facts, action });
}

function payday(state) {
  const list = state.income.filter((s) => s.next_date).sort((a, b) => (a.next_date < b.next_date ? -1 : 1));
  if (!list.length) return say('You have no income with a payday yet. Add your salary or allowance and I’ll plan up to that day.', { action: { type: 'open', label: 'Add Income Source', sheet: 'income' } });
  const [next] = list;
  const days = daysBetween(state.today, next.next_date);
  return say(days < 0 ? `${next.name} was expected on ${shortDate(next.next_date)}. Have you received it?` : `${next.name} is expected ${days === 0 ? 'today' : days === 1 ? 'tomorrow' : `on ${shortDate(next.next_date)}, in ${days} days`}.`, {
    facts: list.slice(0, 4).map((s) => [`${s.name}, ${shortDate(s.next_date)}`, money(s.amount)]), action: days <= 0 ? { type: 'open', label: 'Record Income', sheet: 'receive', id: next.id, find: 'income' } : null,
  });
}

function balances(said, state, view) {
  const account = findAccount(said, view.accounts, true);
  if (account) {
    const credit = account.use === 'credit';
    return say(credit ? (account.owed ? `You owe ${money(account.owed)} on ${account.name}.` : `You owe nothing on ${account.name}.`) : `${account.name} has ${money(account.balance)}.`, {
      facts: [...(credit && account.available != null ? [['Credit left', money(account.available)]] : []), ...(credit && account.due ? [['Due', shortDate(account.due)]] : []), ...(account.for_goals > 0 ? [['Saved for goals', money(account.for_goals)]] : []), ['Last checked', shortDate(account.checked)]],
      action: { type: 'open', label: 'View Account', sheet: 'card', id: account.id, find: 'account' },
    });
  }
  if (balanceUnknown(state) && !view.accounts.length) return noBalance();
  return say(`You have ${money(view.all_money)} in all, and ${money(view.cash)} of it is for everyday use.`, {
    facts: [...view.accounts.filter((a) => a.use !== 'credit').slice(0, 6).map((a) => [a.name, money(a.balance)]), ...onCards(view)], action: view.accounts.length ? { type: 'go', label: 'View Accounts', to: 'accounts' } : null,
  });
}

function goals(said, state, view) {
  if (!allowed(state, 'goals')) return closed('goals');
  if (!view.goals.length) return say('You have no goals yet. Add one for an emergency fund, a trip or a gadget.', { action: { type: 'new-goal', label: 'Add Goal' } });
  const [goal] = findGoals(said, view.goals);
  if (goal) {
    const done = Math.min(100, Math.floor((goal.saved / goal.target) * 100));
    return say(goal.left === 0 ? `${goal.name} is reached. You saved ${money(goal.saved)}.` : `${goal.name} is ${done}% there: ${money(goal.saved)} of ${money(goal.target)}.${goal.finish ? ` At ${money(goal.plan)} a month you’d reach it in ${shortDate(goal.finish, true)}${goal.late ? ', later than you planned' : ''}.` : ' It has no monthly amount yet.'}`, {
      facts: [['Still to save', money(goal.left)], ...(goal.still_to_save > 0 ? [['To set aside this cycle', money(goal.still_to_save)]] : []), ...(goal.late && goal.suggested ? [['To be on time', `${money(goal.suggested)} a month`]] : [])],
      action: goal.left > 0 ? { type: 'open', label: 'Set Aside', sheet: 'move', id: goal.id, find: 'goal', props: { direction: 'in' } } : null,
    });
  }
  const period = readPeriod(said, state);
  if (period) {
    const total = sum(state.moves.filter((m) => m.date >= period.start && m.date <= period.end), (m) => m.amount);
    return say(total > 0 ? `You set aside ${money(total)} ${period.label}.` : total < 0 ? `You took out ${money(-total)} more than you saved ${period.label}.` : `You haven’t set anything aside ${period.label}.`, { facts: [['Saved in all', money(view.protected_savings)], ['Still to set aside this cycle', money(view.to_save)]] });
  }
  const late = view.goals.filter((g) => g.late);
  return say(`You have ${money(view.protected_savings)} saved. ${late.length ? `${listNames(late.map((g) => g.name))} ${late.length === 1 ? 'is' : 'are'} behind schedule.` : 'Your goals are on schedule.'}`, {
    facts: view.goals.slice(0, 5).map((g) => [g.name, `${money(g.saved)} of ${money(g.target)}`]), action: { type: 'go', label: 'View Goals', to: 'goals' },
  });
}

function received(said, state) {
  if (!allowed(state, 'history')) return closed('spending history');
  const period = readPeriod(said, state) ?? { ...thisCycle(state), end: state.today };
  const list = state.transactions.filter((t) => t.type === 'income' && t.date >= period.start && t.date <= period.end);
  return say(list.length ? `You received ${money(sum(list, (t) => t.amount))} ${period.label}.` : `You have no recorded income ${period.label}.`, { facts: list.slice(0, 5).map((t) => [`${t.note || 'Income'}, ${shortDate(t.date)}`, money(t.amount)]) });
}

function safeToSpend(state, view) {
  if (balanceUnknown(state)) return noBalance();
  return say(view.safe >= 0
    ? `You can safely spend ${money(view.safe)} until ${shortDate(view.until)}, about ${money(view.per_day)} a day.`
    : `${view.owed > 0 ? 'Bills, cards and savings' : 'Bills and savings'} need ${money(-view.safe)} more than you have right now.`, {
    facts: [['Cash now', money(view.cash)], ['Set aside for bills', money(view.reserved)], ...kept(view), ['Set aside for savings', money(view.to_save)], ...onCards(view)],
  });
}

function afford(said, state, view, amount) {
  if (balanceUnknown(state)) return noBalance();
  const payments = readPayments(said);
  if (payments == null) return say('I can compare 1 to 60 monthly payments. How many would it be?', { ask: said.replace(/\b\d+[\s-]*(?:months?|payments?|gives|times|buwan|hulog)\b/, '') });
  const after = purchase(state, { price: amount, payments: 1 });
  return say(payments > 1
    ? 'Here’s what that plan commits you to. Add any fees the seller gave you; I haven’t assumed any.'
    : after.safe_after >= 0
      ? `You have enough to pay in full. It would leave ${money(after.safe_after)} for everything else until ${shortDate(after.until)}, about ${money(after.per_day_after)} a day. Compare that with paying in parts below.`
      : `Paying in full would use ${money(-after.safe_after)} that’s set aside for bills or savings. Waiting for your next income or paying in parts would keep those safe.`,
  { purchase: { price: amount, payments } });
}

// ---------- Things that open a form ----------

function saveFor(goal, state, view, amount) {
  if (!allowed(state, 'goals')) return closed('goals');
  if (goal.left === 0) return say(`${goal.name} is already reached. You saved ${money(goal.saved)}.`);
  if (amount > goal.left) return say(`${goal.name} only needs ${money(goal.left)} more.`, { action: { type: 'open', label: `Set Aside ${money(goal.left)}`, sheet: 'move', id: goal.id, find: 'goal', props: { direction: 'in', amount: goal.left } } });
  if (amount > view.cash) return say(`Your balance is ${money(Math.max(0, view.cash))}, so ${money(amount)} is more than you can set aside now.`);
  const over = amount - Math.max(0, view.safe + goal.still_to_save);
  return say(over > 0 ? `You can, but ${money(over)} of it is set aside for bills and other goals.` : `This would bring ${goal.name} to ${money(goal.saved + amount)} of ${money(goal.target)}.`, {
    facts: [['Goal', goal.name], ['Amount', money(amount)]], action: { type: 'open', label: 'Set Aside', sheet: 'move', id: goal.id, find: 'goal', props: { direction: 'in', amount } },
  });
}

/** Cash taken out of a bank or put into an e-wallet is a move between accounts, not spending. */
function transfer(said, state, view, amount) {
  if (view.accounts.length < 2) return say('A transfer needs two accounts. Add another one first.', { action: { type: 'open', label: 'Add Account', sheet: 'account' } });
  const at = /\b(?:to|into|papunta(?: sa)?|papuntang)\b/.exec(said);
  const source = /\b(?:from|galing(?: sa)?|mula(?: sa)?)\b/.exec(said);
  const list = view.accounts;
  const from = findAccount(source ? said.slice(source.index, at && at.index > source.index ? at.index : undefined) : at ? said.slice(0, at.index) : said, list.filter((a) => a.use !== 'credit'), true);
  const out = /\bwithdr[ae]w|cash ?out\b/.test(said);
  const to = at ? findAccount(said.slice(at.index, source && source.index > at.index ? source.index : undefined), list.filter((a) => a.id !== from?.id), true) : out ? list.find((a) => a.type === 'cash' && a.id !== from?.id) : null;
  if (from && amount > from.free) return say(`${from.name} has ${money(Math.max(0, from.free))} to move${from.for_goals > 0 ? '. The rest is saved for your goals' : ''}.`, { action: { type: 'open', label: 'Open Transfer', sheet: 'transfer', props: { from: from.id, to: to?.id } } });
  return say(from && to ? 'I’ll fill in the transfer. Check it, then record it once you’ve moved the money.' : 'Choose the accounts, then record it once you’ve moved the money.', {
    facts: [...(amount ? [['Amount', money(amount)]] : []), ...(from ? [['From', from.name]] : []), ...(to ? [['To', to.name]] : [])], action: { type: 'open', label: 'Open Transfer', sheet: 'transfer', props: { from: from?.id, to: to?.id, amount: amount ?? undefined } },
  });
}

/** A bill to add, filled in with what was said. Its form asks for the rest and checks it. */
function newBill(said, state, amount, text) {
  const words = readDay(said, state.today).rest.replace(/\b(?:add|new|create|bill|bills|every|tuwing|kada|monthly|weekly|month|week|due|buwan|linggo|will|need|have|spend|pay|magbabayad|babayaran|mag|dagdag|bagong|owe|utang|st|nd|rd|th|\d+(?:st|nd|rd|th)|tomorrow|bukas|next|later)\b/g, ' ').replace(/\b(?:every|tuwing|kada)\s*\d+\b/g, ' ');
  const due = readDue(said, state.today);
  const name = noteOf(words.replace(amount ? /$^/ : /\d+/g, ' ').replace(/\s(\d{1,2})\s*$/, due ? ' ' : ' $1'), state.today);
  const repeats = /\bevery|monthly|tuwing|kada|buwan-buwan\b/.test(said) ? (/week|linggo/.test(said) ? 'weekly' : 'monthly') : undefined;
  return say(text, {
    facts: [...(name ? [['Bill', name]] : []), ...(amount ? [['Amount', money(amount)]] : []), ...(due ? [['Due', shortDate(due)]] : [])],
    action: { type: 'bills', label: 'Add Bill', bill: { ...(name ? { name } : {}), ...(amount ? { amount } : {}), ...(due ? { due_date: due } : {}), ...(repeats ? { repeats } : { repeats: 'never' }) } },
  });
}

// ---------- One message, one reply ----------

const HELP = 'I can record spending, income and bill payments, tell you what you spent, what is due and what is left, check a purchase, and help you save. English, Tagalog or a mix is fine.';
const UNDO = /^(?:undo|cancel|delete|remove|burahin|bura|alisin|i-?undo)\b/;

/** The reply to a message about the draft just above it: yes, no, or a change. Null when it is about something else. */
function aboutDraft(said, state, view, last) {
  const { action } = last;
  if (/^(?:yes|yep|yup|yeah|ok|okay|sure|correct|confirm|save|go|oo|opo|sige|tama|g|ge)(?: (?:po|please|na|save|that'?s right|it|i-?save|tama))*[.!]*$/.test(said)) {
    return action.unsure ? say('Choose a category first, then I can add it.', { quick: true }) : { confirm: true };
  }
  if (/^(?:no|nope|cancel|never ?mind|dismiss|hindi|wag|huwag|mali|wrong)(?: (?:po|na|na lang|thanks|thank you|please))*[.!]*$/.test(said)) return say('Okay, I haven’t recorded that.', { dismiss: true });
  if (action.type !== 'transaction' || isQuestion(said)) return null;
  const marked = /^(?:no|nope|actually|make it|make that|change|hindi|mali|palitan|i mean|i meant|sorry|it was|it'?s|dapat|gawing|gawin mong)\b/.test(said);
  const typed = amountsIn(said, state.today)[0];
  const day = readDay(said, state.today);
  const account = findAccount(said, view.accounts.filter((a) => (action.draft.type === 'income' ? a.use === 'everyday' : a.use !== 'savings')), true);
  const named = action.draft.type === 'expense' && categoriesFor(said, state.categories)[0];
  // Without "make it", only a message that is nothing but a new amount, day, account or category changes the draft.
  const alone = (noteOf(said, state.today, account) === '' && (typed || day.given || account)) || (named && !typed && !day.given && said.split(' ').length <= 3);
  if (!marked && !alone) return null;
  if (typed?.problem) return say(WRONG[typed.problem]);
  if (day.wrong || day.vague || day.future) return day.future ? say('That day hasn’t come yet, so I can’t record it as done.') : dayProblem(day, said);
  if (!typed && !day.given && !account && !named) return null;
  return { ...redraft(state, { ...action.draft, ...(typed ? { amount: typed.value } : {}), ...(day.given ? { date: day.date } : {}), ...(account ? { account_id: account.id } : {}), ...(named ? { category_id: named.id } : {}) }), dismiss: true };
}

/**
 * Turns one message into a reply. Nothing is saved here. `last` is the reply just before, so "yes", "make it 300" and
 * "how about last month?" are understood. Several things in one message come back as the reply and its `more`.
 */
export function answer(message, state, view, last = null) {
  const said = plain(message.trim().slice(0, 300));
  const { currency } = state.settings;
  const { today } = state;
  if (!/[a-z\d]/.test(said)) return say('Tell me what you spent, or ask about your money.', { next: examples(currency) });
  const pending = last?.action && !last.done && ['transaction', 'pay', 'receive'].includes(last.action.type);
  if (pending) { const reply = aboutDraft(said, state, view, last); if (reply) return reply; }
  // The missing piece of the message before, such as the price.
  if (last?.ask && !isQuestion(said) && said.split(' ').length <= 5 && (amountsIn(said, today).length || readDay(said, today).given || readPayments(said) !== 1)) return answer(`${last.ask} for ${said}`.replace(/for (?=on |last |noong |[a-z]+ \d)/, ''), state, view);
  if (last?.topic?.kind === 'spending' && (/^(?:what about|how about|and|eh|e|paano|yung|sa|ano naman)\b/.test(said) || (readPeriodOnly(said, state) && said.split(' ').length <= 4)) && !amountsIn(said, today).length) return spending(said, state, view, last.topic);

  if (/^(?:hi+|hello|hey|yo|kamusta|kumusta|good (?:morning|afternoon|evening)|magandang \w+)(?: (?:po|montra|there|ka|ka na))*[.!?]*$/.test(said)) return say('Hello! Tell me what you spent, or ask about your money.', { next: ASK_NEXT });
  if (/^(?:yes|yep|yup|yeah|confirm|oo|opo|tama|no|nope|cancel|dismiss)(?: po| na)?[.!]*$/.test(said)) return say('Nothing is waiting for your yes or no. Tell me what you spent, or ask about your money.', { next: ASK_NEXT.slice(0, 2) });
  if (/^(?:thanks?|thank you|salamat|ty|maraming salamat|nice|great|ok|okay|sige)\b[\w\s]{0,20}[.!]*$/.test(said) && !amountsIn(said, today).length) return say('You’re welcome.', { next: ASK_NEXT.slice(0, 2) });
  if (/^(?:help|tulong|menu)(?: me| po| please)?[.!?]*$|what can (?:you|i) (?:do|ask)|ano(?:ng)? (?:kaya|pwede) mo|how do (?:i|you) (?:use|work)|paano (?:ka |ito )?gamitin/.test(said)) return say(HELP, { next: [...examples(currency).slice(0, 2), ...ASK_NEXT.slice(1)] });
  if (/\b(?:are you|ikaw ba)\b.*\b(?:ai|robot|human|bot|tao|real|gpt|claude)\b|^who are you|^sino ka/.test(said)) return say('I’m Montra’s built-in assistant. I follow written rules and read only your own records. No AI service is connected.', { next: ASK_NEXT.slice(0, 2) });
  if (/\b(?:invest\w*|stocks?|crypto|bitcoin|forex|mutual funds?|uitf|gambl\w*|sugal|lotto)\b/.test(said) && !saysSpent(said) && !saysReceived(said)) return say('I can’t advise on investments. I can show what you can set aside after bills, so you know what you have to work with.', { next: ['How much can I spend?', 'How are my goals?'] });

  const typed = amountsIn(said, today)[0];
  const amount = typed && !typed.problem ? typed.value : null;
  const question = isQuestion(said);
  if (typed && otherCurrency(said, currency)) return say(`Your records are in ${NAMES[currency]}, so I haven’t recorded that. Tell me how much it was in ${NAMES[currency]}.`);
  if (UNDO.test(said) && !question) {
    const recent = [...state.transactions].sort((a, b) => b.id - a.id)[0];
    if (!recent || !allowed(state, 'history')) return say('There is nothing recorded that I can open for you.');
    return say('I don’t delete anything myself. This is the last thing recorded. Open it to change or delete it.', { facts: [[recent.note || (recent.type === 'income' ? 'Income' : 'Expense'), money(recent.amount)], ['Date', shortDate(recent.date)]], action: { type: 'open', label: 'Open It', sheet: 'transaction', id: recent.id, find: 'transaction' } });
  }

  const buying = /\b(?:afford|purchase|buy|install?ment|hulugan|kaya ko(?:ng)?|kaya ba|bumili|bilhin|bibilhin|bibili|makabili|gastusin|gumastos|ok(?:ay)? (?:lang )?(?:ba )?(?:to|na|if|kung))\b/.test(said);
  const wishing = question || /\b(?:want to|gusto ko|plan(?:ning)? to|balak|thinking of|buy|install?ment|hulugan|afford|purchase)\b/.test(said);
  const matched = findBills(said, state.bills);
  if (/\b(?:remind|reminder|paalala|ipaalala)\b/.test(said)) return matched[0] ? bills(said, state, view) : say('Pin a note on the day, and it shows in your notifications.', { action: { type: 'open', label: 'New Note', sheet: 'note' } });
  if (question && amount && /\b(?:a|per|each|kada) (?:day|araw)\b|araw-araw/.test(said)) {
    if (balanceUnknown(state)) return noBalance();
    return say(amount <= view.per_day ? `Yes. You have about ${money(view.per_day)} a day until ${shortDate(view.until)}, so ${money(amount)} a day fits.` : `${money(amount)} a day is ${money(amount - view.per_day)} more than you have. About ${money(view.per_day)} a day lasts until ${shortDate(view.until)}.`);
  }

  // "I haven't paid rent" is about the bill; "I didn't spend 200" and "don't add that" ask for nothing.
  if (isNo(said) && !question) {
    if (matched[0] && saysPaid(said)) return bills(said, state, view);
    if (amount || saysSpent(said) || /\b(?:add|record|save|i-?record)\b/.test(said)) return say('Okay, I haven’t recorded anything.');
  }
  if (wishing && buying && !/\b(?:how much|magkano|when|kailan|did)\b/.test(said)) {
    if (typed?.problem) return say(WRONG[typed.problem]);
    if (amount) return afford(said, state, view, amount);
    if (matched[0]) return bills(`${said} enough`, state, view);
    if (!/\bspend\b/.test(said)) return say('How much does it cost? Tell me the price and I’ll check.', { ask: `can i afford ${said.replace(/[?]/g, '')}` });
  }
  if (question) return ask(said, state, view, matched, amount);

  if (/\b(?:transfer|transferred|move|moved|send|ilipat|lipat|naglipat|nilipat|withdraw|withdrew|nag-?withdraw|deposit|deposited|nag-?deposit|cash ?(?:in|out)|nag-?cash ?in)\b/.test(said) && !findGoals(said, view.goals).length && (amount || view.accounts.some((a) => findAccount(said, [a], true)))) {
    if (typed?.problem) return say(WRONG[typed.problem]);
    return transfer(said, state, view, amount);
  }
  if (/\b(?:set|change|make|raise|lower|increase|gawing|itaas|ibaba|palitan)\b.*\b(?:budget|limit)\b/.test(said) || /\bbudget\b.*\b(?:to|of|na)\b/.test(said) && amount) {
    if (typed?.problem) return say(WRONG[typed.problem]);
    const fits = categoriesFor(said, state.categories);
    if (fits.length > 1) return say('Which budget do you mean?', { next: fits.slice(0, 4).map((c) => `Set ${c.name} budget${amount ? ` to ${written(amount)}` : ''}`) });
    const [category] = fits;
    if (!category) return say('Which category is it for? Open your budget to choose one.', { action: { type: 'go', label: 'View Budget', to: 'budget', tab: 'plan' } });
    return say(amount ? `Change the ${category.name} budget to ${money(amount)}? Check it before saving.` : `Open ${category.name} to change its budget.`, { facts: [['Now', category.plan ? `${money(category.plan)} a ${category.plan_every}` : 'No budget'], ...(amount ? [['New', `${money(amount)} a ${/week|linggo/.test(said) ? 'week' : 'month'}`]] : [])], action: { type: 'category', label: 'Review Budget', id: category.id, ...(amount ? { plan: amount, every: /week|linggo/.test(said) ? 'week' : 'month' } : {}) } });
  }
  if (/\b(?:add|new|create|dagdag|magdagdag|bagong)\b.*\b(?:bill|bayarin|subscription)\b/.test(said) || (amount && /\b(?:every (?:month|week|\d)|monthly|tuwing|kada|buwan-buwan)\b/.test(said) && !/\bsav|ipon/.test(said))) {
    if (typed?.problem) return say(WRONG[typed.problem]);
    return newBill(said, state, amount, 'I’ll fill in the bill. Check it before you add it.');
  }
  if (/\b(?:owes? me|may utang (?:sa akin|siya)|lent|pinautang|pautang)\b/.test(said)) return say('I can’t track money that others owe you yet. When it comes back, tell me “received” and the amount.');
  if (amount && /\b(?:i owe|utang ko|may utang ako|borrowed|humiram|nangutang)\b/.test(said)) return newBill(said, state, amount, 'I can keep that money apart for you as a one-time bill. Choose when it is due.');

  if (/\b(?:sav(?:e|ing|ings)|ipon|mag-?ipon|itabi|set aside|makaipon)\b/.test(said) && typed && !/\b(?:spent|bought|paid)\b/.test(said)) {
    if (typed.problem) return say(WRONG[typed.problem]);
    const [goal] = findGoals(said, view.goals);
    if (goal) return saveFor(goal, state, view, amount);
    if (balanceUnknown(state)) return noBalance();
    if (view.safe < 0) return fromSuggestion(shortfall(state, view));
    const plan = savePlan(state, view, amount);
    return say(`${plan.title}. ${plan.body}`, { facts: plan.facts, action: plan.action });
  }
  // Before anything is drafted: the amount must be certain and the day must have happened.
  const day = readDay(said, today);
  const records = saysSpent(said) || saysReceived(said) || saysPaid(said);
  if (records || (typed && said.split(' ').length <= 6)) {
    const bad = clauses(said, today).map((part) => amountsIn(part, today)[0]).find((found) => found?.problem);
    if (bad) return say(WRONG[bad.problem]);
    const problem = dayProblem(day, day.rest);
    if (problem) return problem;
  }
  if (day.future && (amount || (records && matched[0]))) return newBill(said, state, amount, 'That hasn’t happened yet, so I won’t record it as spent or received. If it’s a payment you expect, add it as a bill and I’ll set the money aside.');
  const several = clauses(said, today, (part) => saysPaid(part) && findBills(part, state.bills).length > 0);
  if (several.length > 1 && !(saysReceived(said) && !saysSpent(said)) && !/\b(?:month|installment)/.test(said)) {
    const account = findAccount(said, view.accounts.filter((a) => a.use !== 'savings'));
    const unclear = several.map((part) => amountsIn(part, today)[0]).find((found) => found?.problem);
    if (unclear) return say(WRONG[unclear.problem]);
    // A day at the very start or end is about everything; one in the middle is only about what it stands beside.
    const whole = day.given && (day.rest.trimEnd().length < said.length || /^ /.test(day.rest)) ? day.date : today;
    const [first, ...more] = several.map((part) => {
      const [bill] = saysPaid(part) ? findBills(part, state.bills) : [];
      if (bill) return payment(part, state, view, bill);
      return saysReceived(part) ? income(part, state, view, readAmount(part, today)) : expense(part, state, view, { date: whole, account });
    });
    return { ...first, text: `I found ${several.length} things. Check each one. ${first.text}`, more };
  }
  if (saysPaid(said) && /\b(?:credit card|cc)\b/.test(said) && !/\b(?:with|using|gamit)\b/.test(said)) {
    const cards = view.accounts.filter((a) => a.use === 'credit');
    const card = findAccount(said, cards) ?? cards.find((a) => a.owed > 0) ?? cards[0];
    if (card && !card.owed) return say(`You owe nothing on ${card.name}.`);
    if (card && amount > card.owed) return say(`You only owe ${money(card.owed)} on ${card.name}.`, { action: { type: 'open', label: 'Pay Card', sheet: 'transfer', props: { to: card.id } } });
    if (card) return say('Paying a card is not a new expense, because its purchases were already recorded. I’ll open the card payment.', { facts: [['Card', card.name], ['You owe', money(card.owed)], ...(amount ? [['Amount', money(amount)]] : [])], action: { type: 'open', label: 'Pay Card', sheet: 'transfer', props: { to: card.id, ...(amount ? { amount } : {}) } } });
  }
  if (saysPaid(said)) {
    if (matched[0]) return payment(said, state, view, matched[0]);
    if (!amount) return say('I couldn’t match that to one of your bills. Which bill was it, or how much did you pay?', { ask: said, next: state.bills.filter((b) => !b.paid).slice(0, 3).map((b) => `I paid ${b.name}`) });
  }
  if (saysReceived(said) && (amount || (!saysSpent(said) && !/^(?:my )?(?:sahod|sweldo|salary)(?: ko)?$/.test(said)))) return income(said, state, view, amount);
  if (amount && (saysSpent(said) || /\b(?:for|on)\b/.test(said) || (said.split(' ').length <= 6 && noteOf(said, today)))) return expense(said, state, view);
  if (saysSpent(said) && !amount) return say('How much was it?', { ask: said });
  if (amount && !noteOf(said, today)) return say(`What was the ${money(amount)} for? For example, “${money(amount)} for lunch”.`);
  return ask(said, state, view, matched, amount);
}

/** Questions, and anything that only names a subject. They never lead to something being recorded. */
function ask(said, state, view, matched, amount) {
  const { currency } = state.settings;
  const list = suggestions(state, view);
  const pick = (id) => list.find((item) => item.id === id);
  const period = readPeriod(said, state);
  const past = (/\b(?:how much|magkano)\b/.test(said) && period && period.end < state.today && !matched[0] && !/\b(?:receiv|earn|sav|ipon|natanggap)/.test(said)) || /\b(?:did|spent|spending|spend the most|have i spent|nagastos|nagasta|ginastos|gumastos|gastos)\b/.test(said) && !/\b(?:can|pwede|puwede|left|natitira|natira|budget)\b/.test(said);
  if (/^(?:my )?(?:payday|sahod|sweldo|salary)(?: ko)?$/.test(said) || /\b(?:payday|sahod|sweldo|salary|next income|pay ?day)\b/.test(said) && /\b(?:when|kailan|next|susunod|days?)\b/.test(said)) return payday(state);
  if (/\b(?:biggest|largest|most|pinakamalaki|pinaka)\b/.test(said) && !/\bbill/.test(said)) return biggest(said, state);
  if (/\b(?:did i|have i|how much) .*\b(?:receive|received|earn|earned|make|get paid)\b|\b(?:magkano|ilan)\b.*\b(?:natanggap|kinita|pumasok)\b/.test(said)) return received(said, state);
  if (/\b(?:sav(?:e|ed|ings?)|ipon|naipon|goals?|set aside)\b/.test(said) && !/\baccount\b/.test(said)) {
    if (!/\bhelp|how (?:can|do) i save|paano (?:ako )?mag/.test(said)) return findAccount(said, view.accounts) && !findGoals(said, view.goals)[0] ? balances(said, state, view) : goals(said, state, view);
    return say(`Tell me an amount, for example “${examples(currency)[2]}”, and I’ll show what it would take.`);
  }
  if (matched[0] && (!past || saysPaid(said))) return bills(said, state, view);
  if (/\b(?:bills?|due|owe|upcoming|overdue|bayarin|babayaran|babayarin|dapat bayaran)\b/.test(said) && !past) return bills(said, state, view);
  if (past) return spending(said, state, view);
  if (/\b(?:budgets?|over ?spen[dt]|overspending|on track|over ba|limit)\b/.test(said)) return budgets(said, state, view);
  const [goal] = findGoals(said, view.goals);
  if (goal) return goals(said, state, view);
  if (findAccount(said, view.accounts, true) || /\b(?:accounts?|balances?|laman|pera ko|net worth|all my money|lahat ng pera)\b/.test(said)) return balances(said, state, view);
  if (/\b(?:how much|safe|left|cash|spend|magkano|natitira|natira|gastusin|enough|kasya|per day|kada araw|short)\b/.test(said)) return categoriesFor(said, state.categories).length && /\b(?:left|natitira|natira|spend|gastusin)\b/.test(said) && topicOf(said) ? budgets(said, state, view) : safeToSpend(state, view);
  if (/\b(food|meal|eat|order)/.test(said) && pick('over-plan')) return fromSuggestion(pick('over-plan'));
  if (/\b(rides?|commute|transport\w*|grab)\b/.test(said) && pick('commute')) return fromSuggestion(pick('commute'));
  if (categoriesFor(said, state.categories).length && !amount) return budgets(said, state, view);
  return say(`I didn’t catch that. I can answer about your own money, record spending, mark bills as paid, check a purchase, or help you save.`, { next: [examples(currency)[0], ...ASK_NEXT.slice(0, 3)] });
}

/** Whether a draft can still be saved as it is. The records may have changed since it was written. '' when it can. */
export function outdated(action, state) {
  if (action.type === 'pay') {
    const bill = state.bills.find((b) => b.id === action.id);
    if (!bill) return 'This bill was deleted, so there is nothing to pay.';
    if (bill.paid || bill.due_date !== action.due) return `${bill.name} was already paid for that due date.`;
    const left = amountDue(bill) - paidTowards(state, bill);
    return action.amount > left ? `Only ${money(left)} is left on ${bill.name} now. Tell me the amount again.` : '';
  }
  if (action.type === 'receive') {
    const source = state.income.find((s) => s.id === action.id);
    return !source ? 'This income source was deleted.' : source.next_date !== action.due ? `${source.name} was already recorded for that payday.` : '';
  }
  return action.draft?.category_id != null && !state.categories.some((c) => c.id === action.draft.category_id) ? 'That category was deleted. Choose another one.' : '';
}
