// Where money may come from, and what happens when an earlier step is taken back.
import assert from 'node:assert/strict';
import { beforeEach, describe, it } from 'node:test';
import { createBudget } from '../src/budget.js';
import { openDatabase } from '../src/db.js';
import { answer, examples } from '../public/assistant.js';
import { afterDeleting, payingWarning, savingProblem, sourceFor, sourceProblem } from '../public/checks.js';
import { overview } from '../public/money.js';
import { useCurrency } from '../public/format.js';

const today = '2026-03-10';
let b;
const state = () => b.getState().state;
const view = () => overview(state());
const held = () => Object.fromEntries(view().accounts.map((a) => [a.name, a.balance]));
const account = (name, use, balance, type = 'bank') => { b.saveAccount(null, { name, type, use, balance }); return state().accounts.at(-1).id; };
const goal = (name, target, account_id = null) => { b.saveGoal(null, { name, target, account_id }); return state().goals.at(-1).id; };
beforeEach(() => { b = createBudget(openDatabase(':memory:', today), () => today); });

describe('money for savings', () => {
  it('cannot come from an account that does not have it', () => {
    const bpi = account('BPI', 'everyday', 500000); const gcash = account('GCash', 'everyday', 10000); const maya = account('Maya', 'savings', 0);
    const trip = goal('Trip', 1000000, maya);
    const before = state();
    assert.throws(() => b.moveGoalMoney(trip, { direction: 'in', amount: 200000, account_id: gcash }), /more than GCash has/);
    assert.deepEqual(state(), before);
    b.moveGoalMoney(trip, { direction: 'in', amount: 10000, account_id: gcash }); // all of it is fine
    b.moveGoalMoney(trip, { direction: 'in', amount: 200000, account_id: bpi });
    assert.deepEqual(held(), { BPI: 300000, GCash: 0, Maya: 210000 });
    assert.deepEqual([view().cash, view().protected_savings], [300000, 210000]);
  });
  it('cannot come from outside the accounts when nothing is there', () => {
    account('GCash', 'everyday', 50000);
    const trip = goal('Trip', 100000);
    assert.throws(() => b.moveGoalMoney(trip, { direction: 'in', amount: 100 }), /Choose the account/);
    b.saveTransaction(null, { type: 'income', amount: 7000, date: today });
    b.moveGoalMoney(trip, { direction: 'in', amount: 7000 });
    assert.equal(view().loose, 0);
  });
  it('can be split between goals in one step, all or nothing, with one undo', () => {
    const bpi = account('BPI', 'everyday', 500000); const maya = account('Maya', 'savings', 0);
    const [trip, fund] = [goal('Trip', 1000000, maya), goal('Fund', 1000000, maya)];
    const before = state();
    assert.throws(() => b.setAside({ moves: [{ goal_id: trip, amount: 300000 }, { goal_id: fund, amount: 300000 }], account_id: bpi }), /more than/);
    assert.deepEqual(state(), before);
    assert.throws(() => b.setAside({ moves: [] }), /at least one goal/);
    const { undo } = b.setAside({ moves: [{ goal_id: trip, amount: 100000 }, { goal_id: fund, amount: 200000 }], account_id: bpi });
    assert.deepEqual(held(), { BPI: 200000, Maya: 300000 });
    b.undo({ token: undo });
    assert.deepEqual(held(), { BPI: 500000, Maya: 0 });
  });
  it('still works for someone who has added no accounts', () => {
    b.saveSettings({ opening_cash: 5000 });
    const trip = goal('Trip', 100000);
    b.moveGoalMoney(trip, { direction: 'in', amount: 5000 });
    assert.throws(() => b.moveGoalMoney(trip, { direction: 'in', amount: 1 }), /current balance/);
  });
  it('follows the same rule for the jar', () => {
    account('BPI', 'everyday', 500000); const gcash = account('GCash', 'everyday', 1000);
    b.saveJar({ amount: 2000, every: 'day' });
    assert.throws(() => b.dropInJar({ date: today, account_id: gcash }), /more than GCash has/);
    assert.equal(view().jar.saved, 0);
  });
  it('goes back to where it is returned, and the total never changes', () => {
    const bpi = account('BPI', 'everyday', 500000); const gcash = account('GCash', 'everyday', 0); const maya = account('Maya', 'savings', 0);
    const trip = goal('Trip', 1000000, maya);
    const all = view().all_money;
    b.moveGoalMoney(trip, { direction: 'in', amount: 80000, account_id: bpi });
    b.moveGoalMoney(trip, { direction: 'out', amount: 30000, account_id: gcash });
    assert.deepEqual(held(), { BPI: 420000, GCash: 30000, Maya: 50000 });
    assert.equal(view().all_money, all);
  });
  it('says the same on the form, and starts from a place that has enough', () => {
    account('GCash', 'everyday', 10000);
    b.saveTransaction(null, { type: 'income', amount: 90000, date: today });
    const v = view(); const [gcash] = v.accounts;
    assert.equal(savingProblem({ left: 1e9 }, v, 'in')('200', { account_id: gcash.id }), 'GCash only has ₱100.');
    assert.equal(savingProblem({ left: 1e9 }, v, 'in')('200', { account_id: '' }), '');
    assert.match(sourceProblem(v, '', 95000), /Only ₱900 is outside/);
    assert.deepEqual([sourceFor(v, 5000), sourceFor(v, 20000)], [gcash.id, null]);
    assert.match(payingWarning(v, gcash.id, 20000), /^GCash only has ₱100\. Check the account/);
    assert.equal(payingWarning(v, gcash.id, 10000), '');
  });
});

describe('taking a transfer back', () => {
  it('is refused once that money has moved on, and allowed after that', () => {
    const cash = account('Cash', 'everyday', 50000, 'cash'); const maya = account('Maya', 'savings', 0);
    b.transfer({ from_id: cash, to_id: maya, amount: 10000, date: today });
    b.transfer({ from_id: maya, to_id: cash, amount: 10000, date: today });
    const [last, first] = state().transfers;
    assert.throws(() => b.deleteTransfer(first.id), /Maya has already used that money/);
    assert.deepEqual(held(), { Cash: 50000, Maya: 0 });
    b.deleteTransfer(last.id); b.deleteTransfer(first.id);
    assert.deepEqual(held(), { Cash: 50000, Maya: 0 });
  });
  it('protects what an everyday account has spent', () => {
    const bpi = account('BPI', 'everyday', 50000); const gcash = account('GCash', 'everyday', 0);
    b.transfer({ from_id: bpi, to_id: gcash, amount: 10000, date: today });
    b.saveTransaction(null, { type: 'expense', amount: 4000, date: today, account_id: gcash });
    assert.throws(() => b.deleteTransfer(state().transfers[0].id), /GCash has already used/);
  });
});

describe('deleting an older bill payment', () => {
  const pay = (date) => b.payBill(1, { amount: 20000, date });
  const due = () => view().due.map((x) => [x.bill.name, x.due, x.left]);
  beforeEach(() => {
    b.saveSettings({ opening_cash: 500000 });
    b.saveBill(null, { name: 'Rent', amount: 20000, due_date: '2026-01-10', repeats: 'monthly' });
    pay('2026-01-10'); pay('2026-02-10');
  });
  it('makes that month unpaid again and leaves the later ones alone', () => {
    const jan = state().transactions.find((t) => t.bill_due === '2026-01-10');
    const { undo } = b.deleteTransaction(jan.id);
    assert.deepEqual(due(), [['Rent', '2026-01-10', 20000], ['Rent', '2026-03-10', 20000]]);
    const old = state().bills.find((x) => x.due_date === '2026-01-10');
    b.payBill(old.id, { amount: 20000, date: today });
    assert.deepEqual(due(), [['Rent', '2026-03-10', 20000]]);
    assert.equal(undo.length > 0, true);
  });
  it('asks only for the missing part when a payment was lowered', () => {
    const jan = state().transactions.find((t) => t.bill_due === '2026-01-10');
    b.saveTransaction(jan.id, { ...jan, note: 'same amount' });
    assert.equal(due().length, 1);
    b.saveTransaction(jan.id, { ...jan, amount: 15000 });
    assert.deepEqual(due()[0], ['Rent', '2026-01-10', 5000]);
  });
  it('still just moves the bill back when it was the latest payment', () => {
    b.deleteTransaction(state().transactions.find((t) => t.bill_due === '2026-02-10').id);
    assert.deepEqual([state().bills.length, state().bills[0].due_date], [1, '2026-02-10']);
  });
});

describe('smaller checks', () => {
  it('refuses an installment that would have payments of nothing', () => {
    assert.throws(() => b.saveBill(null, { kind: 'installment', name: 'P', price: 3, payments: 5, due_date: today }), /too small/);
    b.saveBill(null, { kind: 'installment', name: 'P', price: 5, payments: 5, due_date: today });
    b.saveSettings({ currency: 'USD' }, { rate: () => 1 / 64 });
    assert.ok(state().bills[0].total >= 5);
  });
  it('refuses preferences and lists of the wrong kind', () => {
    for (const preferences of [{ commute_fare: 'abc' }, { late_trips: -5 }, { ride_minutes: 1.5 }, { meals: 'a'.repeat(61) }]) assert.throws(() => b.saveSettings({ preferences }), { status: 400 });
    b.saveSettings({ preferences: { commute_fare: null, late_trips: 3, meals: 'Lunch', use: { bills: false } } });
    assert.throws(() => b.savePlans({ categories: [null], goals: [] }), { status: 400 });
    assert.throws(() => b.setUp({ income: [null] }), { status: 400 });
  });
  it('does not record an amount typed in another currency', () => {
    const ask = (text) => answer(text, state(), view());
    for (const text of ['I spent $20 on food', 'spent 20 dollars on food', 'I spent €5 on food', 'I earned 500 yen']) assert.equal(ask(text).action, null, text);
    for (const text of ['I spent ₱20 on food', 'I spent 20 pesos on food', 'spent 1.5k on food', 'I spent 20 on food']) assert.equal(ask(text).action.type, 'transaction', text);
    b.saveSettings({ currency: 'USD' }); useCurrency('USD');
    assert.equal(ask('I spent $20 on food').action.draft.amount, 2000);
    assert.equal(ask('I spent ₱20 on food').action, null);
    assert.deepEqual(examples('USD')[0], 'I spent $5 on food today');
    assert.equal(ask(examples('USD')[0]).action.draft.amount, 500);
    useCurrency('PHP');
  });
});

describe('deleting a goal', () => {
  it('leaves its money in the savings account and changes no balance', () => {
    const bpi = account('BPI', 'everyday', 500000); const gcash = account('GCash', 'everyday', 0); const maya = account('Maya', 'savings', 90000);
    b.saveGoal(null, { name: 'Trip', target: 1000000, saved: 60000, account_id: maya });
    const trip = state().goals.at(-1).id;
    b.moveGoalMoney(trip, { direction: 'in', amount: 80000, account_id: bpi });
    b.moveGoalMoney(trip, { direction: 'out', amount: 30000, account_id: gcash });
    const before = view(); const kept = held();
    assert.match(afterDeleting(before, before.goals[0]), /₱1,100 saved stays in Maya/);
    b.deleteGoal(trip);
    const after = view();
    assert.deepEqual(held(), kept);
    assert.deepEqual([after.cash, after.all_money, after.loose, after.net], [before.cash, before.all_money, before.loose, before.net]);
    const place = after.accounts.find((a) => a.id === maya);
    assert.deepEqual([place.for_goals, place.free, after.protected_savings], [0, place.balance, 0]);
    assert.deepEqual(state().transfers.map((t) => [t.from_id, t.to_id, t.amount]).sort(), [[bpi, maya, 80000], [maya, gcash, 30000]].sort());
    b.transfer({ from_id: maya, to_id: bpi, amount: place.free, date: today }); // and all of it can be moved out to spend
    assert.equal(held().Maya, 0);
    assert.equal(view().cash, before.cash + place.free);
  });
  it('lets a new goal use the money that stayed', () => {
    const bpi = account('BPI', 'everyday', 500000); const maya = account('Maya', 'savings', 0);
    const trip = goal('Trip', 100000, maya);
    b.moveGoalMoney(trip, { direction: 'in', amount: 50000, account_id: bpi });
    b.deleteGoal(trip);
    b.saveGoal(null, { name: 'Laptop', target: 100000, saved: 50000, account_id: maya });
    assert.deepEqual([held(), view().goals[0].saved, view().cash], [{ BPI: 450000, Maya: 50000 }, 50000, 450000]);
  });
  it('does the same for the jar', () => {
    const bpi = account('BPI', 'everyday', 500000); const maya = account('Maya', 'savings', 0);
    b.saveJar({ amount: 5000, every: 'day', account_id: maya });
    b.dropInJar({ date: today, account_id: bpi });
    b.deleteGoal(view().jar.id);
    assert.deepEqual([held(), view().cash], [{ BPI: 495000, Maya: 5000 }, 495000]);
  });
  it('gives back money that was only set aside', () => {
    const bpi = account('BPI', 'everyday', 500000);
    const trip = goal('Trip', 100000);
    b.moveGoalMoney(trip, { direction: 'in', amount: 50000, account_id: bpi });
    assert.match(afterDeleting(view(), view().goals[0]), /returns to your balance/);
    b.deleteGoal(trip);
    assert.deepEqual([held(), view().cash], [{ BPI: 500000 }, 500000]);
  });
});
