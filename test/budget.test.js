import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, it } from 'node:test';
import { createApp } from '../src/app.js';
import { answer } from '../public/assistant.js';
import { amountProblem, parseMoney } from '../public/format.js';
import { cycleEnded, savingWarning, transactionWarning } from '../public/checks.js';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { openAccounts } from '../src/accounts.js';
import { nextDate, startOfWeek, todayIn } from '../src/dates.js';
import { calendarDays, lookAhead, monthGrid } from '../public/calendar-data.js';
import { jarBy, overview, purchase, splitPayments, obligations } from '../public/money.js';
import { openDatabase } from '../src/db.js';
import { openDatabase as openOldDatabase } from './v3-db.js';
import { openDatabase as openVersion5 } from './v5-db.js';
import { openDatabase as openVersion6 } from './v6-db.js';

// Every test runs on Wednesday 14 January 2026 with a fresh temporary
// folder, signed in as "tester".
let today;
let server;
let accounts;
let folder;
let base;
let cookie; // the signed-in person's session

async function api(method, path, body, headers = {}) {
  const response = await fetch(base + path, {
    method, headers: { 'Content-Type': 'application/json', cookie, ...headers },
    body: method === 'GET' ? undefined : JSON.stringify(body ?? {}),
  });
  const setCookie = response.headers.get('set-cookie');
  return { status: response.status, data: await response.json(), setCookie, session: setCookie?.split(';')[0] };
}
const PASSWORD = 'correct-horse-battery';
const signUp = (username, extra) => api('POST', '/api/signup', { first_name: 'Test', username, email: `${username}@example.com`, password: PASSWORD, ...extra });
const state = async () => (await api('GET', '/api/state')).data.state;
const view = async () => overview(await state());
const spend = (amount, extra = {}) =>
  api('POST', '/api/transactions', { type: 'expense', amount, date: '2026-01-14', category_id: 1, ...extra });
const earn = (amount) => api('POST', '/api/transactions', { type: 'income', amount, date: '2026-01-13' });
const P = (pesos) => pesos * 100;

async function start(options = {}) {
  accounts = openAccounts(folder, () => today);
  server = createApp({ accounts, ...options });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  base = `http://localhost:${server.address().port}`;
}
function stop() {
  server.closeAllConnections();
  server.close();
  accounts.close();
}

beforeEach(async () => {
  today = '2026-01-14';
  cookie = '';
  folder = mkdtempSync(join(tmpdir(), 'montra-'));
  await start();
  cookie = (await signUp('tester')).session;
});
afterEach(() => { stop(); rmSync(folder, { recursive: true, force: true }); });

describe('dates', () => {
  it('finds the start of the week', () => {
    assert.equal(startOfWeek('2026-01-18', 1), '2026-01-12');
    assert.equal(startOfWeek('2026-01-14', 0), '2026-01-11');
  });
  it('uses the date in Manila, not the server\u2019s', () => {
    assert.equal(todayIn('Asia/Manila', new Date('2026-01-14T17:00:00Z')), '2026-01-15');
  });
  it('steps repeating dates correctly', () => {
    assert.equal(nextDate('2026-01-31', 'monthly', 31), '2026-02-28');
    assert.equal(nextDate('2026-02-28', 'monthly', 31), '2026-03-31');
    assert.equal(nextDate('2026-12-15', 'monthly'), '2027-01-15');
    assert.equal(nextDate('2026-01-15', 'semimonthly'), '2026-01-30');
    assert.equal(nextDate('2026-01-30', 'semimonthly'), '2026-02-15');
  });
});

describe('the sample month', () => {
  beforeEach(async () => { assert.equal((await api('POST', '/api/sample')).status, 200); });

  it('matches the brief: 35,000 in, only rent paid, 28,000 in cash', async () => {
    const v = await view();
    assert.equal(v.received, P(35000));
    assert.equal(v.spent, P(7000));
    assert.equal(v.cash, P(28000));
    assert.equal(v.reserved, P(12100)); // electricity, meal plan, load, Netflix
    assert.equal(v.to_save, P(4000));
    assert.equal(v.safe, P(11900));
    assert.equal(v.everyday_plan, P(11900));
    assert.equal(v.unplanned, 0);
    assert.equal(v.bills_plan + v.everyday_plan + v.savings_plan, P(35000));
    assert.equal(v.protected_savings, P(22500));
  });
  it('works on every day of the year', async () => {
    for (let month = 1; month <= 12; month++) for (const day of ['01', '04', '05', '15', '28']) {
      today = `2026-${String(month).padStart(2, '0')}-${day}`;
      await api('POST', '/api/erase');
      await api('POST', '/api/sample');
      const v = await view();
      assert.deepEqual([v.cash, v.safe, v.unplanned], [P(28000), P(11900), 0], today);
    }
  });
  it('does not count a bill twice: paying it leaves safe-to-spend alone', async () => {
    const bill = (await state()).bills.find((b) => b.name === 'Electricity');
    await api('POST', `/api/bills/${bill.id}/pay`, { amount: P(2000), date: today });
    const v = await view();
    assert.deepEqual([v.cash, v.reserved, v.safe], [P(26000), P(10100), P(11900)]);
  });
  it('does not count savings twice: a planned contribution leaves safe-to-spend alone', async () => {
    const { goals: [goal], accounts } = await state();
    const bpi = accounts.find((a) => a.name === 'BPI Payroll').id;
    await api('POST', `/api/goals/${goal.id}/moves`, { direction: 'in', amount: P(2500), account_id: bpi });
    const v = await view();
    assert.deepEqual([v.cash, v.to_save, v.safe, v.protected_savings, v.spent], [P(25500), P(1500), P(11900), P(25000), P(7000)]);
  });
  it('takes everyday spending off safe-to-spend', async () => {
    await spend(P(250), { category_id: null });
    assert.equal((await view()).safe, P(11650));
  });
  it('never replaces existing records', async () => {
    assert.equal((await api('POST', '/api/sample')).status, 409);
  });
  it('moves everything on when the next salary arrives', async () => {
    today = '2026-02-10';
    const [salary] = (await state()).income;
    await api('POST', `/api/income/${salary.id}/receive`, { amount: P(35000), date: today });
    assert.equal((await state()).income[0].next_date, '2026-03-10');
    assert.equal((await view()).until, '2026-03-09');
  });
});

describe('bills, subscriptions and installments', () => {
  const add = (extra) => api('POST', '/api/bills', { name: 'Internet', amount: P(500), due_date: '2026-01-15', repeats: 'monthly', ...extra });
  const pay = (amount, id = 1) => api('POST', `/api/bills/${id}/pay`, { amount, date: today });

  it('keeps part payments on the same due date until it is fully paid', async () => {
    await earn(P(1000));
    await add();
    await pay(P(200));
    let s = await state();
    assert.equal(s.bills[0].due_date, '2026-01-15');
    assert.equal(overview(s).reserved, P(300));
    assert.equal((await pay(P(400))).status, 400);
    await pay(P(300));
    s = await state();
    assert.deepEqual([s.bills[0].due_date, s.bills[0].payments_made], ['2026-02-15', 1]);
    assert.equal(overview(s).cash, P(500));
  });
  it('becomes due again when its payment is deleted', async () => {
    await add();
    await pay(P(500));
    await api('DELETE', `/api/transactions/${(await state()).transactions[0].id}`);
    const { bills: [bill] } = await state();
    assert.deepEqual([bill.due_date, bill.payments_made, bill.paid], ['2026-01-15', 0, 0]);
  });
  it('carries part payments to a new due date', async () => {
    await add();
    await pay(P(200));
    await api('PUT', '/api/bills/1', { name: 'Internet', amount: P(500), due_date: '2026-01-20', repeats: 'monthly' });
    assert.equal((await view()).reserved, P(300));
  });
  it('splits installments exactly and stops after the last one', async () => {
    assert.deepEqual(splitPayments(P(7000), 3), [233334, 233333, 233333]);
    await api('POST', '/api/bills', { kind: 'installment', name: 'Phone', price: P(7000), payments: 3, due_date: '2026-01-20' });
    for (const amount of [233334, 233333, 233333]) assert.equal((await pay(amount)).status, 200);
    const s = await state();
    assert.equal(s.bills[0].paid, 1);
    assert.equal(overview(s).spent, P(7000));
    assert.equal((await pay(1)).status, 409);
  });
  it('counts every repeat before the next income', async () => {
    await api('POST', '/api/income', { name: 'Pay', amount: P(100), repeats: 'monthly', next_date: '2026-02-01' });
    await add({ repeats: 'weekly', due_date: '2026-01-15' });
    assert.deepEqual(obligations(await state(), '2026-01-31').map((o) => o.due), ['2026-01-15', '2026-01-22', '2026-01-29']);
    assert.equal((await view()).reserved, P(1500));
  });
  it('keeps overdue bills reserved', async () => {
    await add({ due_date: '2026-01-02', repeats: 'never' });
    assert.equal((await view()).reserved, P(500));
  });
});

describe('money cycles', () => {
  const cycle = async (settings) => {
    const { status, data } = await api('PUT', '/api/settings', settings);
    return status === 200 ? overview(data.state).cycle : status;
  };
  it('supports weekly, twice-monthly, monthly, irregular and custom', async () => {
    const span = (c) => [c.start, c.end];
    assert.deepEqual(span(await cycle({ cycle_type: 'weekly' })), ['2026-01-12', '2026-01-18']);
    assert.deepEqual(span(await cycle({ cycle_type: 'semimonthly' })), ['2026-01-01', '2026-01-15']);
    assert.deepEqual(span(await cycle({ cycle_type: 'monthly', cycle_day: 25 })), ['2025-12-25', '2026-01-24']);
    assert.deepEqual(span(await cycle({ cycle_type: 'custom', cycle_start: '2026-01-10', cycle_end: '2026-02-20' })), ['2026-01-10', '2026-02-20']);
    assert.deepEqual(span(await cycle({ cycle_type: 'irregular', cycle_start: '2026-01-14', cycle_end: '2026-03-01' })), ['2026-01-14', '2026-03-01']);
    assert.equal(await cycle({ cycle_type: 'custom', cycle_start: '2026-02-10', cycle_end: '2026-01-01' }), 400);
  });
});

describe('goals', () => {
  it('estimates the finish and the amount needed to be on time', async () => {
    await api('POST', '/api/goals', { name: 'Trip', target: P(6000), plan: P(1000), deadline: '2026-04-30' });
    const [goal] = (await view()).goals;
    assert.deepEqual([goal.finish.slice(0, 7), goal.late, goal.suggested], ['2026-06', true, P(1500)]);
  });
  it('protects money saved earlier without lowering cash', async () => {
    await earn(P(1000));
    await api('POST', '/api/goals', { name: 'Fund', target: P(6000), saved: P(2000) });
    const v = await view();
    assert.deepEqual([v.cash, v.protected_savings], [P(1000), P(2000)]);
  });
  it('does not allow taking out more than was saved', async () => {
    await api('POST', '/api/goals', { name: 'Trip', target: P(400) });
    assert.equal((await api('POST', '/api/goals/1/moves', { direction: 'out', amount: 1 })).status, 400);
  });
});

describe('purchases', () => {
  it('uses only the fees that were typed', async () => {
    await api('POST', '/api/sample');
    const plain = purchase(await state(), { price: P(7000), payments: 3 });
    assert.deepEqual([plain.total, plain.first, plain.monthly_before, plain.monthly_after], [P(7000), 233334, P(11900), P(11900) - 233334]);
    assert.equal(purchase(await state(), { price: P(7000), fees: P(300), payments: 3 }).total, P(7300));
    assert.equal(purchase(await state(), { price: P(7000) }).safe_after, P(4900));
  });
});

describe('notes and calendar', () => {
  const note = (extra) => ({ title: 'Buy a gift', body: 'For Mama', date: '2026-01-20', color: 'rose', ...extra });

  it('adds, moves, completes and deletes notes', async () => {
    assert.equal((await api('POST', '/api/notes', note())).status, 200);
    await api('PUT', '/api/notes/1', note({ date: null, done: true }));
    const [saved] = (await state()).notes;
    assert.deepEqual([saved.title, saved.date, saved.done], ['Buy a gift', null, 1]);
    const { data } = await api('DELETE', '/api/notes/1');
    assert.equal(data.state.notes.length, 0);
    await api('POST', '/api/undo', { token: data.undo });
    assert.equal((await state()).notes.length, 1);
  });
  it('checks note details', async () => {
    assert.ok((await api('POST', '/api/notes', note({ title: ' ' }))).data.fields.title);
    assert.ok((await api('POST', '/api/notes', note({ body: 'x'.repeat(501) }))).data.fields.body);
    assert.ok((await api('POST', '/api/notes', note({ date: '2026-02-30' }))).data.fields.date);
    assert.equal((await api('POST', '/api/notes', note({ color: 'red;}' }))).status, 400);
  });
  it('never mixes notes between people', async () => {
    await api('POST', '/api/notes', note());
    cookie = (await signUp('another')).session;
    assert.equal((await state()).notes.length, 0);
    assert.equal((await api('DELETE', '/api/notes/1')).status, 404);
  });
  it('puts bills, income, goals and notes on the right days', async () => {
    await api('POST', '/api/sample');
    const days = calendarDays(await state(), '2026-01-01', '2026-02-28');
    assert.deepEqual(days.get('2026-01-17').bills.map((b) => b.bill.name), ['Electricity']);
    assert.deepEqual(days.get('2026-02-17').bills.map((b) => b.bill.name), ['Electricity']); // next month too
    assert.equal(days.get('2026-02-10').income[0].source.name, 'Salary');
    assert.equal(days.get('2026-01-11').spent, P(7000));
    assert.equal(days.get('2026-01-20').notes[0].title, 'Dinner with friends');
    const s = await state();
    assert.deepEqual(lookAhead(s, overview(s)).map((x) => [x.kind, x.days]), [['note', 2], ['income', 27], ['goal', 212]]);
  });
  it('builds whole weeks for a month', () => {
    const grid = monthGrid('2026-02', 1);
    assert.deepEqual([grid[0], grid.at(-1), grid.length], ['2026-01-26', '2026-03-01', 35]);
    assert.equal(monthGrid('2026-02', 0).length, 28); // 1 February 2026 is a Sunday
  });
  it('adds notes to a file from the version before', async () => {
    const file = join(folder, 'v4.db');
    const db = openVersion5(file, today);
    db.exec("DROP TABLE notes; INSERT INTO goals (name, target) VALUES ('Trip', 100); PRAGMA user_version = 4");
    db.close();
    const again = openDatabase(file, today);
    assert.equal(again.prepare('SELECT COUNT(*) AS n FROM notes').get().n, 0);
    assert.equal(again.prepare('SELECT name FROM goals').get().name, 'Trip');
    again.close();
  });
});

describe('accounts and net savings', () => {
  const add = (name, balance, use = 'everyday', extra = {}) => api('POST', '/api/accounts', { name, type: 'bank', use, balance, ...extra });
  const named = (v, name) => v.accounts.find((a) => a.name === name);
  const id = async (name) => named(await view(), name).id;

  it('adds up in the sample month, with money held for family left out', async () => {
    await api('POST', '/api/sample');
    const v = await view();
    assert.deepEqual(v.accounts.map((a) => a.balance / 100), [18000, 4500, 5000, 19500, 6500, 2000]);
    assert.deepEqual([v.loose, v.loose_goals, v.all_money, v.not_counted, v.net], [0, 0, P(55500), P(5000), P(38400)]);
    assert.equal(v.net_savings_part + v.net_everyday_part, v.net);
  });
  it('turning an account off changes net savings only', async () => {
    await api('POST', '/api/sample');
    const before = await view();
    await api('PUT', `/api/accounts/${await id('GCash')}`, { counted: false });
    const v = await view();
    assert.deepEqual([v.net, v.safe, v.cash], [before.net - P(6500), before.safe, before.cash]);
    await api('PUT', `/api/accounts/${await id('GCash')}`, { counted: true });
    assert.equal((await view()).net, before.net);
  });
  it('gives net savings without any accounts', async () => {
    await earn(P(1000));
    const v = await view();
    assert.deepEqual([v.net, v.loose], [P(1000), P(1000)]);
  });
  it('takes a new everyday account from money already recorded before adding more', async () => {
    await earn(P(1000));
    await add('GCash', P(600));
    let v = await view();
    assert.deepEqual([v.cash, v.loose, v.net], [P(1000), P(400), P(1000)]);
    await add('BPI', P(900));
    v = await view();
    assert.deepEqual([v.cash, v.loose, v.net], [P(1500), 0, P(1500)]);
  });
  it('adds savings without making them spendable', async () => {
    await earn(P(1000));
    await add('BDO', P(5000), 'savings');
    const v = await view();
    assert.deepEqual([v.cash, v.safe, v.net], [P(1000), P(1000), P(6000)]);
  });
  it('does not count goal money twice when its account is chosen', async () => {
    await earn(P(1000));
    await api('POST', '/api/goals', { name: 'Trip', target: P(5000), saved: P(2000) });
    const [goal] = (await state()).goals;
    await add('BDO', P(3000), 'savings', { goal_ids: [goal.id] });
    let v = await view();
    assert.deepEqual([named(v, 'BDO').balance, named(v, 'BDO').free, v.net, v.cash], [P(3000), P(1000), P(4000), P(1000)]);
    await add('GCash', P(1000));
    await api('POST', `/api/goals/${goal.id}/moves`, { direction: 'in', amount: P(500), account_id: await id('GCash') });
    v = await view();
    assert.deepEqual([named(v, 'BDO').balance, named(v, 'GCash').balance, v.cash, v.net], [P(3500), P(500), P(500), P(4000)]);
    // Moving the goal to another account takes its money along.
    await add('Maya', 0, 'savings');
    await api('PUT', `/api/goals/${goal.id}`, { name: 'Trip', target: P(5000), account_id: await id('Maya') });
    v = await view();
    assert.deepEqual([named(v, 'BDO').balance, named(v, 'Maya').balance, v.net], [P(1000), P(2500), P(4000)]);
    assert.ok((await api('POST', '/api/transfers', { from_id: await id('Maya'), to_id: await id('GCash'), amount: P(100), date: today })).data.fields.amount);
  });
  it('a transfer is not income or spending, but its fee is', async () => {
    await add('BPI', P(2000));
    await add('GCash', P(100));
    await add('BDO', P(500), 'savings');
    const [bpi, gcash, bdo] = [await id('BPI'), await id('GCash'), await id('BDO')];
    const move = (from_id, to_id, amount, fee) => api('POST', '/api/transfers', { from_id, to_id, amount, fee, date: today });
    await move(bpi, gcash, P(1000), P(15));
    let v = await view();
    assert.deepEqual([named(v, 'BPI').balance, named(v, 'GCash').balance, v.spent, v.received, v.cash, v.loose], [P(985), P(1100), P(15), 0, P(2085), 0]);
    await move(gcash, bdo, P(100));
    v = await view();
    assert.deepEqual([v.cash, named(v, 'BDO').balance, v.net, v.loose], [P(1985), P(600), P(2585), 0]);
    await move(bdo, gcash, P(200), P(10));
    v = await view();
    assert.deepEqual([v.cash, named(v, 'BDO').balance, named(v, 'GCash').balance, v.net, v.loose], [P(2185), P(390), P(1200), P(2575), 0]);
    assert.ok((await move(bpi, bpi, P(1))).data.fields.to_id);
    assert.ok((await move(bpi, gcash, P(99999))).data.fields.amount);
    assert.ok((await move(bdo, bdo + 99, P(1))).status === 404);
  });
  it('checks a balance: corrects it, or records what was missed', async () => {
    await add('GCash', P(1000));
    const gcash = await id('GCash');
    const check = (balance, how) => api('POST', `/api/accounts/${gcash}/check`, { balance, how });
    await check(P(900), 'correct');
    let v = await view();
    assert.deepEqual([v.cash, v.spent, named(v, 'GCash').balance], [P(900), 0, P(900)]);
    await check(P(850), 'record');
    v = await view();
    assert.deepEqual([v.cash, v.spent, named(v, 'GCash').balance], [P(850), P(50), P(850)]);
    // Spending recorded without an account explains a lower balance, so it is not taken off twice.
    await spend(P(50));
    assert.equal((await view()).loose, -P(50));
    await check(P(800), 'record');
    v = await view();
    assert.deepEqual([v.cash, v.loose, v.spent], [P(800), 0, P(100)]);
  });
  it('keeps the money when an everyday account is deleted, and undo brings it all back', async () => {
    await api('POST', '/api/sample');
    const { undo } = (await api('DELETE', `/api/accounts/${await id('GCash')}`)).data;
    let v = await view();
    assert.deepEqual([v.cash, v.loose, v.net], [P(28000), P(6500), P(38400)]);
    await api('POST', '/api/undo', { token: undo });
    v = await view();
    assert.deepEqual([v.loose, named(v, 'GCash').balance, v.net], [0, P(6500), P(38400)]);
  });
  it('only accepts accounts of the right kind', async () => {
    await add('BDO', P(100), 'savings');
    const bdo = await id('BDO');
    assert.ok((await spend(P(10), { account_id: bdo })).data.fields.account_id);
    assert.ok((await add('bdo', P(1))).data.fields.name);
    assert.ok((await add('X', -1)).data.fields.balance);
    assert.equal((await api('GET', '/api/state')).data.state.accounts.length, 1);
  });
  it('upgrades a version 5 file without changing any figure', async () => {
    const file = join(folder, 'v5.db');
    const old = openVersion5(file, today);
    old.exec("INSERT INTO goals (name, target) VALUES ('Trip', 100000); INSERT INTO goal_moves (goal_id, amount, date) VALUES (1, 5000, '2026-01-02')");
    old.exec("INSERT INTO transactions (type, amount, date) VALUES ('income', 90000, '2026-01-02'); UPDATE settings SET opening_cash = 1000");
    old.close();
    const { createBudget } = await import('../src/budget.js');
    const db = openDatabase(file, today);
    const v = overview(createBudget(db, () => today).getState().state);
    assert.deepEqual([v.cash, v.protected_savings, v.net], [86000, 5000, 91000]);
    db.close();
  });
  it('treats a credit card as money owed, not as cash', async () => {
    await earn(P(10000));
    await add('BPI', P(10000));
    await api('POST', '/api/accounts', { name: 'Visa', type: 'credit', balance: P(1000), credit_limit: P(20000), due_day: 20 });
    let v = await view();
    assert.deepEqual([v.cash, v.owed, v.safe, v.net, v.loose], [P(10000), P(1000), P(9000), P(9000), 0]);
    const card = named(v, 'Visa');
    assert.deepEqual([card.owed, card.available, card.due], [P(1000), P(19000), '2026-01-20']);

    // Buying on it is spending today, but the cash is still there.
    await spend(P(500), { account_id: card.id });
    v = await view();
    assert.deepEqual([v.cash, v.owed, v.safe, v.net, v.spent], [P(10000), P(1500), P(8500), P(8500), P(500)]);
    assert.equal(v.net_savings_part + v.net_everyday_part, v.net);

    // Paying it moves cash and the debt together, and is not spending a second time.
    const pay = (amount) => api('POST', '/api/transfers', { from_id: named(v, 'BPI').id, to_id: card.id, amount, date: today });
    assert.equal((await pay(P(1600))).status, 400);
    assert.equal((await pay(P(1500))).status, 200);
    v = await view();
    assert.deepEqual([v.cash, v.owed, v.safe, v.net, v.spent], [P(8500), 0, P(8500), P(8500), P(500)]);

    // Deleting the card leaves every total where it was.
    await api('DELETE', `/api/accounts/${card.id}`);
    v = await view();
    assert.deepEqual([v.cash, v.safe, v.net, v.loose], [P(8500), P(8500), P(8500), 0]);
  });
  it('checks a credit card against what the bank says is owed', async () => {
    await earn(P(5000));
    await api('POST', '/api/accounts', { name: 'Visa', type: 'credit', balance: P(1000) });
    const card = await id('Visa');
    await api('POST', `/api/accounts/${card}/check`, { balance: P(1300), how: 'record' });
    let v = await view();
    assert.deepEqual([v.owed, v.spent, v.cash], [P(1300), P(300), P(5000)]);
    await api('POST', `/api/accounts/${card}/check`, { balance: P(900), how: 'record' });
    v = await view();
    assert.deepEqual([v.owed, v.spent, v.cash], [P(900), P(300), P(5000)]);
  });
  it('only lets a credit card pay for things', async () => {
    await earn(P(5000));
    await add('BPI', P(5000));
    await api('POST', '/api/accounts', { name: 'Visa', type: 'credit', balance: 0 });
    const [bpi, card] = [await id('BPI'), await id('Visa')];
    assert.ok((await spend(P(10), { type: 'income', account_id: card })).data.fields.account_id);
    assert.ok((await api('POST', '/api/transfers', { from_id: card, to_id: bpi, amount: P(10), date: today })).data.fields.from_id);
    assert.ok((await api('PUT', `/api/accounts/${card}`, { type: 'bank' })).data.fields.type);
    assert.ok((await api('PUT', `/api/accounts/${card}`, { due_day: 32 })).data.fields.due_day);
    assert.ok((await api('PUT', `/api/accounts/${card}`, { color: 'red' })).data.fields.color);
    // An entry on the card can't quietly become income.
    await spend(P(10), { account_id: card });
    const [entry] = (await state()).transactions;
    assert.ok((await api('PUT', `/api/transactions/${entry.id}`, { type: 'income', amount: P(10), date: today })).data.fields.account_id);
  });
  it('upgrades a version 6 file and keeps every account, entry and total', async () => {
    const file = join(folder, 'v6.db');
    const old = openVersion6(file, today);
    old.exec("INSERT INTO accounts (name, type, use, opening, checked) VALUES ('GCash', 'ewallet', 'everyday', 1000, '2026-01-02'), ('BDO', 'bank', 'savings', 70000, '2026-01-02')");
    old.exec("INSERT INTO transactions (type, amount, date, account_id) VALUES ('income', 90000, '2026-01-02', 1); INSERT INTO transfers (from_id, to_id, amount, cash_change, date) VALUES (1, 2, 5000, -5000, '2026-01-03'); UPDATE settings SET opening_cash = 1000");
    old.close();
    const { createBudget } = await import('../src/budget.js');
    const db = openDatabase(file, today);
    const { state: s } = createBudget(db, () => today).getState();
    const v = overview(s);
    assert.deepEqual([v.cash, v.net, v.loose, s.transactions[0].account_id, s.transfers[0].to_id], [86000, 161000, 0, 1, 2]);
    assert.deepEqual(v.accounts.map((a) => [a.name, a.balance]), [['GCash', 86000], ['BDO', 75000]]);
    db.exec('DELETE FROM accounts WHERE id = 1'); // links still work after the table was replaced
    assert.equal(db.prepare('SELECT account_id FROM transactions').get().account_id, null);
    db.close();
    assert.ok(existsSync(`${file}.before-cards`));
  });
  it('fills a savings jar one drop at a time', async () => {
    await earn(P(1000));
    assert.equal((await api('POST', '/api/jar/drop', { date: today })).status, 404);
    assert.ok((await api('PUT', '/api/jar', { amount: P(30), every: 'day' })).data.fields.amount);
    await api('PUT', '/api/jar', { amount: P(50), every: 'day' });
    let v = await view(); // 14 January: 18 days to go in the month, today included
    assert.deepEqual([v.jar.saved, v.jar.done, jarBy(await state(), v.jar, '2026-01-31').total, jarBy(await state(), v.jar, '2027-01-13').total], [0, false, P(900), P(18250)]);
    assert.equal(v.goals.length, 0);

    const drop = (date) => api('POST', '/api/jar/drop', { date });
    await drop('2026-01-13');
    await drop(today);
    v = await view();
    assert.deepEqual([v.jar.saved, v.jar.done, v.jar.streak, v.jar.drops.get(today)], [P(100), true, 2, P(50)]);
    assert.equal(jarBy(await state(), v.jar, '2026-01-31').total, P(950)); // the 13th was extra, today is already in
    assert.deepEqual([v.cash, v.safe, v.net, v.spent], [P(900), P(900), P(1000), 0]); // saved, not spent
    assert.equal((await drop('2026-01-15')).status, 400);

    await api('POST', '/api/jar/take-back', { date: '2026-01-13' });
    assert.deepEqual([(await view()).jar.saved, (await view()).cash], [P(50), P(950)]);
    await api('POST', `/api/goals/${v.jar.id}/moves`, { direction: 'out', amount: P(20) });
    assert.equal((await api('POST', '/api/jar/take-back', { date: today })).status, 409);
  });
  it('takes coins out of the jar with the money', async () => {
    await earn(P(1000));
    await api('PUT', '/api/jar', { amount: P(50), every: 'day' });
    for (const date of ['2026-01-12', '2026-01-13', today]) await api('POST', '/api/jar/drop', { date });
    const { jar } = await view();
    const out = (amount) => api('POST', `/api/goals/${jar.id}/moves`, { direction: 'out', amount });
    assert.deepEqual([jar.count, jar.dropped], [3, 3]);
    await out(P(70)); // one whole coin and part of another
    let now = (await view()).jar; // the oldest go first, and their days are no longer marked as saved
    assert.deepEqual([now.saved, now.count, [...now.drops], now.done], [P(80), 2, [['2026-01-13', P(30)], [today, P(50)]], true]);
    await out(P(80));
    now = (await view()).jar;
    assert.deepEqual([now.saved, now.count, now.drops.size, now.done, (await view()).cash], [0, 0, 0, false, P(1000)]);
    // A missed day added after that is new money, so it stays marked.
    await api('POST', '/api/jar/drop', { date: '2026-01-05' });
    await api('POST', '/api/jar/drop', { date: today });
    assert.deepEqual([...(await view()).jar.drops], [['2026-01-05', P(50)], [today, P(50)]]);
  });
  it('counts a weekly jar by the week', async () => {
    await earn(P(1000));
    await api('PUT', '/api/jar', { amount: P(100), every: 'week' });
    let v = await view(); // weeks start on Monday: the 12th, 19th and 26th are left
    assert.equal(jarBy(await state(), v.jar, '2026-01-31').total, P(300));
    await api('POST', '/api/jar/drop', { date: '2026-01-12' });
    v = await view();
    assert.deepEqual([v.jar.done, jarBy(await state(), v.jar, '2026-01-31').total], [true, P(300)]);
  });
  it('stays signed in with a cookie from before the rename', async () => {
    const token = cookie.split('=')[1];
    cookie = `baon_session=${token}`;
    assert.equal((await api('GET', '/api/state')).status, 200);
    const out = await api('POST', '/api/signout');
    assert.match(out.setCookie, /montra_session=;.*baon_session=;/);
  });
});

describe('undo', () => {
  it('puts back a deleted bill with its payments', async () => {
    await api('POST', '/api/sample');
    const before = await state();
    const { data } = await api('DELETE', `/api/bills/${before.bills[0].id}`);
    assert.equal((await api('POST', '/api/undo', { token: data.undo })).status, 200);
    assert.deepEqual(await state(), before);
  });
  it('refuses once something else has changed', async () => {
    const { data } = await spend(100);
    await spend(200);
    assert.equal((await api('POST', '/api/undo', { token: data.undo })).status, 409);
    assert.equal((await state()).transactions.length, 2);
  });
});

describe('bad input', () => {
  for (const [name, change] of [
    ['zero', { amount: 0 }], ['negative', { amount: -100 }], ['part of a centavo', { amount: 10.5 }],
    ['text amount', { amount: '100' }], ['impossible date', { date: '2026-02-30' }],
    ['unknown type', { type: 'gift' }], ['long note', { note: 'x'.repeat(121) }],
  ]) {
    it(`rejects ${name} and saves nothing`, async () => {
      const response = await spend(100, change);
      assert.equal(response.status, 400);
      assert.ok(response.data.fields);
      assert.equal((await state()).transactions.length, 0);
    });
  }
  it('returns 404 for things that do not exist', async () => {
    assert.equal((await api('DELETE', '/api/bills/99')).status, 404);
    assert.equal((await spend(100, { category_id: 99 })).status, 404);
    assert.equal((await api('GET', '/api/nothing')).status, 404);
  });
  it('rejects requests that are not JSON', async () => {
    assert.equal((await api('POST', '/api/erase', {}, { 'Content-Type': 'text/plain' })).status, 415);
  });
  it('treats SQL in a note as ordinary text', async () => {
    const note = "'); DROP TABLE transactions; --";
    await spend(100, { note });
    assert.equal((await state()).transactions[0].note, note);
  });
  it('does not serve files outside the public folder', async () => {
    assert.equal((await fetch(`${base}/..%2fpackage.json`)).status, 404);
  });
});

describe('accounts', () => {
  it('requires signing in for every budget route', async () => {
    cookie = '';
    for (const path of ['state']) {
      assert.equal((await api('GET', `/api/${path}`)).status, 401, path);
    }
    assert.equal((await spend(100)).status, 401);
    assert.equal((await api('DELETE', '/api/account', { password: PASSWORD })).status, 401);
  });
  it('keeps people\u2019s budgets apart', async () => {
    await spend(12300, { note: 'private' });
    cookie = (await signUp('another')).session;
    assert.deepEqual((await state()).transactions, []);
    assert.equal((await api('DELETE', '/api/transactions/1')).status, 404);
  });
  it('signs in and out', async () => {
    const wrong = await api('POST', '/api/signin', { login: 'tester', password: 'not the password' });
    const unknown = await api('POST', '/api/signin', { login: 'nobody', password: PASSWORD });
    assert.deepEqual([wrong.status, wrong.data], [unknown.status, unknown.data]); // does not reveal who has an account
    const old = cookie;
    cookie = (await api('POST', '/api/signin', { login: 'TESTER', password: PASSWORD })).session;
    assert.equal((await api('GET', '/api/state')).status, 200);
    await api('POST', '/api/signout');
    assert.equal((await api('GET', '/api/state')).status, 401);
    cookie = old; // another device stays signed in
    assert.equal((await api('GET', '/api/state')).status, 200);
  });
  it('blocks repeated wrong passwords', async () => {
    let last;
    for (let i = 0; i < 11; i++) last = await api('POST', '/api/signin', { login: 'tester', password: 'wrong password' });
    assert.equal(last.status, 429);
  });
  it('says what is wrong with each field at once', async () => {
    const { status, data } = await api('POST', '/api/signup', { email: 'nope', username: 'a!', password: 'short' });
    assert.equal(status, 400);
    assert.deepEqual(Object.keys(data.fields), ['first_name', 'email', 'username', 'password']);
    assert.equal((await api('POST', '/api/signup', { email: 5, username: null })).status, 400);
  });
  for (const email of ['plain', '@example.com', 'a@b', 'a b@example.com', 'a@@example.com', 'a..b@example.com', 'a@-bad.com', 'a@example.c0m']) {
    it(`refuses the email ${email}`, async () => {
      assert.ok((await signUp('someone', { email })).data.fields.email);
    });
  }
  it('accepts ordinary emails and ignores spaces and capitals around them', async () => {
    cookie = (await signUp('juan', { email: '  Juan.dela-Cruz+budget@Mail.Example.PH ' })).session;
    assert.equal((await api('GET', '/api/session')).data.email, 'juan.dela-cruz+budget@mail.example.ph');
  });
  for (const password of ['sh@rt', 'no-Numb3r12', 'letters1only', '1357-9135', 'has space@', 'xx-someone-99', 'password!!', '']) {
    it(`refuses the password "${password}"`, async () => {
      assert.ok((await signUp('someone', { password })).data.fields.password);
    });
  }
  it('greets a new person by the name they gave', async () => {
    const { session } = await signUp('ana', { first_name: ' Ana ', last_name: 'Reyes' });
    const { data } = await api('GET', '/api/state', undefined, { cookie: session });
    assert.equal(data.state.settings.display_name, 'Ana Reyes');
  });
  it('allows one account per username and per email', async () => {
    const both = await signUp('Tester', { email: 'TESTER@example.com' });
    assert.equal(both.status, 409);
    assert.deepEqual(Object.keys(both.data.fields), ['email', 'username']);
    const twins = await Promise.all([signUp('twin1', { email: 'twin@example.com' }), signUp('twin2', { email: 'twin@example.com' })]);
    assert.deepEqual(twins.map((r) => r.status).sort(), [200, 409]);
  });
  it('signs in with the email too', async () => {
    cookie = (await api('POST', '/api/signin', { login: ' Tester@Example.com ', password: PASSWORD })).session;
    assert.equal((await api('GET', '/api/session')).data.username, 'tester');
  });
  it('asks for missing sign-in details', async () => {
    const { status, data } = await api('POST', '/api/signin', {});
    assert.deepEqual([status, Object.keys(data.fields)], [400, ['login', 'password']]);
  });
  it('remembers the device only when asked', async () => {
    const signIn = (remember) => api('POST', '/api/signin', { login: 'tester', password: PASSWORD, remember });
    assert.doesNotMatch((await signIn(false)).setCookie, /Max-Age/);
    assert.match((await signIn(true)).setCookie, /Max-Age=2592000/);
  });
  it('changes the email with the right password', async () => {
    await signUp('another');
    const change = (email, password = PASSWORD) => api('PUT', '/api/account/email', { email, password });
    assert.ok((await change('new@example.com', 'wrong one here')).data.fields.password);
    assert.ok((await change('another@example.com')).data.fields.email);
    assert.equal((await change('new@example.com')).status, 200);
    assert.equal((await api('GET', '/api/session')).data.email, 'new@example.com');
  });
  it('does not count typing mistakes as sign-ups', async () => {
    for (let i = 0; i < 15; i++) await signUp('someone', { password: 'short' });
    assert.equal((await signUp('someone')).status, 200);
  });
  it('keeps accounts from version 2, which had no email', async () => {
    await spend(4500);
    const old = new DatabaseSync(join(folder, 'accounts.db'));
    stop();
    old.exec('DROP INDEX idx_users_email; ALTER TABLE users DROP COLUMN email');
    old.close();
    await start();
    assert.equal((await view()).spent, 4500);
    assert.equal((await api('GET', '/api/session')).data.email, null);
    assert.equal((await api('PUT', '/api/account/email', { email: 'late@example.com', password: PASSWORD })).status, 200);
    assert.equal((await api('POST', '/api/signin', { login: 'late@example.com', password: PASSWORD })).status, 200);
  });
  it('asks for the invite code when one is set', async () => {
    stop();
    await start({ inviteCode: 'merienda' });
    assert.equal((await signUp('friend', { code: 'wrong' })).status, 403);
    assert.equal((await signUp('friend', { code: 'merienda' })).status, 200);
  });
  it('signs out other devices when the password changes', async () => {
    const old = cookie;
    assert.equal((await api('PUT', '/api/account/password', { password: 'wrong one here', new_password: 'a-brand-new-one' })).status, 403);
    const changed = await api('PUT', '/api/account/password', { password: PASSWORD, new_password: 'a-brand-new-one' });
    assert.equal((await api('GET', '/api/state')).status, 401);
    cookie = changed.session;
    assert.notEqual(cookie, old);
    assert.equal((await api('GET', '/api/state')).status, 200);
  });
  it('deletes an account and its data', async () => {
    await spend(100);
    assert.equal((await api('DELETE', '/api/account', { password: 'wrong one here' })).status, 403);
    assert.equal((await api('DELETE', '/api/account', { password: PASSWORD })).status, 200);
    assert.equal((await api('GET', '/api/state')).status, 401);
    cookie = (await signUp('tester')).session;
    assert.deepEqual((await state()).transactions, []);
  });
  it('keeps data and sessions after a restart', async () => {
    await spend(4500);
    stop();
    await start();
    assert.equal((await view()).spent, 4500);
  });
  it('refuses changes sent from another website', async () => {
    assert.equal((await api('POST', '/api/erase', {}, { Origin: 'https://evil.example' })).status, 403);
  });
  it('uses secure, script-proof cookies online', async () => {
    stop();
    await start({ online: true });
    assert.match((await signUp('online')).setCookie, /HttpOnly; SameSite=Lax; .*Secure/);
  });
  it('upgrades a first-version budget without losing anything', async () => {
    stop();
    rmSync(folder, { recursive: true });
    const file = join(folder, 'budget.db');
    const old = openOldDatabase(file);
    old.exec(`
      UPDATE settings SET weekly_allowance = 150000;
      UPDATE categories SET weekly_limit = 50000 WHERE name = 'Food';
      INSERT INTO transactions (type, amount, date, allowance_week) VALUES ('income', 150000, '2026-01-12', '2026-01-12');
      INSERT INTO transactions (type, amount, date, category_id) VALUES ('expense', 12345, '2026-01-13', 1);
      INSERT INTO bills (name, amount, due_date, due_day, repeats) VALUES ('Load', 9900, '2026-01-17', 17, 'monthly');
      INSERT INTO goals (name, target) VALUES ('Laptop', 2500000);
      INSERT INTO goal_moves (goal_id, amount, date) VALUES (1, 20000, '2026-01-13');`);
    old.close();
    await start();
    cookie = (await signUp('first')).session;
    const s = await state();
    const v = overview(s);
    assert.deepEqual([s.settings.cycle_type, s.settings.onboarded, s.settings.sample], ['weekly', 1, 0]);
    assert.deepEqual([v.cycle.start, v.cycle.end], ['2026-01-12', '2026-01-18']);
    assert.deepEqual([v.received, v.spent, v.cash, v.protected_savings], [150000, 12345, 150000 - 12345 - 20000, 20000]);
    assert.deepEqual([s.categories[0].name, v.categories[0].cycle_plan, v.categories[0].spent], ['Food', 50000, 12345]);
    assert.deepEqual([s.income[0].amount, s.income[0].next_date], [150000, '2026-01-19']);
    assert.deepEqual([v.reserved, v.safe], [9900, 150000 - 12345 - 20000 - 9900]); // same answer the first version gave
    assert.ok(existsSync(join(folder, 'users', '1.db')));
    cookie = (await signUp('second')).session;
    assert.equal((await state()).transactions.length, 0);
  });
  it('keeps a copy of the file from before the upgrade', async () => {
    const file = join(folder, 'old.db');
    openOldDatabase(file).close();
    openDatabase(file, today).close();
    openDatabase(file, today).close(); // a second start changes nothing
    assert.ok(existsSync(`${file}.before-montra`));
  });
});

describe('checks against your own records', () => {
  const goal = (extra) => api('POST', '/api/goals', { name: 'Trip', target: P(1000), ...extra });

  it('refuses spending, income and payments dated in the future', async () => {
    assert.equal((await spend(P(10), { date: '2026-01-15' })).data.fields.date, 'Date cannot be in the future.');
    await api('POST', '/api/bills', { name: 'Internet', amount: P(500), due_date: '2026-01-20', repeats: 'monthly' });
    assert.equal((await api('POST', '/api/bills/1/pay', { amount: P(500), date: '2026-01-20' })).status, 400);
    assert.equal((await spend(P(10))).status, 200);
  });

  it('never saves more to a goal than you have, or than it needs', async () => {
    await earn(P(600));
    await goal();
    const move = (amount) => api('POST', '/api/goals/1/moves', { direction: 'in', amount });
    assert.match((await move(P(601))).data.fields.amount, /current balance/);
    assert.equal((await move(P(600))).status, 200);
    await earn(P(5000));
    assert.match((await move(P(401))).data.fields.amount, /still needs/);
  });

  it('needs a future target date, but leaves an old goal editable after its date passes', async () => {
    assert.ok((await goal({ deadline: '2026-01-14' })).data.fields.deadline);
    await goal({ deadline: '2026-01-20' });
    today = '2026-02-01';
    assert.equal((await api('PUT', '/api/goals/1', { name: 'Trip 2', target: P(1000), deadline: '2026-01-20' })).status, 200);
    assert.ok((await goal({ saved: P(1001) })).data.fields.saved);
  });

  it('saves once when the same request is sent again after a lost connection', async () => {
    const send = () => api('POST', '/api/transactions', { type: 'expense', amount: P(50), date: '2026-01-14' }, { 'x-request-id': 'abcdef0123456789abcdef' });
    const first = await send();
    const second = await send();
    assert.equal(second.data.state.transactions.length, 1);
    assert.equal((await api('POST', '/api/undo', { token: second.data.undo })).data.state.transactions.length, 0);
    assert.equal(first.data.undo, second.data.undo);
  });

  it('sets the balance to what you type when setup is run again', async () => {
    await api('POST', '/api/setup', { cash: P(5000), settings: { cycle_type: 'weekly' } });
    await spend(P(200));
    await api('POST', '/api/setup', { cash: P(4000) });
    assert.equal((await view()).cash, P(4000));
    assert.equal((await state()).settings.cycle_type, 'weekly');
    await api('POST', '/api/setup', { bills: [] });
    assert.equal((await view()).cash, P(4000));
  });

  it('says so instead of silently dropping items past the limit', async () => {
    const bill = { name: 'B', amount: P(1), due_date: '2026-01-20', repeats: 'monthly' };
    assert.equal((await api('POST', '/api/setup', { bills: Array(41).fill(bill) })).status, 400);
  });

  it('warns about repeats, low balance, set-aside money and category budgets', async () => {
    await earn(P(1000));
    await api('PUT', '/api/categories/1', { name: 'Food', plan: P(100), plan_every: 'month' });
    await api('POST', '/api/bills', { name: 'Internet', amount: P(500), due_date: '2026-01-20', repeats: 'monthly' });
    await spend(P(60));
    const s = await state();
    const v = overview(s);
    const warn = (amount, extra) => transactionWarning(s, v, { type: 'expense', amount: String(amount), date: '2026-01-14', category_id: '1', ...extra });
    assert.match(warn(60), /already recorded/);
    assert.match(warn(41), /Food ₱1 over/);
    assert.equal(warn(40), '');
    assert.match(warn(441), /₱1 set aside/);
    assert.match(warn(941), /more than your current balance of ₱940/);
    const saved = s.transactions.find((t) => t.type === 'expense');
    assert.equal(transactionWarning(s, v, { type: 'expense', amount: '60', date: '2026-01-14', category_id: '1' }, saved), '');
    assert.match(savingWarning({ still_to_save: 0 }, v, '500'), /₱60 set aside/);
  });

  it('notices a custom cycle that has ended', async () => {
    await api('PUT', '/api/settings', { cycle_type: 'custom', cycle_start: '2026-01-01', cycle_end: '2026-01-13' });
    assert.equal(cycleEnded(await state(), await view()), true);
  });
});

describe('typed amounts and future spending', () => {
  it('reads real amounts and refuses the rest with a reason', () => {
    for (const [text, centavos] of [['1,250.50', 125050], ['.5', 50], ['5.', 500], ['1200', 120000], ['0', 0]]) assert.equal(parseMoney(text), centavos, text);
    for (const text of ['-500', '1,50', '12.5.3', '1.234', '']) assert.ok(Number.isNaN(parseMoney(text)), text);
    assert.match(amountProblem('-500'), /negative/);
    assert.match(amountProblem('1.234'), /2 decimal/);
    assert.match(amountProblem('1,50'), /valid amount/);
    assert.match(amountProblem('0'), /greater than 0/);
    for (const text of ['100000000.01', '999999999', '9999999999', '99999999999999']) assert.match(amountProblem(text), /not exceed/, text);
    assert.equal(amountProblem('100,000,000'), '');
  });

  it('never offers to record spending that has not happened', async () => {
    const reply = answer('I will spend ₱500 on food tomorrow', await state(), await view());
    assert.equal(reply.action.type, 'bills');
    assert.equal(answer('I spent ₱500 on food today', await state(), await view()).action.type, 'transaction');
  });
});

describe('before a balance is known', () => {
  it('does not scold a first expense, and starts warning once there is a balance', async () => {
    const warn = async () => { const s = await state(); return transactionWarning(s, overview(s), { type: 'expense', amount: '250', date: '2026-01-14', category_id: '1' }); };
    assert.equal(await warn(), '');
    await api('PUT', '/api/settings', { opening_cash: P(100) });
    assert.match(await warn(), /more than your current balance/);
  });
});
