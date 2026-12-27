import assert from 'node:assert/strict';
import { beforeEach, describe, it, mock } from 'node:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openAccounts } from '../src/accounts.js';
import { createApp } from '../src/app.js';
import { createBudget } from '../src/budget.js';
import { openDatabase } from '../src/db.js';
import { createRates } from '../src/rates.js';
import { overview } from '../public/money.js';

const today = '2026-01-14';
const PER = { PHP: 64, USD: 1, EUR: 0.93, GBP: 0.78, JPY: 161.9, SGD: 1.3, AUD: 1.53, CAD: 1.43 };
const rates = { date: today, rate: (from, to) => PER[to] / PER[from] };
let budget;
const state = () => budget.getState().state;
const view = () => overview(state());
const go = (currency, extra) => budget.saveSettings({ currency, ...extra }, rates);
const worth = (amount, to = 'USD', from = 'PHP') => Math.round((amount * PER[to]) / PER[from]);
beforeEach(() => { budget = createBudget(openDatabase(':memory:', today), () => today); });

describe('changing the currency', () => {
  it('turns 59 pesos of savings into 92 cents, and back into exactly 59 pesos', () => {
    budget.saveAccount(null, { name: 'Maya', type: 'ewallet', use: 'savings', balance: 5900 });
    assert.equal(view().net_savings_part, 5900);
    go('USD');
    assert.deepEqual([state().settings.currency, view().net_savings_part], ['USD', 92]);
    go('PHP');
    assert.equal(view().net_savings_part, 5900);
  });
  it('gives the same figures back after visiting every currency', () => {
    budget.loadSample();
    const before = state();
    for (const code of ['USD', 'EUR', 'JPY', 'GBP', 'SGD', 'AUD', 'CAD', 'PHP']) go(code);
    assert.deepEqual(state(), before);
  });
  it('keeps every balance right in every currency', () => {
    budget.loadSample();
    const old = view();
    for (const code of ['USD', 'JPY', 'EUR']) {
      go(code);
      const v = view();
      v.accounts.forEach((a, i) => assert.equal(a.balance, worth(old.accounts[i].balance, code), a.name));
      v.goals.forEach((g, i) => { assert.equal(g.saved, worth(old.goals[i].saved, code)); assert.equal(g.target, worth(old.goals[i].target, code)); });
      assert.ok(Math.abs(v.cash - worth(old.cash, code)) <= 2);
      assert.ok(v.accounts.every((a) => a.use === 'credit' || a.free >= 0));
      assert.equal(v.loose, worth(old.loose, code));
      assert.equal(v.bills_paid > 0, true);
    }
  });
  it('does not drift when savings are many small coins', () => {
    budget.saveSettings({ opening_cash: 1000000 });
    budget.saveJar({ amount: 2000, every: 'day' });
    for (let i = 0; i < 300; i++) budget.dropInJar({ date: today });
    go('USD');
    assert.equal(view().jar.saved, worth(600000));
    assert.equal(view().jar.count, 300);
    budget.saveJar({ amount: state().goals[0].jar_amount, every: 'week' }); // its own amount is still allowed
    go('PHP');
    assert.equal(view().jar.saved, 600000);
  });
  it('converts what was added or edited in between, and restores the rest', () => {
    budget.saveTransaction(null, { type: 'income', amount: 5900, date: today });
    budget.saveTransaction(null, { type: 'expense', amount: 1000, date: today });
    go('USD');
    budget.saveTransaction(null, { type: 'expense', amount: 500, date: today });
    budget.saveTransaction(2, { type: 'expense', amount: 100, date: today });
    go('PHP');
    assert.deepEqual(state().transactions.map((t) => t.amount).sort((a, b) => a - b), [5900, 6400, 32000]);
  });
  it('leaves paid bills paid and part-paid bills open', () => {
    budget.saveBill(null, { name: 'Rent', amount: 10000, due_date: today, repeats: 'monthly' });
    for (const amount of [3333, 3333, 3334]) budget.payBill(1, { amount, date: today });
    budget.saveBill(null, { name: 'Water', amount: 10000, due_date: today, repeats: 'never' });
    budget.payBill(2, { amount: 9990, date: today });
    go('USD');
    const due = state().bills.find((b) => b.id === 1).due_date;
    const first = state().transactions.find((t) => t.bill_id === 1);
    budget.saveTransaction(first.id, { ...first, note: 'edited' });
    assert.equal(state().bills.find((b) => b.id === 1).due_date, due);
    const left = view().due.find((item) => item.bill.id === 2).left;
    assert.ok(left > 0);
    budget.payBill(2, { amount: left, date: today });
    assert.equal(state().bills.find((b) => b.id === 2).paid, 1);
  });
  it('can only change the symbol, and always does before there are amounts', () => {
    go('USD');
    budget.saveTransaction(null, { type: 'income', amount: 5900, date: today });
    go('PHP', { keep_amounts: true });
    assert.deepEqual([state().settings.currency, view().cash], ['PHP', 5900]);
  });
  it('changes nothing without a rate, and can be undone', () => {
    budget.saveTransaction(null, { type: 'income', amount: 5900, date: today });
    assert.throws(() => budget.saveSettings({ currency: 'USD' }), /nothing was changed/);
    assert.equal(state().settings.currency, 'PHP');
    const { undo } = go('USD');
    budget.undo({ token: undo });
    assert.deepEqual([state().settings.currency, view().cash], ['PHP', 5900]);
  });
  it('sets up in the chosen currency without converting what was just typed', () => {
    budget.setUp({ income: [{ name: 'Pay', amount: 100000, repeats: 'monthly', next_date: '2026-02-01' }], cash: 5000, settings: { currency: 'USD' } });
    assert.deepEqual([state().settings.currency, state().income[0].amount, view().cash], ['USD', 100000, 5000]);
    budget.setUp({ cash: 7000, settings: { currency: 'EUR' } }); // records exist now, so this can't relabel them
    assert.deepEqual([state().settings.currency, view().cash], ['USD', 7000]);
  });
  it('never sends the remembered amounts to the page', () => {
    budget.loadSample(); go('USD');
    assert.ok(!JSON.stringify(state()).includes('"was"'));
  });
});

describe('exchange rates', () => {
  it('uses the second service when the first fails, and asks once', async () => {
    mock.method(console, 'error', () => {});
    const asked = [];
    const get = createRates({ request: async (url) => { asked.push(url); return url.includes('frankfurter') ? new Response('{}', { status: 500 }) : new Response(JSON.stringify({ time_last_update_unix: 1768348800, rates: PER })); } });
    const [found] = await Promise.all([get(), get()]);
    assert.equal(Math.round(5900 * found.rate('PHP', 'USD')), 92);
    await get();
    assert.equal(asked.length, 2);
    assert.equal(await createRates({ request: async () => { throw new Error('offline'); } })(), null);
    assert.equal(await createRates({ request: async () => new Response(JSON.stringify({ date: today, rates: { USD: 0 }, time_last_update_unix: 1 })) })(), null);
    mock.restoreAll();
  });
});

describe('over the web', () => {
  it('shows the rate and converts with it', async () => {
    const folder = mkdtempSync(join(tmpdir(), 'montra-'));
    const accounts = openAccounts(folder, () => today);
    const server = createApp({ accounts, getRates: async () => rates });
    await new Promise((done) => server.listen(0, '127.0.0.1', done));
    const session = await accounts.createAccount({ email: 'a@example.com', username: 'ana', password: 'correct-horse-battery', first_name: 'Ana', last_name: '' });
    const api = async (method, path, body) => (await fetch(`http://127.0.0.1:${server.address().port}/api/${path}`, { method, headers: { 'Content-Type': 'application/json', cookie: `montra_session=${session}` }, body: body && JSON.stringify(body) })).json();
    assert.equal((await api('GET', 'rates')).per.USD, 1 / 64);
    await api('POST', 'accounts', { name: 'Maya', type: 'ewallet', use: 'savings', balance: 5900 });
    const { state: after } = await api('PUT', 'settings', { currency: 'USD' });
    assert.deepEqual([after.settings.currency, overview(after).net_savings_part], ['USD', 92]);
    server.closeAllConnections(); await new Promise((done) => server.close(done)); accounts.close(); rmSync(folder, { recursive: true });
  });
});
