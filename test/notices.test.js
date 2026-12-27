// What the bell shows, and when something counts as new.
import assert from 'node:assert/strict';
import { beforeEach, describe, it } from 'node:test';
import { createBudget } from '../src/budget.js';
import { openDatabase } from '../src/db.js';
import { overview } from '../public/money.js';
import { noticesFor } from '../public/notices.js';

let today;
let b;
const list = () => { const { state } = b.getState(); return noticesFor(state, overview(state)); };
const bill = (name, due) => b.saveBill(null, { name, amount: 100000, due_date: due, repeats: 'monthly' });
beforeEach(() => { today = '2026-03-10'; b = createBudget(openDatabase(':memory:', today), () => today); });

describe('the bell', () => {
  it('is empty when nothing needs doing', () => {
    bill('Rent', '2026-03-14'); // four days away
    assert.deepEqual(list(), []);
  });
  it('lists what is late first, then what is soon', () => {
    bill('Water', '2026-03-13'); bill('Rent', '2026-03-08'); bill('Internet', '2026-03-10');
    b.saveNote(null, { title: 'Call the bank', date: today });
    assert.deepEqual(list().map((n) => n.title), ['Rent', 'Internet', 'Call the bank', 'Water']);
    assert.match(list()[0].text, /2 days overdue/);
  });
  it('counts a bill as new again once it is due, and drops it when paid', () => {
    bill('Rent', '2026-03-12');
    const [soon] = list();
    today = '2026-03-11'; assert.equal(list()[0].key, soon.key);
    today = '2026-03-12'; assert.notEqual(list()[0].key, soon.key);
    b.payBill(b.getState().state.bills[0].id, { amount: 100000, date: today });
    assert.deepEqual(list(), []);
  });
  it('asks about a payday and points out a budget that was passed', () => {
    b.saveIncome(null, { name: 'Salary', amount: 500000, repeats: 'monthly', next_date: today });
    const food = b.getState().state.categories[0];
    b.saveCategory(food.id, { ...food, plan: 10000, plan_every: 'month' });
    b.saveTransaction(null, { type: 'expense', amount: 12500, date: today, category_id: food.id });
    const [pay, over] = list();
    assert.equal(pay.title, 'Did you receive your Salary?');
    assert.deepEqual([over.title, over.text], [food.name, '₱25 over its budget']);
  });
});
