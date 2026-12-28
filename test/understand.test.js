// What the assistant understands. The rule behind every test: an entry is only drafted when the amount is certain,
// it has already happened, and the person said so. Questions never draft anything.
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { createBudget } from '../src/budget.js';
import { openDatabase } from '../src/db.js';
import { answer, outdated, redraft } from '../public/assistant.js';
import { amountsIn, isQuestion, noteOf, plain, readAmount, readDay, readPayments, readPeriod } from '../public/understand.js';
import { overview } from '../public/money.js';

const today = '2026-01-14'; // a Wednesday
const { state } = createBudget(openDatabase(':memory:', today), () => today).loadSample();
const view = overview(state);
const ask = (text, last) => answer(text, state, view, last);
const category = (id) => state.categories.find((c) => c.id === id)?.name ?? null;
const SAVES = ['transaction', 'pay', 'receive'];

describe('reading an amount', () => {
  it('finds the price among other numbers', () => {
    for (const [text, pesos] of [['I bought 3 shirts for 900', 900], ['bought iPhone 15 for 45000', 45000], ['iPhone 15 45000', 45000], ['spent 200 on 2 coffees', 200], ['2 pandesal 20', 20], ['grab 7:30pm 250', 250],
      ['spent 200 on Dec 25', 200], ['1.5k', 1500], ['13th month 15000', 15000], ['spent 100.50 on taho', 100.5], ['50 fries', 50], ['lunch 120', 120], ['₱1,250.75 groceries', 1250.75]]) assert.equal(readAmount(text, today), pesos * 100, text);
  });
  it('reads numbers written as words, in English and Tagalog', () => {
    for (const [text, pesos] of [['fifty pesos', 50], ['two thousand five hundred', 2500], ['one hundred fifty', 150], ['isang daan at bente', 120], ['limang libo', 5000], ['sandaan', 100], ['5 daan', 500]]) assert.equal(readAmount(text, today), pesos * 100, text);
  });
  it('does not take a count, a length of time or a day for an amount', () => {
    for (const text of ['I bought 3 shirts', 'over 3 months', 'on January 10', 'every 15', '20%', 'at 7pm']) assert.equal(readAmount(text, today), null, text);
  });
  it('says what is wrong instead of guessing', () => {
    for (const [text, problem] of [['spent 0 on food', 'zero'], ['spent -50 on food', 'negative'], ['spent 1,2,3 on food', 'form'], ['spent 12.345 on food', 'decimals'], ['spent 99999999999 on food', 'large']]) {
      assert.equal(amountsIn(text, today)[0].problem, problem, text);
      assert.equal(ask(text).action, null, text);
    }
  });
});

describe('reading a day', () => {
  it('knows days that have passed', () => {
    for (const [text, date] of [['yesterday', '2026-01-13'], ['kahapon', '2026-01-13'], ['kagabi', '2026-01-13'], ['two days ago', '2026-01-12'], ['noong lunes', '2026-01-12'], ['last sunday', '2026-01-11'], ['jan 10', '2026-01-10'], ['10 january', '2026-01-10'], ['1/10', '2026-01-10'], ['the 10th', '2026-01-10'], ['dec 25', '2025-12-25'], ['2025-12-30', '2025-12-30']]) {
      const day = readDay(text, today);
      assert.deepEqual([day.date, Boolean(day.future)], [date, false], text);
    }
  });
  it('knows days still to come, unclear days, and days that do not exist', () => {
    for (const text of ['tomorrow', 'bukas', 'next friday', 'in 3 days', 'jan 20', 'mamaya']) assert.ok(readDay(text, today).future, text);
    for (const text of ['last week', 'last month', 'nakaraang linggo', 'in december']) assert.ok(readDay(text, today).vague, text);
    for (const text of ['feb 30', '13/45']) assert.ok(readDay(text, today).wrong, text);
  });
  it('asks rather than recording on the wrong day', () => {
    const unclear = ask('spent 500 on food last week');
    assert.equal(unclear.action, null);
    assert.equal(ask('last friday', unclear).action.draft.date, '2026-01-09');
    assert.equal(ask('spent 200 on feb 30').action, null);
    assert.equal(ask('spent 200 on food on jan 20').action.type, 'bills');
  });
  it('reads the time a question is about', () => {
    const period = (text) => { const p = readPeriod(text, state); return p && [p.start, p.end]; };
    assert.deepEqual(period('this month'), ['2026-01-01', today]);
    assert.deepEqual(period('nakaraang buwan'), ['2025-12-01', '2025-12-31']);
    assert.deepEqual(period('in december'), ['2025-12-01', '2025-12-31']);
    assert.deepEqual(period('last 7 days'), ['2026-01-08', today]);
    assert.deepEqual(period('kahapon'), ['2026-01-13', '2026-01-13']);
    assert.equal(period('how much'), null);
  });
});

describe('drafting an entry', () => {
  it('understands Tagalog and short notes', () => {
    for (const [text, pesos, note, name] of [['gumastos ako ng 150 sa jeep', 150, 'Jeep', 'Transportation'], ['bumili ako ng milk tea 120', 120, 'Milk tea', 'Additional food orders'], ['nag grab ako 250 kahapon', 250, 'Grab', 'Transportation'],
      ['kumain ako sa jollibee 180', 180, 'Jollibee', 'Additional food orders'], ['lunch 120', 120, 'Lunch', 'Additional food orders'], ['paid 500 with BPI for groceries', 500, 'Groceries', 'Necessities']]) {
      const { draft } = ask(text).action;
      assert.deepEqual([draft.amount, draft.note, category(draft.category_id)], [pesos * 100, note, name], text);
    }
  });
  it('uses the account that was named, and never a savings account', () => {
    const named = (text) => state.accounts.find((a) => a.id === ask(text).action.draft.account_id)?.name;
    assert.equal(named('spent 250 on grab using gcash'), 'GCash');
    assert.equal(named('spent 250 on food from maya savings'), undefined);
    assert.match(ask('spent 250 on food from maya savings').text, /savings account/);
  });
  it('splits several things and keeps one thing whole', () => {
    const three = ask('lunch 120, jeep 30 and groceries 500');
    assert.deepEqual([three, ...three.more].map((r) => r.action.draft.amount), [12000, 3000, 50000]);
    assert.equal(ask('bought milk and bread for 120').more, undefined);
    assert.deepEqual([ask('paid electricity and spent 100 on coffee')].flatMap((r) => [r, ...r.more]).map((r) => r.action.type), ['pay', 'transaction']);
    const days = ask('lunch 120 yesterday and dinner 200');
    assert.deepEqual([days.action.draft.date, days.more[0].action.draft.date], ['2026-01-13', today]);
    assert.equal(ask('100 on lunch and 50 on jeep yesterday').more[0].action.draft.date, '2026-01-13');
  });
  it('asks for the category when it is unsure, and takes the one chosen', () => {
    const unsure = ask('zzz 99');
    assert.equal(unsure.action.unsure, true);
    const chosen = redraft(state, { ...unsure.action.draft, category_id: state.categories[0].id });
    assert.equal(chosen.action.unsure, false);
    assert.ok(chosen.facts.some(([, value]) => value === state.categories[0].name));
  });
  it('learns the category from earlier entries', () => {
    const now = { ...state, transactions: [...['2026-01-10', '2026-01-11'].map((date, i) => ({ id: 900 + i, type: 'expense', amount: 5000, date, note: 'Zumba', category_id: state.categories.at(-1).id })), ...state.transactions] };
    assert.equal(answer('zumba 50', now, view).action.draft.category_id, state.categories.at(-1).id);
  });
  it('asks for the amount and then finishes', () => {
    const waiting = ask('I bought 3 shirts');
    assert.equal(waiting.action, null);
    const { draft } = ask('900', waiting).action;
    assert.deepEqual([draft.amount, draft.note], [90000, '3 shirts']);
  });
});

describe('what never drafts an entry', () => {
  it('questions', () => {
    for (const text of ['is my electricity bill paid', 'should I pay 500 for netflix?', 'is it okay to spend 500', 'how much did I spend on food', 'did I pay netflix', 'can I afford 7000', 'pwede ba ako gumastos ng 500', 'nabayaran ko na ba ang netflix', 'magkano nagastos ko']) {
      const reply = ask(text);
      assert.ok(!SAVES.includes(reply.action?.type), text);
      assert.doesNotMatch(reply.text, /didn’t catch/, text);
    }
  });
  it('things that did not happen', () => {
    for (const text of ["I didn't spend 200 today", "don't record 200 for food", 'hindi ako gumastos ng 200', 'huwag i-record 200']) assert.equal(ask(text).action, null, text);
    assert.equal(ask('hindi pa bayad ang kuryente').action.sheet, 'pay');
  });
  it('but a polite request does', () => {
    for (const text of ['Can you add 200 for food?', 'please record 50 jeep', 'pakilagay 50 jeep']) assert.equal(ask(text).action.type, 'transaction', text);
    assert.equal(isQuestion(plain('Can I afford 200?')), true);
  });
  it('moving money between accounts, which is not spending', () => {
    const { action } = ask('transfer 500 from BPI to GCash');
    const id = (name) => state.accounts.find((a) => a.name.startsWith(name)).id;
    assert.deepEqual([action.sheet, action.props], ['transfer', { from: id('BPI'), to: id('GCash'), amount: 50000 }]);
    assert.deepEqual(ask('withdraw 500 from bpi').action.props, { from: id('BPI'), to: id('Cash'), amount: 50000 });
    assert.match(ask('transfer 50000 from gcash to bpi').text, /has ₱6,500 to move/);
  });
});

describe('bills and income', () => {
  it('knows bills by their Tagalog names', () => {
    for (const [text, name] of [['binayaran ko na yung kuryente', 'Electricity'], ['bayad na ang netflix', 'Netflix'], ['I paid the meralco bill', 'Electricity']]) assert.equal(ask(text).action.name, name, text);
  });
  it('never records more than what is left on a bill', () => {
    const reply = ask('paid electricity 5000');
    assert.equal(reply.action.sheet, 'bill');
    assert.match(reply.text, /Only ₱2,000 is left/);
  });
  it('does not mistake a meal for the meal plan bill', () => {
    assert.equal(ask('paid 200 for a meal').action.type, 'transaction');
    assert.equal(ask('paid 7500 for meal plan').action.type, 'pay');
  });
  it('records pay that is due against its source, so the next payday moves on', () => {
    const due = { ...state, income: state.income.map((s) => ({ ...s, next_date: today })) };
    const { action } = answer('sumahod na ako', due, overview(due));
    assert.deepEqual([action.type, action.amount], ['receive', state.income[0].amount]);
    assert.equal(ask('sumahod ako ng 20000').action.type, 'transaction'); // not expected for weeks, so it is other money
  });
  it('notices when a draft is out of date', () => {
    const { action } = ask('I paid Netflix');
    assert.equal(outdated(action, state), '');
    const paid = { ...state, bills: state.bills.map((b) => (b.id === action.id ? { ...b, due_date: '2026-02-28' } : b)) };
    assert.match(outdated(action, paid), /already paid/);
    assert.match(outdated(action, { ...state, bills: [] }), /deleted/);
    assert.match(outdated(ask('lunch 120').action, { ...state, categories: [] }), /category was deleted/);
  });
});

describe('questions about the records', () => {
  const spent = (from, to, wanted) => state.transactions.filter((t) => t.type === 'expense' && !t.bill_due && t.date >= from && t.date <= to && (!wanted || wanted.test(category(t.category_id) ?? ''))).reduce((n, t) => n + t.amount, 0);
  const peso = (amount) => `₱${(amount / 100).toLocaleString('en-PH')}`;
  it('adds up spending from the records', () => {
    assert.ok(ask('how much did I spend last month').text.includes(peso(spent('2025-12-01', '2025-12-31'))));
    assert.ok(ask('magkano nagastos ko sa pagkain nakaraang buwan').text.includes(peso(spent('2025-12-01', '2025-12-31', /food|meal/i))));
    assert.match(ask('how much did I spend on grab last month').text, /nothing called “grab”/);
  });
  it('remembers what the question before was about', () => {
    const first = ask('how much did I spend last month');
    const second = ask('how about on transportation', first);
    assert.ok(second.text.includes(peso(spent('2025-12-01', '2025-12-31', /transport/i))));
    assert.match(ask('what about last week', second).text, /Transportation last week/);
  });
  it('answers about pay, accounts, goals and bills', () => {
    assert.match(ask('kailan ang sahod ko').text, /Feb 10, in 27 days/);
    assert.match(ask('magkano laman ng gcash ko').text, /GCash has ₱6,500/);
    assert.match(ask('how is my emergency fund').text, /30% there/);
    assert.match(ask('what is due this week').text, /₱2,000 is due this week/);
    assert.match(ask('anong due bukas').text, /Nothing is due tomorrow/);
    assert.match(ask('is my rent paid').text, /Rent is paid/);
    assert.match(ask('magkano pa pwede kong gastusin').text, /safely spend ₱11,900/);
  });
  it('stays inside what it may look at', () => {
    const without = (topic) => ({ ...state, settings: { ...state.settings, preferences: { ...state.settings.preferences, use: { [topic]: false } } } });
    for (const [topic, text] of [['history', 'how much did I spend last month'], ['history', 'what did I spend the most on'], ['bills', 'is my rent paid'], ['goals', 'how is my emergency fund'], ['goals', 'save 500 for Siargao trip']]) assert.match(answer(text, without(topic), view).text, /not allowed/, text);
  });
  it('does not work out what can be spent before it knows the balance', () => {
    const empty = createBudget(openDatabase(':memory:', today), () => today).getState().state;
    const nothing = overview(empty);
    for (const text of ['how much can I spend', 'can I afford 500', 'help me save 500']) assert.match(answer(text, empty, nothing).text, /don’t know your balance/, text);
    for (const text of ['what bills are due', 'my goals', 'when is payday', 'how much did I spend', 'budget', 'accounts']) assert.ok(answer(text, empty, nothing).text, text);
  });
});

describe('talking about a draft', () => {
  const lunch = ask('lunch 120');
  it('takes yes and no', () => {
    for (const text of ['yes', 'Oo', 'sige po', 'ok', 'tama']) assert.equal(ask(text, lunch).confirm, true, text);
    for (const text of ['no', 'cancel', 'wag na']) assert.ok(ask(text, lunch).dismiss, text);
    assert.equal(ask('yes', ask('zzz 99')).confirm, undefined);
    assert.equal(ask('yes', { ...lunch, done: 'Expense added' }).confirm, undefined); // a second yes saves nothing
  });
  it('changes one part and keeps the rest', () => {
    const cheaper = ask('make it 300', lunch);
    assert.deepEqual([cheaper.action.draft.amount, cheaper.action.draft.note], [30000, 'Lunch']);
    assert.equal(ask('no, yesterday', cheaper).action.draft.date, '2026-01-13');
    assert.equal(category(ask('Transportation', cheaper).action.draft.category_id), 'Transportation');
    assert.equal(ask('make it 0', lunch).action, null);
  });
  it('treats something new as new', () => {
    const coffee = ask('coffee 80', lunch);
    assert.equal(coffee.dismiss, undefined);
    assert.equal(coffee.action.draft.note, 'Coffee');
  });
});

it('compares only a possible number of payments', () => {
  assert.deepEqual([readPayments('6 months'), readPayments('0 months'), readPayments('100 months'), readPayments('today')], [6, null, null, 1]);
  const reply = ask('can I afford 7000 in 0 months');
  assert.equal(reply.purchase, undefined);
  assert.deepEqual(ask('6 months', reply).purchase, { price: 700000, payments: 6 });
});
it('keeps the description short and plain', () => {
  assert.equal(noteOf(plain('spent 150 on food at 7pm'), today), 'Food');
  assert.ok(noteOf(plain(`spent 100 on ${'very '.repeat(60)}long thing`), today).length <= 60);
});
it('never fails, and never drafts what cannot be saved, whatever is typed', () => {
  const words = ['spent', 'paid', '200', '₱', '-5', '1,2', '0', '99999999999', 'yesterday', 'bukas', 'feb 30', 'on', 'for', 'and', ',', 'food', 'gcash', 'netflix', 'rent', '?', 'yes', 'no', 'magkano', 'ba', 'save', 'transfer', 'to', 'budget', 'every 15', 'in 6 months', 'last month', 'hindi', 'k', '.', '1.234', '3', 'shirts', 'salary', 'emergency fund', 'undo', '\\', '(', '[', '*', '$', '𝒳', '😀'];
  let seed = 7;
  const next = (n) => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed % n; };
  let last = null;
  for (let i = 0; i < 6000; i++) {
    const text = Array.from({ length: 1 + next(7) }, () => words[next(words.length)]).join(' ');
    const reply = ask(text, last);
    assert.ok(reply.confirm || reply.text, text);
    for (const { action } of [reply, ...(reply.more ?? [])]) {
      if (!SAVES.includes(action?.type)) continue;
      const { amount, date } = action.draft ?? action;
      assert.ok(Number.isInteger(amount) && amount > 0 && amount <= 10_000_000_000, `${text}: ${amount}`);
      assert.match(date, /^\d{4}-\d\d-\d\d$/, text);
      assert.ok(date <= today, `${text}: ${date}`);
    }
    last = reply.confirm ? null : reply;
  }
});
