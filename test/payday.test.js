// Paydays on the 15th and 30th, pay that is added by itself, and the automatic budget.
import assert from 'node:assert/strict';
import { beforeEach, describe, it } from 'node:test';
import { createBudget } from '../src/budget.js';
import { openDatabase } from '../src/db.js';
import { remindersFor } from '../src/reminders.js';
import { ANSWERS, autoPlan } from '../public/autoplan.js';
import { addDays, nextPayday } from '../public/dates.js';
import { cycleAt, overview } from '../public/money.js';
import { noticesFor } from '../public/notices.js';

const P = (pesos) => pesos * 100;
let today; let b;
const open = () => { b.collect(); return b.getState().state; }; // what the server does each time
const walk = (source, from, count) => { const list = []; let date = from; for (let i = 0; i < count; i++) { date = nextPayday(source, date); list.push(date); } return list; };
const salary = { name: 'Salary', amount: P(17500), repeats: 'semimonthly', pay_days: '15,30', auto: true };
beforeEach(() => { today = '2027-01-10'; b = createBudget(openDatabase(':memory:', today), () => today); });

describe('paydays', () => {
  it('stay on the 15th and 30th all year, with the last day of February', () => {
    assert.deepEqual(walk({ repeats: 'semimonthly', pay_days: '15,30' }, '2027-01-10', 7), ['2027-01-15', '2027-01-30', '2027-02-15', '2027-02-28', '2027-03-15', '2027-03-30', '2027-04-15']);
    assert.deepEqual(walk({ repeats: 'semimonthly', pay_days: '15,31' }, '2028-02-15', 3), ['2028-02-29', '2028-03-15', '2028-03-31']);
  });
  it('are repaired for twice-a-month income saved before days could be chosen', () => {
    for (const pay_day of [15, 30]) assert.deepEqual(walk({ repeats: 'semimonthly', pay_day }, '2027-02-15', 3), ['2027-02-28', '2027-03-15', '2027-03-30']);
  });
  it('move to Friday when the person is paid before the weekend', () => {
    // 30 January 2027 is a Saturday, 15 August 2027 is a Sunday.
    assert.deepEqual(walk({ repeats: 'semimonthly', pay_days: '15,30', early: 1 }, '2027-01-15', 2), ['2027-01-29', '2027-02-15']);
    assert.equal(nextPayday({ repeats: 'semimonthly', pay_days: '15,30', early: 1 }, '2027-07-30'), '2027-08-13');
    assert.equal(nextPayday({ repeats: 'monthly', pay_days: '1', early: 1 }, '2027-04-15'), '2027-04-30'); // 1 May is a Saturday
  });
  it('start the budget again, with no gap and no overlap', () => {
    const settings = { cycle_type: 'semimonthly', pay_days: '15,30' };
    const span = (date) => { const c = cycleAt(settings, date); return [c.start, c.end]; };
    assert.deepEqual(span('2027-01-14'), ['2026-12-30', '2027-01-14']);
    assert.deepEqual(span('2027-02-28'), ['2027-02-28', '2027-03-14']);
    let end = '2026-12-29';
    for (let date = '2026-12-30'; date < '2028-04-01'; date = addDays(end, 1)) { const [start, last] = span(date); assert.equal(start, addDays(end, 1)); end = last; }
  });
  it('refuse days that make no sense', () => {
    for (const pay_days of ['15,15', '30,15', '0,15', '15,32', '15', 'x']) assert.throws(() => b.saveIncome(null, { ...salary, pay_days }), /two different days/);
  });
});

describe('pay that is added by itself', () => {
  it('comes in on payday once, dated that day, even if the app was closed', () => {
    b.saveIncome(null, salary);
    assert.equal(open().transactions.length, 0);
    today = '2027-01-17';
    open(); const state = open();
    assert.deepEqual(state.transactions.map((t) => [t.date, t.amount, t.auto_on]), [['2027-01-15', P(17500), '2027-01-15']]);
    assert.equal(state.income[0].next_date, '2027-01-30');
    assert.equal(overview(state).cash, P(17500));
    today = '2027-03-16';
    assert.deepEqual(open().transactions.map((t) => t.date), ['2027-03-15', '2027-02-28', '2027-02-15', '2027-01-30', '2027-01-15']);
  });
  it('is not added for someone who wants to be asked', () => {
    b.saveIncome(null, { ...salary, auto: false });
    today = '2027-01-15';
    assert.equal(open().transactions.length, 0);
    assert.deepEqual(remindersFor(open()), ['Salary is expected today']);
  });
  it('is not counted again on the day it is set up, or when it was already typed in', () => {
    today = '2027-01-15';
    b.saveIncome(null, salary);
    assert.equal(open().income[0].next_date, '2027-01-30');
    today = '2027-01-29';
    b.saveTransaction(null, { type: 'income', amount: P(17500), date: today, note: 'salary' });
    today = '2027-01-30';
    assert.equal(open().transactions.length, 1);
    assert.equal(open().income[0].next_date, '2027-02-15');
  });
  it('is asked about first when weekly pay is already due', () => {
    b.saveIncome(null, { name: 'Allowance', amount: P(500), repeats: 'weekly', next_date: today, auto: true });
    assert.equal(open().transactions.length, 0);
    b.receiveIncome(1, { amount: P(500), date: today });
    today = '2027-01-17';
    assert.equal(open().transactions.length, 2);
  });
  it('can be late, and is asked about until it is recorded', () => {
    b.saveIncome(null, salary);
    today = '2027-01-15';
    const [entry] = open().transactions;
    assert.deepEqual(noticesFor(open(), overview(open())).map((n) => n.title), ['Your Salary came in']);
    b.checkPay(entry.id, { answer: 'not_yet' });
    today = '2027-01-16';
    const state = open();
    assert.deepEqual([state.transactions.length, state.income[0].next_date], [0, '2027-01-15']);
    assert.deepEqual(noticesFor(state, overview(state)).map((n) => n.title), ['Did you receive your Salary?']);
    b.receiveIncome(1, { amount: P(17500), date: today });
    today = '2027-01-30';
    assert.deepEqual(open().transactions.map((t) => t.date), ['2027-01-30', '2027-01-16']);
  });
  it('can have another amount, and is only checked once', () => {
    b.saveIncome(null, salary);
    today = '2027-01-15';
    const [entry] = open().transactions;
    b.checkPay(entry.id, { answer: 'here', amount: P(16250) });
    assert.equal(overview(open()).cash, P(16250));
    assert.throws(() => b.checkPay(entry.id, { answer: 'not_yet' }), /already checked/);
  });
  it('removing an older payday never adds the later one twice', () => {
    b.saveIncome(null, salary);
    today = '2027-01-30';
    const older = open().transactions.at(-1);
    b.checkPay(older.id, { answer: 'not_yet' });
    assert.deepEqual([open().transactions.map((t) => t.date), open().income[0].next_date], [['2027-01-30'], '2027-02-15']);
  });
  it('goes into the chosen account, and undo never loses it', () => {
    b.saveAccount(null, { name: 'BPI', type: 'bank', use: 'everyday', balance: 0 });
    b.saveIncome(null, { ...salary, account_id: 1 });
    const { undo } = b.saveNote(null, { title: 'x', color: 'gold' });
    today = '2027-01-15';
    assert.equal(overview(open()).accounts[0].balance, P(17500));
    b.undo({ token: undo });
    assert.equal(overview(open()).accounts[0].balance, P(17500));
    assert.deepEqual(remindersFor(open()), ['Salary was added today']);
  });
});

describe('the automatic budget', () => {
  const answers = { eager: 'balanced', meals: 'mix', travel: 'commute', outings: 'sometimes' };
  const plan = (more = {}) => { const s = open(); return autoPlan(s, overview(s), { ...answers, ...more }); };
  beforeEach(() => {
    b.saveIncome(null, salary);
    b.saveBill(null, { name: 'Rent', amount: P(10000), due_date: '2027-02-01', repeats: 'monthly', kind: 'bill' });
  });
  it('adds up exactly for every mix of answers', () => {
    b.saveGoal(null, { name: 'Trip', target: P(5000) });
    b.saveGoal(null, { name: 'Laptop', target: P(40000), deadline: '2027-12-01' });
    for (const eager of Object.keys(ANSWERS.eager)) for (const meals of Object.keys(ANSWERS.meals)) for (const travel of Object.keys(ANSWERS.travel)) {
      for (const outings of Object.keys(ANSWERS.outings)) for (const family of [0, P(3333)]) {
        const p = plan({ eager, meals, travel, outings, family });
        const total = [...p.categories, ...p.goals].reduce((n, x) => n + x.plan, 0);
        assert.equal(p.bills + total, P(35000));
        assert.ok([...p.categories, ...p.goals].every((x) => x.plan >= 0));
      }
    }
  });
  it('saves 10, 20 or 30 percent of what is left after bills', () => {
    assert.deepEqual(['chill', 'balanced', 'all_in'].map((eager) => plan({ eager }).save), [P(2500), P(5000), P(7500)]);
  });
  it('gives more to what the person does more', () => {
    const amount = (more, name) => plan(more).categories.find((c) => c.name === name).plan;
    assert.ok(amount({ meals: 'out' }, 'Food') > amount({ meals: 'home' }, 'Food'));
    assert.ok(amount({ travel: 'ride' }, 'Transport') > amount({ travel: 'little' }, 'Transport'));
    assert.ok(amount({ outings: 'often' }, 'Fun') > amount({ outings: 'rarely' }, 'Fun'));
  });
  it('learns from real spending, and never from too little of it', () => {
    assert.equal(plan().days, 0);
    const before = plan().categories.find((c) => c.name === 'Transport').plan;
    const id = open().categories.find((c) => c.name === 'Transport').id;
    for (let i = 1; i <= 30; i++) b.saveTransaction(null, { type: 'expense', amount: P(200), date: addDays(today, -i), category_id: id, note: 'Grab' });
    assert.equal(plan().days, 30);
    assert.ok(plan().categories.find((c) => c.name === 'Transport').plan > before * 2);
  });
  it('is saved with the paydays as the budget cycle, and one undo puts everything back', () => {
    const before = open();
    const { undo, state } = b.saveAutoplan({ ...answers, family: P(2000), on: true });
    const v = overview(state);
    assert.deepEqual([v.cycle.start, v.cycle.end], ['2026-12-30', '2027-01-14']);
    assert.deepEqual(state.goals.map((g) => g.name), ['Emergency Fund']);
    assert.equal(state.categories.find((c) => c.name === 'Family Support').plan, P(2000));
    b.undo({ token: undo });
    assert.deepEqual(open(), before);
  });
  it('is worked out again on payday, but leaves amounts set by hand alone', () => {
    b.saveAutoplan({ ...answers, on: true });
    const food = open().categories.find((c) => c.name === 'Food');
    b.saveCategory(food.id, { name: 'Food', plan: P(4000), plan_every: 'month' });
    const travel = open().categories.find((c) => c.name === 'Transport');
    for (let i = 0; i < 25; i++) b.saveTransaction(null, { type: 'expense', amount: P(150), date: addDays(today, -i - 1), category_id: travel.id, note: '' });
    today = '2027-01-15';
    const state = open();
    assert.equal(state.categories.find((c) => c.name === 'Food').plan, P(4000));
    assert.ok(state.categories.find((c) => c.name === 'Transport').plan > travel.plan);
    assert.equal(state.settings.preferences.autoplan.updated, '2027-01-15');
    const total = [...state.categories, ...state.goals].reduce((n, x) => n + (x.plan ?? 0), 0);
    assert.equal(total, P(25000));
  });
  it('waits for the next pay when it is turned on between paydays', () => {
    b.saveSettings({ opening_cash: P(1000) });
    let v = overview(b.saveAutoplan({ ...answers, on: true }).state);
    assert.deepEqual([v.to_save, v.safe], [0, P(1000)]); // never "short" just for turning it on
    today = '2027-01-15';
    v = overview(open());
    assert.equal(v.to_save, P(2500));
    assert.deepEqual([v.cycle.start, v.until], ['2027-01-15', '2027-01-29']);
  });
  it('stops when turned off, and says so when bills take everything', () => {
    b.saveAutoplan({ ...answers, on: true });
    b.saveAutoplan({ on: false });
    today = '2027-01-15';
    assert.equal(open().settings.preferences.autoplan.updated, '2027-01-10');
    b.saveBill(null, { name: 'Loan', amount: P(30000), due_date: '2027-02-01', repeats: 'monthly', kind: 'bill' });
    assert.throws(() => b.saveAutoplan({ ...answers, on: true }), /use up all of your income/);
    assert.throws(() => b.saveAutoplan({ eager: 'nope', on: true }), /Choose one/);
  });
});

describe('the numbers after an audit', () => {
  const answers = { eager: 'balanced', meals: 'mix', travel: 'commute', outings: 'sometimes' };
  const rent = (amount, due_date, more = {}) => b.saveBill(null, { name: 'Rent', amount: P(amount), due_date, repeats: 'monthly', kind: 'bill', ...more });

  it('keeps part of this pay when the next one is smaller than its bills', () => {
    b.saveIncome(null, salary); rent(15000, '2027-02-01');
    b.saveAutoplan({ ...answers, on: true });
    today = '2027-01-15';
    const v = overview(open());
    assert.deepEqual([v.carry, v.safe], [P(7500), P(8000)]); // half of the rent, though it is due after the next payday
    assert.equal(v.safe, v.cash - v.reserved - v.carry - v.to_save);
  });
  it('never leaves someone short who spends exactly what it says', () => {
    let seed = 7; const random = (n) => (seed = (seed * 48271) % 2147483647) % n;
    for (let person = 0; person < 40; person++) {
      today = '2027-01-10'; b = createBudget(openDatabase(':memory:', today), () => today);
      const weekly = person % 4 === 0;
      b.saveIncome(null, weekly ? { name: 'Pay', amount: P(6000), repeats: 'weekly', next_date: '2027-01-15', auto: true } : { ...salary, early: person % 3 === 0 });
      for (let i = 0; i < 3; i++) b.saveBill(null, { name: `B${i}`, amount: P(1000 + random(4500)), due_date: addDays('2027-01-16', random(30)), repeats: 'monthly', kind: 'bill' });
      b.saveAutoplan({ ...answers, eager: ['chill', 'balanced', 'all_in'][person % 3], on: true });
      for (let day = 0; day < 240; day++) {
        today = addDays('2027-01-15', day);
        const state = open();
        for (const bill of state.bills) if (bill.due_date <= today) b.payBill(bill.id, { amount: bill.amount, date: today });
        if (!state.transactions.some((t) => t.auto_on === today)) continue;
        const v = overview(open());
        if (day > 62) assert.ok(v.safe >= -P(60), `person ${person} is short by ${-v.safe / 100} on ${today}`); // the first two months start from nothing
        for (const goal of v.goals) if (goal.still_to_save > 0 && goal.still_to_save <= v.cash) b.moveGoalMoney(goal.id, { direction: 'in', amount: goal.still_to_save });
        if (v.safe > 0) b.saveTransaction(null, { type: 'expense', amount: v.safe, date: today });
      }
    }
  });
  it('changes nothing for someone whose pay always covers its bills', () => {
    b.saveIncome(null, salary); rent(7000, '2027-02-01');
    today = '2027-01-15';
    assert.equal(overview(open()).carry, 0);
  });
  it('refuses to record a payday that is already in', () => {
    b.saveIncome(null, salary);
    today = '2027-01-15'; open();
    assert.throws(() => b.receiveIncome(1, { amount: P(17500), date: today }), /already in/);
  });
  it('knows pay typed in early even when the amount is a little different', () => {
    b.saveIncome(null, salary);
    today = '2027-01-15';
    b.saveTransaction(null, { type: 'income', amount: P(16250), date: '2027-01-14', note: 'Salary ' });
    assert.equal(overview(open()).cash, P(16250));
  });
  it('follows a raise and a new payday right away', () => {
    b.saveIncome(null, salary); b.saveAutoplan({ ...answers, on: true });
    b.saveIncome(1, { ...salary, amount: P(25000), pay_days: '10,25' });
    const state = open();
    assert.equal(state.settings.pay_days, '10,25');
    assert.equal([...state.categories, ...state.goals].reduce((n, x) => n + (x.plan ?? 0), 0), P(50000));
  });
  it('counts the jar as savings, and does not take one big buy for a habit', () => {
    b.saveIncome(null, salary); b.saveJar({ amount: 10000, every: 'day' });
    const plan = () => { const s = open(); return autoPlan(s, overview(s), { ...answers, family: 0 }); };
    const first = plan();
    assert.equal(first.save, P(7000));
    assert.equal(first.jar + [...first.goals, ...first.categories].reduce((n, x) => n + x.plan, 0), P(35000));
    const [food, other] = ['Food', 'Other'].map((name) => open().categories.find((c) => c.name === name).id);
    for (let i = 1; i <= 30; i++) b.saveTransaction(null, { type: 'expense', amount: P(200), date: addDays(today, -i), category_id: food });
    const before = plan().categories.find((c) => c.name === 'Other').plan;
    b.saveTransaction(null, { type: 'expense', amount: P(25000), date: addDays(today, -5), category_id: other, note: 'Phone' });
    assert.equal(plan().categories.find((c) => c.name === 'Other').plan, before);
  });
});
