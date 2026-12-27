import assert from 'node:assert/strict';
import { it } from 'node:test';
import { createBudget } from '../src/budget.js';
import { openDatabase } from '../src/db.js';
import { answer, readAmount, savePlan, suggestions } from '../public/assistant.js';
import { overview } from '../public/money.js';

const today = '2026-01-14'; // a Wednesday
const budget = createBudget(openDatabase(':memory:', today), () => today);
const { state } = budget.loadSample();
const view = overview(state);
const ask = (text) => answer(text, state, view);

it('reads amounts, and never mistakes "three months" for one', () => {
  assert.equal(readAmount('I spent ₱1,250.50 on food'), 125050);
  assert.equal(readAmount('buy a 7k phone in 3 months'), 700000);
  assert.equal(readAmount('over 3 months'), null);
});
it('drafts an expense and waits for a yes', () => {
  const { action } = ask('I spent ₱250 on food today.');
  assert.equal(action.type, 'transaction');
  assert.deepEqual([action.draft.amount, action.draft.date, action.draft.note], [25000, today, 'Food']);
  assert.equal(state.categories.find((c) => c.id === action.draft.category_id).name, 'Additional food orders');
  const weekend = ask('I spent 300 on lunch last Sunday').action.draft;
  assert.equal(weekend.date, '2026-01-11');
  assert.equal(state.categories.find((c) => c.id === weekend.category_id).name, 'Weekend meals');
});
it('flags an expense it is unsure about', () => {
  assert.equal(ask('I spent 99 on zzz').action.unsure, true);
});
it('matches a bill payment, in full or in part', () => {
  assert.equal(ask('I paid my electricity bill.').action.amount, 200000);
  const part = ask('I paid 500 for electricity');
  assert.equal(part.action.amount, 50000);
  assert.match(part.text, /₱1,500 left/);
});
it('checks a purchase without inventing fees', () => {
  assert.deepEqual(ask('Can I afford a ₱7,000 purchase?').purchase, { price: 700000, payments: 1 });
  assert.deepEqual(ask('Buy a ₱7,000 item on a three-month installment').purchase, { price: 700000, payments: 3 });
});
it('finds exactly enough to save 5,000, without touching vitamins', () => {
  const plan = savePlan(state, view, 500000);
  assert.equal(plan.action.categories.reduce((t, c) => t + c.cut, 0), 100000);
  assert.ok(!plan.action.categories.some((c) => c.name === 'Vitamins'));
  const after = budget.savePlans(plan.action).state;
  const result = overview(after);
  assert.deepEqual([result.to_save, result.unplanned], [500000, 0]);
  budget.savePlans({ categories: plan.action.categories.map((c) => ({ id: c.id, plan: c.from })), goals: plan.action.goals.map((g) => ({ id: g.id, plan: g.from })) });
});
it('suggests a gentler target when the goal is too much', () => {
  assert.match(savePlan(state, view, 1200000).title, /more comfortable/);
});
it('respects what it may look at', () => {
  assert.deepEqual(suggestions(state, view).map((s) => s.id).slice(0, 2), ['over-plan', 'commute']);
  const use = (preferences) => ({ ...state, settings: { ...state.settings, preferences: { ...state.settings.preferences, use: preferences } } });
  assert.deepEqual(suggestions(use({ history: false, goals: false }), view), []);
  assert.match(answer('I paid electricity', use({ bills: false }), view).text, /not allowed/);
});
it('copes with nonsense', () => {
  for (const text of ['', '???', 'save', 'paid', 'I paid 5', '₱', 'x'.repeat(5000)]) assert.ok(ask(text).text);
});
