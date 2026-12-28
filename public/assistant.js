// Montra's assistant. It follows the written rules below; no AI service is connected.
// It reads figures from money.js and explains them. It never changes anything:
// each suggestion carries an `action`, which runs only when the person confirms it.

import { addDays, dayOfWeek, startOfWeek } from './dates.js';
import { cycleAt, purchase } from './money.js';
import { money, shortDate, symbol } from './format.js';
import { balanceUnknown } from './checks.js';
import { mainIncome } from './autoplan.js';

const sum = (list, pick) => list.reduce((total, item) => total + pick(item), 0);
const down = (amount, step = 1000) => Math.floor(amount / step) * step; // to ₱10
const FOOD = /food|order|deliver|eat|dining|meal/i;
const TRAVEL = /transport|commut|travel|fare/i;
const RIDE = /ride|grab|taxi|angkas|joyride|cab/i;

export const allowed = (state, topic) => state.settings.preferences.use?.[topic] !== false;

function lastCycle(state) {
  const now = cycleAt(state.settings, state.today);
  const { type } = now;
  if (type === 'custom' || type === 'irregular') return { start: addDays(now.start, -30), end: addDays(now.start, -1) };
  return cycleAt(state.settings, addDays(now.start, -1));
}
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
  const goal = view.goals.find((g) => g.left > 0);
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

// ---------- Understanding a message ----------

const WORDS = { two: 2, three: 3, four: 4, five: 5, six: 6, nine: 9, twelve: 12 };

export function readAmount(text) {
  const clean = text.replace(/\b(\d+|two|three|four|five|six|nine|twelve)[\s-]*(months?|payments?|gives|times|x)\b/gi, ' ');
  const match = /(?:[₱$€£¥]|php|p)?\s*(\d[\d,]*(?:\.\d{1,2})?)\s*(k\b)?/i.exec(clean);
  if (!match) return null;
  const value = Math.round(Number(match[1].replace(/,/g, '')) * (match[2] ? 1000 : 1) * 100);
  return value > 0 && value <= 10_000_000_000 ? value : null;
}
function readPayments(text) {
  const match = /\b(\d+|two|three|four|five|six|nine|twelve)[\s-]*(months?|payments?|gives|times)\b/i.exec(text);
  const count = match ? WORDS[match[1].toLowerCase()] ?? Number(match[1]) : 1;
  return count >= 1 && count <= 60 ? count : 1;
}
function readDate(text, today) {
  if (/\byesterday\b/i.test(text)) return addDays(today, -1);
  const names = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
  const day = names.findIndex((name) => new RegExp(`\\b${name}\\b`, 'i').test(text));
  if (day < 0) return today;
  const date = addDays(startOfWeek(today, 0), day);
  return date > today ? addDays(date, -7) : date;
}
const wordsOf = (name) => name.toLowerCase().split(/[^a-z0-9]+/).filter((word) => word.length > 2 && !['and', 'the', 'bill', 'plan', 'monthly'].includes(word));

function guessCategory(text, categories, date) {
  const named = categories.find((c) => wordsOf(c.name).some((word) => new RegExp(`\\b${word}`, 'i').test(text)));
  const groups = [
    [/food|lunch|dinner|breakfast|snack|coffee|milk ?tea|merienda|restaurant|order|jollibee|grocer/i, FOOD],
    [/ride|grab|taxi|jeep|bus|mrt|lrt|tricycle|fare|gas|commute|angkas/i, TRAVEL],
    [/medicine|vitamin|doctor|pharmacy/i, /health|vitamin|medic/i],
    [/movie|game|gym|hobby|concert|party/i, /fun|personal|activit|leisure/i],
    [/soap|shampoo|toiletr|laundry|detergent/i, /necess|household|other/i],
  ];
  for (const [words, wanted] of groups) {
    if (!words.test(text)) continue;
    const matches = categories.filter((c) => wanted.test(c.name));
    if (wanted === FOOD && matches.length > 1) {
      const weekend = [0, 6].includes(dayOfWeek(date));
      return matches.find((c) => /weekend/i.test(c.name) === weekend) ?? matches[0];
    }
    if (matches[0]) return matches[0];
  }
  return named ?? null;
}

// A currency written next to a number. $ and "dollars" fit any of the dollar currencies.
const NUMBER = '\\d[\\d,.]*\\s*k?';
const near = (signs, words) => new RegExp(`(?:${signs})\\s*\\d|${NUMBER}\\s*(?:${words})\\b`, 'i');
const TYPED = [
  [['PHP'], near('₱|\\bphp', 'php|pesos?|piso')], [['USD', 'SGD', 'AUD', 'CAD'], near('\\$|\\b(?:usd|sgd|aud|cad)', 'usd|sgd|aud|cad|dollars?')],
  [['EUR'], near('€|\\beur', 'eur|euros?')], [['GBP'], near('£|\\bgbp', 'gbp|pounds?')], [['JPY'], near('¥|\\bjpy', 'jpy|yen')],
];
const NAMES = { PHP: 'pesos', USD: 'US dollars', EUR: 'euros', GBP: 'pounds', JPY: 'yen', SGD: 'Singapore dollars', AUD: 'Australian dollars', CAD: 'Canadian dollars' };
const otherCurrency = (text, code) => { const found = TYPED.filter(([, pattern]) => pattern.test(text)); return found.length > 0 && !found.some(([codes]) => codes.includes(code)); };

/** Things to try, with amounts that make sense in the person's currency. */
export function examples(code) {
  const [spent, price, saving] = { PHP: [250, 7000, 5000], JPY: [800, 15000, 10000] }[code] ?? [5, 120, 100];
  const write = (amount) => `${symbol()}${amount.toLocaleString('en-PH')}`;
  return [`I spent ${write(spent)} on food today`, `Can I afford a ${write(price)} purchase?`, `Help me save ${write(saving)} this month`, 'What bills are coming up?'];
}

const UPCOMING = /\b(tomorrow|tonight|next (?:week|month|payday|year)|later|bukas|mamaya|sa susunod)\b/i;

const say = (text, extra = {}) => ({ text, facts: [], action: null, ...extra });

/** Turns one message into a reply. Nothing is saved here. */
export function answer(message, state, view) {
  const text = message.trim();
  const amount = readAmount(text);
  const { currency } = state.settings;
  if (amount && otherCurrency(text, currency)) return say(`Your records are in ${NAMES[currency]}, so I haven’t recorded that. Tell me how much it was in ${NAMES[currency]}.`);

  if (amount && /\b(afford|buy|purchase|installment|instalment)\b/i.test(text)) {
    const payments = readPayments(text);
    const after = purchase(state, { price: amount, payments: 1 });
    const fits = after.safe_after >= 0;
    return say(payments > 1
      ? 'Here’s what that plan commits you to. Add any fees the seller gave you; I haven’t assumed any.'
      : fits
        ? `You have enough to pay in full. It would leave ${money(after.safe_after)} for everything else until ${shortDate(after.until)}, about ${money(after.per_day_after)} a day. Compare that with paying in parts below.`
        : `Paying in full would use ${money(-after.safe_after)} that’s set aside for bills or savings. Waiting for your next income or paying in parts would keep those safe.`,
    { purchase: { price: amount, payments } });
  }
  if (/\bsav(e|ing)\b/i.test(text) && amount) {
    const plan = savePlan(state, view, amount);
    return say(`${plan.title}. ${plan.body}`, { facts: plan.facts, action: plan.action });
  }
  const paidWord = /\b(paid|pay|settled)\b/i.test(text);
  if (paidWord) {
    const bill = state.bills.find((b) => !b.paid && wordsOf(b.name).some((word) => new RegExp(`\\b${word}`, 'i').test(text)));
    if (bill) {
      if (!allowed(state, 'bills')) return say('I’m not allowed to look at your bills right now. You can change that under “Data Access”.');
      const due = view.due.find((d) => d.bill.id === bill.id && d.current);
      if (!due) return say(`${bill.name} has nothing left to pay this cycle. Its next due date is ${shortDate(bill.due_date)}.`, { action: { type: 'go', label: 'View Bills', to: 'budget', tab: 'bills' } });
      const part = amount && amount < due.left;
      return say(part ? `I’ll record that as a part payment, with ${money(due.left - amount)} left to pay. Is this right?` : 'Is this right? I’ll record it only if you confirm.', {
        facts: [['Bill', bill.name], ['Amount', money(Math.min(amount ?? due.left, due.left))], ['Paid on', shortDate(readDate(text, state.today))]],
        action: { type: 'pay', label: 'Record Payment', id: bill.id, name: bill.name, amount: Math.min(amount ?? due.left, due.left), date: readDate(text, state.today) },
      });
    }
    if (!amount) return say('I couldn’t match that to one of your bills. Which bill was it, or how much did you pay?');
  }
  if (amount && UPCOMING.test(text) && /\b(spen[dt]|buy|pay|paid|bought|cost|gastos|for|on|received?|salary|sahod|sweldo|income)\b/i.test(text)) {
    return say('That hasn’t happened yet, so I won’t record it as spent or received. If it’s a payment you expect, add it as a bill and I’ll set the money aside.', { action: { type: 'bills', label: 'Add Bill' } });
  }
  if (amount && /\b(received|earned|got paid|salary|sahod|sweldo|allowance|income)\b/i.test(text)) {
    const date = readDate(text, state.today);
    return say('Shall I add this as income?', {
      facts: [['Income', money(amount)], ['Date', shortDate(date)]],
      action: { type: 'transaction', label: 'Add Income', draft: { type: 'income', amount, date, note: /salary|sahod|sweldo/i.test(text) ? 'Salary' : 'Income', category_id: null } },
    });
  }
  if (amount && /\b(spent|spend|bought|paid|cost|gastos|ordered|for|on)\b/i.test(text)) {
    const date = readDate(text, state.today);
    const category = guessCategory(text, state.categories, date);
    const about = /\b(?:on|for)\s+(?![₱$€£¥]|\d)([a-z][a-z '’-]{1,40}?)(?=\s+(?:today|yesterday|on|last|this)\b|[.!?]|$)/i.exec(text)?.[1]?.trim();
    const note = about ? about[0].toUpperCase() + about.slice(1) : category?.name ?? '';
    return say(category ? 'Is this right? You can edit it before saving.' : 'I’m not sure which category this belongs to. Check it before saving.', {
      facts: [['Expense', money(amount)], ['Category', category?.name ?? 'Not chosen'], ['Date', shortDate(date)]],
      action: { type: 'transaction', label: 'Add Expense', unsure: !category, draft: { type: 'expense', amount, date, note, category_id: category?.id ?? null } },
    });
  }
  const list = suggestions(state, view);
  const pick = (id) => list.find((item) => item.id === id);
  if (/\b(food|meal|eat|order)/i.test(text) && pick('over-plan')) return fromSuggestion(pick('over-plan'));
  if (/\b(ride|commute|transport|grab|home)\b/i.test(text) && pick('commute')) return fromSuggestion(pick('commute'));
  if (/\b(bill|due|owe|upcoming)/i.test(text)) {
    if (!allowed(state, 'bills')) return say('I’m not allowed to look at your bills right now. You can change that under “Data Access”.');
    return say(view.due.length ? `You have ${money(view.reserved)} to pay by ${shortDate(view.until)}. It’s already set aside.` : 'Nothing is due before your next income.', {
      facts: view.due.slice(0, 5).map((d) => [`${d.bill.name}, ${shortDate(d.due)}`, money(d.left)]),
    });
  }
  if (/\b(how much|safe|left|balance|cash|spend)\b/i.test(text)) {
    return say(view.safe >= 0
      ? `You can safely spend ${money(view.safe)} until ${shortDate(view.until)}, about ${money(view.per_day)} a day.`
      : `${view.owed > 0 ? 'Bills, cards and savings' : 'Bills and savings'} need ${money(-view.safe)} more than you have right now.`, {
      facts: [['Cash now', money(view.cash)], ['Set aside for bills', money(view.reserved)], ...kept(view), ['Set aside for savings', money(view.to_save)], ...onCards(view)],
    });
  }
  if (/\b(goal|sav)/i.test(text)) {
    const goal = list.find((item) => item.id.startsWith('goal-'));
    if (goal) return fromSuggestion(goal);
    return say(`Tell me an amount, for example “${examples(currency)[2]}”, and I’ll show what it would take.`);
  }
  return say(`I didn’t catch that. I can record spending, mark bills as paid, check a purchase, or help you save. Try “${examples(currency)[0]}”.`);
}

export const fromSuggestion = (item) => say(`${item.title}. ${item.body}`, { facts: item.facts, action: item.action });
