// The balance line at the top of Home: what the records say happened, and where the plan leads.
import assert from 'node:assert/strict';
import { beforeEach, describe, it } from 'node:test';
import { createBudget } from '../src/budget.js';
import { openDatabase } from '../src/db.js';
import { balanceDays, budgetMood, overview, spendingPace } from '../public/money.js';

const today = '2026-03-10';
let b;
const state = () => b.getState().state;
const look = () => { const s = state(); const view = overview(s); return { view, ...balanceDays(s, view) }; };
const bill = (name, amount, due_date) => b.saveBill(null, { name, kind: 'bill', amount, due_date, repeats: 'monthly' });
beforeEach(() => { b = createBudget(openDatabase(':memory:', today), () => today); });

describe('the balance until payday', () => {
  it('rebuilds past days from the records and ends on today’s balance', () => {
    b.saveSettings({ opening_cash: 100000 });
    b.saveTransaction(null, { type: 'income', amount: 500000, date: '2026-03-02' });
    b.saveTransaction(null, { type: 'expense', amount: 40000, date: '2026-03-05' });
    const { past, view, start } = look();
    const on = (date) => past.find((d) => d.date === date)?.amount;
    assert.equal(start, '2026-03-01');
    assert.deepEqual([past[0].date, on('2026-03-02'), on('2026-03-04'), on('2026-03-05')], ['2026-03-02', 600000, 600000, 560000]);
    assert.equal(past.at(-1).amount, view.cash);
  });
  it('starts today when nothing was recorded earlier in the cycle', () => {
    b.saveSettings({ opening_cash: 100000 });
    const { past, start } = look();
    assert.deepEqual([start, past.length], [today, 1]);
  });
  it('drops on the day a bill is due and uses up the plan by payday', () => {
    b.saveSettings({ opening_cash: 1000000 });
    bill('Rent', 400000, '2026-03-20');
    const { ahead, out, view } = look();
    const at = (date) => ahead.find((d) => d.date === date).amount;
    assert.equal(ahead[0].amount, view.cash);
    assert.ok(at('2026-03-19') - at('2026-03-20') >= 400000);
    assert.equal(ahead.at(-1).amount, 0);
    assert.equal(out, null);
    assert.equal(budgetMood(view), 'track');
  });
  it('says when the money runs out', () => {
    b.saveSettings({ opening_cash: 100000 });
    bill('Rent', 400000, '2026-03-20');
    const { out, view } = look();
    assert.equal(out, '2026-03-20');
    assert.equal(budgetMood(view), 'short');
  });
  it('is tight when little is free, or a bill is overdue', () => {
    b.saveSettings({ opening_cash: 1000000 });
    bill('Rent', 850000, '2026-03-20');
    assert.equal(budgetMood(look().view), 'tight');
    b = createBudget(openDatabase(':memory:', today), () => today);
    b.saveSettings({ opening_cash: 1000000 });
    bill('Water', 10000, '2026-03-08');
    assert.equal(budgetMood(look().view), 'tight');
  });
});

describe('the pace of everyday spending', () => {
  const view = (plan, spent) => ({ everyday_plan: plan, everyday_spent: spent, cycle: { start: '2026-03-01' }, until: '2026-03-31' });
  it('compares what is used with how much of the cycle is gone', () => {
    assert.equal(spendingPace(view(0, 0), today), null);
    assert.equal(spendingPace(view(100000, 30000), today).mood, 'track');
    assert.equal(spendingPace(view(100000, 60000), today).mood, 'tight');
    assert.deepEqual([spendingPace(view(100000, 120000), today).mood, spendingPace(view(100000, 120000), today).left], ['short', -20000]);
  });
});
