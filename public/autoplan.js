// The automatic budget: what each payday is split into, from how much the person wants to save, how they live
// and what they have really spent. It is worked out by the rules below, so the same answers always give the same
// budget. The page uses it for the preview and the server for what is saved.

import { addDays, daysBetween } from './dates.js';
import { JARS_A_MONTH, PAYS_A_MONTH, amountDue, monthlyPlan as monthly } from './money.js';

const sum = (list, pick = (x) => x) => list.reduce((total, item) => total + pick(item), 0);

/** Each answer, and how strongly it pulls: the share saved after bills, or how much more than usual a category needs. */
export const ANSWERS = {
  eager: { chill: 0.1, balanced: 0.2, all_in: 0.3 },
  meals: { home: 0.75, mix: 1, out: 1.35 },
  travel: { little: 0.35, commute: 1, own: 1.4, ride: 1.8 },
  outings: { rarely: 0.5, sometimes: 1, often: 1.9 },
};
export const USUAL = { eager: 'balanced', meals: 'mix', travel: 'commute', outings: 'sometimes' };

// What a category is for, by its name. The number is its usual part of everyday money; the last one is for the rest.
const KINDS = [
  ['family', /famil|padala|remit|parent|mama|papa/i, 0],
  ['meals', /food|meal|grocer|eat|dining|order|lunch|dinner/i, 45],
  ['travel', /transport|commut|travel|fare|gas\b|fuel|ride|car\b/i, 18],
  ['outings', /fun|personal|gala|leisure|hobb|shopping|entertain|gaming|beauty|makeup/i, 13],
  ['health', /health|vitamin|medic|gym/i, 7],
  ['school', /school|book|education/i, 7],
  ['load', /load|data|phone|internet/i, 5],
  ['other', /./, 11],
];
export const kindOf = (name) => KINDS.find(([, words]) => words.test(name))[0];
export const familyIn = (state) => state.categories.find((c) => kindOf(c.name) === 'family');
/** Family support that is already a bill is kept with the bills. */
export const familyBill = (state) => state.bills.some((b) => !b.paid && kindOf(b.name) === 'family');

/** The regular income that brings in the most. Paydays and the budget cycle follow it. */
export const mainIncome = (state) => state.income.filter((s) => PAYS_A_MONTH[s.repeats])
  .sort((a, b) => b.amount * PAYS_A_MONTH[b.repeats] - a.amount * PAYS_A_MONTH[a.repeats])[0];

const HISTORY = 90; // days looked at
const ENOUGH = 21; // fewer days than this say too little about a month

/** What each category really gets in a month, or null while there are too few records. One-off big buys, over `big`, are not a habit. */
function habits(state, big) {
  const spent = state.transactions.filter((t) => t.type === 'expense' && !t.bill_due && t.amount <= big && t.date < state.today && t.date >= addDays(state.today, -HISTORY));
  const first = spent.reduce((day, t) => (t.date < day ? t.date : day), state.today);
  const days = daysBetween(first, state.today);
  if (days < ENOUGH || spent.length < 8) return null;
  const month = Object.fromEntries(state.categories.map((c) => [c.id, (sum(spent.filter((t) => t.category_id === c.id), (t) => t.amount) / days) * (365 / 12)]));
  return sum(Object.values(month)) > 0 ? { days, month } : null;
}

/** Splits an amount by weight into round pieces that add up exactly. What rounding leaves goes to the largest. */
function share(total, weights, step) {
  const all = sum(weights);
  if (!(all > 0)) return weights.map(() => 0);
  const parts = weights.map((weight) => Math.floor((total * weight) / all / step) * step);
  parts[weights.indexOf(Math.max(...weights))] += total - sum(parts);
  return parts;
}

/**
 * Amounts are per month, in centavos.
 * answers  one key of each list in ANSWERS, `family` (an amount, or undefined to keep the one saved)
 *          and `mine`: categories (c1) and goals (g1) whose amounts the person set by hand
 */
export function autoPlan(state, view, answers) {
  const main = mainIncome(state);
  if (!main) return { problem: 'Add an income that comes every week or every month first.' };
  const mine = new Set(answers.mine ?? []);
  const income = Math.round(sum(state.income, (s) => s.amount * (PAYS_A_MONTH[s.repeats] ?? 0)));
  const bills = Math.round(sum(state.bills.filter((b) => !b.paid && b.repeats !== 'never'), (b) => amountDue(b) * (b.repeats === 'weekly' ? 52 / 12 : 1)));
  const place = familyIn(state);
  const family = familyBill(state) ? 0 : answers.family ?? (place ? monthly(place) : 0);
  const rest = income - bills - family;
  const base = { main, income, bills, family, rest, pays: PAYS_A_MONTH[main.repeats] };
  if (rest <= 0) return { ...base, problem: `Your bills${family ? ' and family support' : ''} use up all of your income, so there is nothing left to split yet.` };

  const step = rest >= 200000 ? 1000 : 100; // to ₱10, or to ₱1 when there is little to split

  // Savings: goals with a target date ask for what they need, the others for what they had.
  let save = Math.floor((rest * ANSWERS.eager[answers.eager]) / step) * step;
  const open = view.goals.filter((g) => g.left > 0);
  const setGoals = open.filter((g) => mine.has(`g${g.id}`));
  const ours = open.filter((g) => !mine.has(`g${g.id}`));
  const jar = view.jar ? Math.round((view.jar.jar_amount * JARS_A_MONTH[view.jar.jar_every]) / 100) * 100 : 0;
  const fixedSavings = Math.min(rest, jar + sum(setGoals, (g) => g.plan ?? 0)); // the jar is saving too
  let room = Math.max(0, save - fixedSavings);
  const parts = share(room, ours.map((g) => g.suggested ?? g.plan ?? Math.ceil(g.left / 12)), step);
  const goals = ours.map((g, i) => ({ id: g.id, name: g.name, from: g.plan, plan: Math.min(parts[i], g.left) }));
  room -= sum(goals, (g) => g.plan);
  for (const goal of goals) { // one goal is nearly done: the others take what it doesn't need
    const more = Math.min(room, ours.find((g) => g.id === goal.id).left - goal.plan);
    goal.plan += more;
    room -= more;
  }
  if (!open.length && room > 0) {
    const month = bills + family + rest - save; // three months of living
    goals.push({ id: null, name: 'Emergency Fund', from: null, plan: room, target: Math.ceil((month * 3) / 100000) * 100000 });
  }
  save = fixedSavings + sum(goals, (g) => g.plan);

  // Everyday money: the usual parts, bent by how they live, then mostly by what they have really spent.
  const everyday = rest - save;
  const setOnes = state.categories.filter((c) => c !== place && mine.has(`c${c.id}`));
  const free = state.categories.filter((c) => c !== place && !mine.has(`c${c.id}`));
  const left = Math.max(0, everyday - sum(setOnes, monthly));
  const list = free.length || setOnes.length ? free : [{ id: null, name: 'Food', plan: null }, { id: null, name: 'Transport', plan: null }, { id: null, name: 'Fun', plan: null }, { id: null, name: 'Other', plan: null }];
  const kinds = list.map((c) => kindOf(c.name));
  const usual = kinds.map((kind) => (KINDS.find(([name]) => name === kind)[2] * (ANSWERS[kind]?.[answers[kind]] ?? 1)) / kinds.filter((k) => k === kind).length);
  const past = habits(state, rest / 4);
  const pastTotal = past ? sum(list, (c) => past.month[c.id] ?? 0) : 0;
  const all = sum(usual);
  const weights = pastTotal > 0 ? list.map((c, i) => 0.4 * (usual[i] / all) + 0.6 * ((past.month[c.id] ?? 0) / pastTotal)) : usual;
  const amounts = share(left, weights, step);
  const categories = list.map((c, i) => ({ id: c.id, name: c.name, from: c.plan == null ? null : monthly(c), plan: amounts[i] }));
  if (place ? family !== monthly(place) : family) categories.unshift({ id: place?.id ?? null, name: place?.name ?? 'Family Support', from: place ? monthly(place) : null, plan: family });

  return { ...base, save, jar, everyday, goals, categories, usually: Math.round(pastTotal / 100) * 100, done: !open.length, days: pastTotal > 0 ? past.days : 0, per_day: Math.floor(everyday / (365 / 12) / 100) * 100 };
}
