// Every form that opens over a page: adding, editing and paying.
import { html, useEffect, useState } from './react.js';
import { Badge, Facts, Form, GoesStays, Guard, Icon, ShareBar, Sheet, Statement, openSheet, usePhone } from './ui.js';
import { amountProblem, dueIn, fullDate, money, parseMoney, shortDate, symbol } from './format.js';
import { addDays, addMonths, daysBetween, readDays } from './dates.js';
import { JarDay, JarForm } from './jar.js';
import { noticeGroups, noticesFor } from './notices.js';
import { GoalCard, Reminders } from './pages.js';
import { BalanceChart } from './balance.js';
import { BillPicker } from './billpicker.js';
import { INCOME_SOURCES, goalFields, goalName, nameOf, pairFields, pairOf, pairStart, payAmount, payFields, payReady, payStart, pick, picked } from './choices.js';
import { AutoPlan } from './autoplan-sheet.js';
import { amountDue, goalProgress, overview, paidTowards, purchase } from './money.js';
import { AccountForm, CardDetails, CheckBalance, Transfer, TransferDone, accountField, usualAccount, flyCard } from './accounts-page.js';
import { afterDeleting, balanceUnknown, carried, duplicateName, mustBeFuture, notFuture, pastDue, payingWarning, savingProblem, savingWarning, sourceFor, sourceProblem, transactionWarning } from './checks.js';

const named = (label = 'Name', max = 60) => ({ name: 'name', label, required: true, max });

/** Income that was already spent or saved: removing it leaves a gap, so say where. */
function incomeUsed(view, entry) {
  if (entry?.type !== 'income') return '';
  const place = view.accounts.find((a) => a.id === entry.account_id);
  const gap = entry.amount - Math.max(0, place ? place.balance : view.cash);
  return gap > 0 ? ` ${money(gap)} of it was already used, so ${place ? place.name : 'your balance'} will show less than zero.` : '';
}

/** What is left once something is saved, for the message that confirms it. */
const leftToSpend = (view) => (view.safe >= 0 ? `You can spend ${money(view.safe)}` : `You are short by ${money(-view.safe)}`);

/** Money just came in and this cycle's savings are not set aside yet: that is the next thing to do. */
const splitNext = (income) => (view) => (view.cash > 0 && view.goals.some((g) => g.still_to_save > 0) ? ['set-aside', { income }] : null);

/** The expenses recorded most often lately, at the amount paid last time, to add again with one tap. */
function usualExpenses(state) {
  const since = addDays(state.today, -60);
  const found = new Map();
  for (const t of state.transactions) {
    if (t.type !== 'expense' || t.bill_due || t.date < since || (!t.note && !t.category_id)) continue;
    const key = `${t.category_id}|${t.note.trim().toLowerCase()}`;
    const { times = 0, entry = t } = found.get(key) ?? {};
    found.set(key, { times: times + 1, entry });
  }
  return [...found.values()].sort((a, b) => b.times - a.times).slice(0, 3).map(({ entry }) => entry);
}

/** What an expense would leave, said under the amount while it is typed. */
function leaves(state, values) {
  const amount = parseMoney(values.amount ?? '');
  if (values.type === 'income' || !(amount > 0) || balanceUnknown(state)) return '';
  const category = values.category_id === '' || values.category_id == null ? null : Number(values.category_id);
  const view = overview({ ...state, transactions: [{ id: 0, type: 'expense', amount, date: values.date || state.today, category_id: category, account_id: values.account_id ? Number(values.account_id) : null, note: '' }, ...state.transactions] });
  const budget = view.categories.find((c) => c.id === category && c.cycle_plan > 0);
  return html`${view.safe >= 0 ? 'You can still spend ' : 'You would be short by '}<strong class="num">${money(Math.abs(view.safe))}</strong>${budget && html`. ${budget.name}: <strong class="num">${money(Math.abs(budget.left))}</strong> ${budget.left < 0 ? 'over' : 'left'}`}.`;
}

function Transaction({ app, draft: given = {} }) {
  const { state } = app;
  const [{ draft, round }, setStart] = useState({ draft: given, round: 0 });
  const [added, setAdded] = useState('');
  const start = (next) => setStart({ draft: next, round: round + 1 });
  useEffect(() => { if (round) document.querySelector('dialog[open] [data-first]')?.focus(); }, [round]);
  const editing = Boolean(draft.id);
  // The categories used most come first.
  const uses = new Map();
  for (const t of state.transactions) uses.set(t.category_id, (uses.get(t.category_id) ?? 0) + 1);
  const categories = [...state.categories].sort((a, b) => (uses.get(b.id) ?? 0) - (uses.get(a.id) ?? 0));
  const before = editing ? state.transactions.find((t) => t.id === draft.id) : undefined;
  const usual = editing || given.amount ? [] : usualExpenses(state);
  return html`
  ${added && html`<p class="added" role="status"><${Icon} name="check" size="18" />${added}</p>`}
  ${usual.length > 0 && html`<div class="usual"><p>Add Again</p><div>${usual.map((t) => html`<button type="button" class="small" key=${t.id} onClick=${() => { setAdded(''); start({ again: true, type: 'expense', amount: t.amount, category_id: t.category_id, note: t.note, ...(t.account_id ? { account_id: t.account_id } : {}) }); }}>
    <span>${t.note || state.categories.find((c) => c.id === t.category_id)?.name || 'Expense'}</span><span class="num">${money(t.amount)}</span></button>`)}</div></div>`}
  <${Form} key=${round} again=${!editing && !given.amount && 'Save and Add Another'}
    initial=${{ type: 'expense', date: state.today, account_id: usualAccount(state, 'expense'), ...draft, ...((editing || draft.again || !categories.length) && draft.category_id == null ? { category_id: 0 } : {}), into_id: draft.type === 'income' && editing ? draft.account_id : usualAccount(state, 'income'), ...(draft.type === 'income' ? { account_id: usualAccount(state, 'expense') } : {}) }} submit=${editing ? 'Save Changes' : 'Add Transaction'}
    fields=${[
      ...(draft.bill_due ? [] : [{ name: 'type', label: 'Type', kind: 'choice', options: [['expense', 'Expense'], ['income', 'Income']] }]),
      { name: 'amount', label: 'Amount', kind: 'money', required: true, big: true, first: !editing, note: (v) => !editing && leaves(state, v), warn: (_, v) => (draft.bill_due ? '' : transactionWarning(state, app.view, v, before)) },
      { name: 'category_id', label: 'Category', kind: 'select', required: true, missing: 'Choose a category, or No category.', numeric: true, placeholder: 'Choose a category', options: [...categories.map((c) => {
        const { cycle_plan: plan, left } = app.view.categories.find((x) => x.id === c.id) ?? {};
        return [c.id, plan > 0 ? `${c.name}, ${money(Math.abs(left))} ${left < 0 ? 'over' : 'left'}` : c.name];
      }), [0, 'No category']], show: (v) => v.type !== 'income' && !draft.bill_due },
      { name: 'date', label: 'Date', kind: 'date', required: true, latest: state.today, check: (value) => (value === before?.date ? '' : notFuture(state.today, 'Add upcoming payments under Bills.')(value)),
        quick: [[state.today, 'Today'], [addDays(state.today, -1), 'Yesterday']] },
      // Income can't arrive on a credit card, so each type has its own list.
      ...accountField(app.view, 'spending', 'Paid With', { show: (v) => (v.type ?? draft.type) !== 'income' }),
      ...accountField(app.view, 'everyday', 'Received In', { name: 'into_id', show: (v) => (v.type ?? draft.type) === 'income' }),
      { name: 'note', label: 'Description', max: 120 },
    ]}
    onSubmit=${async ({ into_id: into, ...v }, more) => {
      const income = (v.type ?? draft.type) === 'income';
      const text = await app.act(editing ? 'Changes saved' : (view) => `${income ? 'Income' : 'Expense'} added. ${leftToSpend(view)}`, editing ? 'PUT' : 'POST', `transactions${editing ? `/${draft.id}` : ''}`,
        { type: draft.type ?? 'expense', category_id: draft.category_id ?? null, ...v, ...(v.category_id === 0 ? { category_id: null } : {}), ...(into === undefined ? {} : { account_id: into }) }, { keep: more, then: income && !editing ? splitNext(v.amount) : undefined });
      if (more) { openSheet.clean(); setAdded(text); start({ type: v.type, date: v.date }); }
    }}
    remove=${editing && {
      what: draft.bill_due ? 'Payment' : 'Transaction', question: draft.bill_due && draft.bill_id ? `Delete this payment? The bill due ${fullDate(draft.bill_due)} will show as unpaid again.` : draft.bill_due ? 'Delete this payment?' : `Delete this transaction?${incomeUsed(app.view, before)}`,
      run: () => app.act('Transaction deleted', 'DELETE', `transactions/${draft.id}`),
    }} />`;
}

function Bill({ app, bill = {} }) {
  const { state } = app;
  const editing = Boolean(bill.id);
  const kinds = [['bill', 'Bill'], ['subscription', 'Subscription']];
  const parts = () => bill.kind === 'installment';
  return html`<${Form}
    initial=${{ kind: 'bill', repeats: 'monthly', due_date: bill.kind === 'installment' ? addMonths(state.today, 1) : state.today, payments: 3, ...bill, price: bill.total ? bill.total - bill.fees : bill.price, fees: bill.fees || undefined }}
    submit=${editing ? 'Save Changes' : 'Add'}
    fields=${[
      ...(bill.kind === 'installment' ? [] : [{ name: 'kind', label: 'Type', kind: 'choice', options: kinds }]),
      { ...named(bill.kind === 'installment' ? 'Item' : 'Bill Name'), warn: duplicateName(state.bills, 'a bill', bill.id) },
      { name: 'amount', label: 'Amount', kind: 'money', required: true, show: (v) => !parts(v) },
      { name: 'price', label: 'Item Price', kind: 'money', required: true, show: parts, check: (value, v) => (parseMoney(value) + (parseMoney(v.fees) || 0) < Number(v.payments) ? 'This is too small to split into that many payments.' : '') },
      { name: 'fees', label: 'Fees and Interest', kind: 'money', zero: true, hint: 'As stated in the seller’s terms. Leave blank if there are none.', show: parts },
      { name: 'payments', label: 'Number of Monthly Payments', kind: 'number', required: true, show: parts, check: (v) => (Number(v) >= 2 && Number(v) <= 60 && Number.isInteger(Number(v)) ? '' : 'Enter a number from 2 to 60.') },
      { name: 'due_date', label: 'Due Date', kind: 'date', required: true, warn: pastDue(state.today) },
      { name: 'repeats', label: 'Frequency', kind: 'select', quiet: true, options: [['monthly', 'Monthly'], ['weekly', 'Weekly'], ['never', 'One time']], show: (v) => !parts(v) },
    ]}
    onSubmit=${(v) => app.act(editing ? 'Changes saved' : `${v.name.trim()} added`, editing ? 'PUT' : 'POST', `bills${editing ? `/${bill.id}` : ''}`, { category_id: bill.category_id ?? null, kind: bill.kind, ...v })}
    remove=${editing && {
      what: 'Bill', question: `Delete ${bill.name}? Payments you already made stay in your transactions.`,
      run: () => app.act(`${bill.name} deleted`, 'DELETE', `bills/${bill.id}`),
    }}>
    ${(v) => parts(v) && parseMoney(v.price) > 0 && Number(v.payments) >= 2 && Number(v.payments) <= 60 && html`<${Facts} facts=${(() => {
      const result = purchase(state, { price: parseMoney(v.price), fees: parseMoney(v.fees) || 0, payments: Math.floor(Number(v.payments)) });
      return [['Monthly payment', money(result.first)], ['Total payment', money(result.total)]];
    })()} />`}
  <//>`;
}

function Pay({ app, bill }) {
  const { state } = app;
  const left = amountDue(bill) - paidTowards(state, bill);
  const [part, setPart] = useState(false);
  return html`
    <${Facts} facts=${[['Due date', fullDate(bill.due_date)], ['Remaining amount', money(left)], ...(bill.kind === 'installment' ? [['Payment', `${bill.payments_made + 1} of ${bill.payments}`]] : [])]} />
    <${Form} key=${part} submit="Record Payment" initial=${{ amount: part ? undefined : left, date: state.today, account_id: usualAccount(state, 'bill') }}
      fields=${[
        ...(part ? [{ name: 'amount', label: 'Amount Paid', kind: 'money', required: true, check: (v) => (parseMoney(v) > left ? `Amount must not exceed ${money(left)}.` : '') }] : []),
        { name: 'date', label: 'Payment Date', kind: 'date', required: true, latest: state.today, check: notFuture(state.today) },
        ...accountField(app.view, 'spending', 'Paid With'),
      ]}
      secondary=${html`<button type="button" class="link" onClick=${() => setPart(!part)}>${part ? 'Pay in full' : 'Make a partial payment'}</button>`}
      onSubmit=${(v) => app.act(v.amount && v.amount < left ? 'Partial payment recorded' : (view) => `${bill.name} paid. ${view.reserved > 0 ? `${money(view.reserved)} of bills to go` : 'All bills are paid'}`, 'POST', `bills/${bill.id}/pay`, { amount: left, ...v })}>${(v) => { const warning = payingWarning(app.view, v.account_id, part ? parseMoney(v.amount) || 0 : left); return warning && !balanceUnknown(state) && html`<p class="warning" role="status"><${Icon} name="alert" size="16" /><span>${warning}</span></p>`; }}<//>
    <p class="hint">This only records a payment you have made. No money is transferred.</p>`;
}

const Category = ({ app, category = {} }) => html`<${Form}
  initial=${{ plan_every: 'month', ...category }} submit=${category.id ? 'Save Changes' : 'Add Category'}
  fields=${[
    named('Name', 40),
    { name: 'plan', label: 'Budget', kind: 'money', hint: 'Leave blank to track spending without a limit.' },
    { name: 'plan_every', label: 'Budget Period', kind: 'choice', options: [['month', 'Monthly'], ['week', 'Weekly']] },
  ]}
  onSubmit=${(v) => app.act(category.id ? 'Changes saved' : `${v.name.trim()} added`, category.id ? 'PUT' : 'POST', `categories${category.id ? `/${category.id}` : ''}`, v)}
  remove=${category.id && {
    what: 'Category', question: `Delete ${category.name}? Its transactions stay, without a category.`,
    run: () => app.act(`${category.name} deleted`, 'DELETE', `categories/${category.id}`),
  }} />`;

const Income = ({ app, source = {} }) => html`<${Form}
  initial=${{ ...payStart(source), ...(source.id ? {} : { account_id: usualAccount(app.state, 'income') }), ...picked(source.name, INCOME_SOURCES) }} submit=${source.id ? 'Save Changes' : 'Add Income Source'}
  fields=${[
    ...pick('Income Source', 'Source Name', INCOME_SOURCES),
    payAmount,
    ...payFields(app.state.today),
    ...accountField(app.view, 'everyday', 'Goes Into'),
  ]}
  onSubmit=${(v) => { const ready = payReady(nameOf(v), app.state.today); return app.act(source.id ? 'Changes saved' : `${ready.name.trim()} added`, source.id ? 'PUT' : 'POST', `income${source.id ? `/${source.id}` : ''}`, ready); }}
  remove=${source.id && {
    what: 'Income Source', question: `Delete ${source.name}? Income already recorded will stay.`,
    run: () => app.act(`${source.name} deleted`, 'DELETE', `income/${source.id}`),
  }} />`;

/** Recording the same payday twice would count it twice. */
function recordedAlready(state, source) {
  const last = state.transactions.find((t) => t.income_id === source.id && t.date >= addDays(state.today, -5));
  return last && source.next_date > state.today ? `You already have ${money(last.amount)} from ${source.name} on ${shortDate(last.date)}. The next one is expected ${shortDate(source.next_date)}.` : '';
}

const Receive = ({ app, source }) => html`<${Form} submit="Record Income" initial=${{ amount: source.amount, date: app.state.today, account_id: source.account_id ?? usualAccount(app.state, 'income') }}
  fields=${[
    { name: 'amount', label: 'Amount Received', kind: 'money', required: true, warn: () => recordedAlready(app.state, source) },
    { name: 'date', label: 'Date Received', kind: 'date', required: true, latest: app.state.today, check: notFuture(app.state.today) },
    ...accountField(app.view, 'everyday', 'Received In'),
  ]}
  onSubmit=${(v) => app.act((view) => `${source.name} added. ${leftToSpend(view)}`, 'POST', `income/${source.id}/receive`, v, { then: splitNext(v.amount) })} />
  ${!source.auto && source.repeats !== 'irregular' && html`<p class="hint">Tired of recording this? <button type="button" class="link" onClick=${() => app.open('income', { source })}>Let Montra add it on payday</button></p>`}`;

/** Pay that Montra added by itself. The person says it is here, that the amount was different, or that it is late. */
function PayCame({ app, entry }) {
  const [other, setOther] = useState(false);
  const [failure, setFailure] = useState('');
  const [working, setWorking] = useState(false);
  const place = app.state.accounts.find((a) => a.id === entry.account_id)?.name;
  const send = (message, body, then) => app.act(message, 'POST', `transactions/${entry.id}/check`, body, then && { then });
  const answer = async (work) => { setWorking(true); setFailure(''); try { await work(); } catch (error) { setFailure(error.message); setWorking(false); } };
  if (other) {
    return html`<${Form} submit="Save Amount" initial=${{ amount: entry.amount }} secondary=${html`<button type="button" class="link" onClick=${() => setOther(false)}>Back</button>`}
      fields=${[{ name: 'amount', label: 'Amount Received', kind: 'money', required: true, big: true, first: true, hint: `Montra added ${money(entry.amount)}.` }]}
      onSubmit=${(v) => send((view) => `${entry.note} saved. ${leftToSpend(view)}`, { answer: 'here', amount: v.amount }, splitNext(v.amount))} />`;
  }
  return html`<div class="pay-came"><p class="big num">+${money(entry.amount)}</p>
    <p class="lead">Added on ${fullDate(entry.date)}${place ? ` to ${place}` : ''}. Is it in your account?</p>
    <div class="buttons"><button type="button" class="primary" disabled=${working} onClick=${() => answer(() => send((view) => `Great. ${leftToSpend(view)}`, { answer: 'here' }, splitNext(entry.amount)))}>Yes, It Is Here</button>
      <button type="button" disabled=${working} onClick=${() => setOther(true)}>Different Amount</button>
      <button type="button" disabled=${working} onClick=${() => answer(() => send((view) => (app.state.transactions.some((t) => t.auto_on > entry.auto_on && t.income_id === entry.income_id) ? 'Taken out of your balance' : 'Taken out of your balance. Montra will ask again'), { answer: 'not_yet' }))}>Not Yet</button></div>
    ${failure && html`<p class="error block" role="alert"><${Icon} name="alert" size="18" />${failure}</p>`}</div>`;
}

function Goal({ app, goal = {} }) {
  const { state, view } = app;
  const progress = view.goals.find((g) => g.id === goal.id);
  /** What the numbers typed so far add up to. */
  const forecast = (v) => {
    const target = parseMoney(v.target);
    const plan = parseMoney(v.plan);
    if (!(target > 0)) return null;
    const saved = goal.id ? 0 : parseMoney(v.saved) || 0;
    const { finish, suggested, late, left } = goalProgress({ ...state, moves: goal.id ? state.moves : [{ goal_id: 0, amount: saved, date: '2000-01-01' }] },
      { id: 0, ...goal, target, plan: plan > 0 ? plan : null, deadline: v.deadline || null }, view.cycle);
    if (!left) return null;
    if (finish) return html`<p class=${`forecast ${late ? 'behind' : ''}`} role="status">At this rate you reach it in <strong>${shortDate(finish, true)}</strong>${v.deadline ? (late ? `, after your target date. ${money(suggested ?? left)} a month would make it.` : ', in time for your target date.') : '.'}</p>`;
    return suggested ? html`<p class="forecast" role="status">Save <strong>${money(suggested)}</strong> a month to reach it by ${shortDate(v.deadline, true)}.</p>` : null;
  };
  return html`<${Form} initial=${{ account_id: goal.id ? undefined : state.accounts.find((a) => a.use === 'savings' && a.counted)?.id, ...goal }} submit=${goal.id ? 'Save Changes' : 'Add Goal'}
    fields=${[
      ...(goal.id ? [named('Goal Name')] : goalFields),
      { name: 'target', label: 'Target Amount', kind: 'money', required: true,
        warn: (value) => (goal.id && parseMoney(value) <= progress.saved ? `You already saved ${money(progress.saved)}, so this goal will show as reached.` : '') },
      ...(goal.id ? [] : [{ name: 'saved', label: 'Amount Already Saved', kind: 'money', check: (value, v) => (parseMoney(value) > parseMoney(v.target) ? 'Amount already saved cannot exceed the target.' : '') }]),
      { name: 'plan', label: 'Monthly Contribution', kind: 'money' },
      { name: 'deadline', label: 'Target Date', kind: 'date', check: mustBeFuture(state.today, goal.deadline) },
      ...accountField(view, 'savings', 'Keep Money In'),
    ]}
    onSubmit=${(v) => { const ready = goal.id ? v : goalName(v); return app.act(goal.id ? 'Changes saved' : `${ready.name.trim()} added`, goal.id ? 'PUT' : 'POST', `goals${goal.id ? `/${goal.id}` : ''}`, ready); }}
    remove=${goal.id && {
      what: 'Goal', question: `Delete ${goal.name}?${afterDeleting(view, progress)}`,
      run: () => app.act(`${goal.name} deleted`, 'DELETE', `goals/${goal.id}`),
    }}>${forecast}<//>`;
}

function Bills({ app }) {
  const [rows, setRows] = useState([]);
  return html`<${BillPicker} state=${app.state} rows=${rows} setRows=${setRows} submit=${rows.length > 1 ? `Add ${rows.length} Bills` : 'Add Bill'}
    onSubmit=${(bills) => app.act(bills.length > 1 ? `${bills.length} bills added` : `${bills[0].name} added`, 'POST', 'setup', { bills })} />
    <p class="hint">Paying for an item in parts? <button type="button" class="link" onClick=${() => app.open('bill', { bill: { kind: 'installment' } })}>Add an installment</button></p>`;
}

const Move = ({ app, goal, direction, amount }) => {
  const wanted = Math.min(amount ?? goal.still_to_save ?? 0, Math.max(0, app.view.cash));
  const source = sourceFor(app.view, wanted);
  const there = app.view.accounts.find((a) => a.id === source);
  const start = Math.min(wanted, Math.max(0, there ? there.balance : wanted)); // never more than that account has
  return html`
  <${Facts} facts=${direction === 'in' ? [['Current balance', money(app.view.cash)], ['Planned contribution', money(goal.still_to_save)]] : [['Saved', money(goal.saved)]]} />
  <${Form} submit=${direction === 'in' ? 'Set Aside' : 'Withdraw'} initial=${{ account_id: source ?? '', amount: direction === 'in' ? start || undefined : undefined }}
    fields=${[{ name: 'amount', label: 'Amount', kind: 'money', required: true, big: true, first: true, check: savingProblem(goal, app.view, direction),
      warn: (value) => (direction === 'in' ? savingWarning(goal, app.view, value) : '') },
      ...accountField(app.view, 'everyday', direction === 'in' ? 'Take From' : 'Return To')]}
    onSubmit=${(v) => app.act(direction === 'in' ? (view) => `${money(v.amount)} set aside. ${view.to_save > 0 ? `${money(view.to_save)} left to set aside this cycle` : 'This cycle’s savings are done'}` : `${money(v.amount)} withdrawn and back in your balance`, 'POST', `goals/${goal.id}/moves`, { ...v, direction })} />
  <p class="hint">${direction === 'in' ? 'This amount is set aside and is not counted as an expense.' : 'This amount returns to your current balance.'}</p>`;
};

/** Splits money between goals in one step. Opens by itself once income is recorded, because that is when saving is easiest. */
function SetAside({ app, income }) {
  const { view } = app;
  const goals = view.goals.filter((g) => g.still_to_save > 0);
  const wanted = goals.reduce((n, g) => n + g.still_to_save, 0);
  const source = sourceFor(view, wanted);
  const there = view.accounts.find((a) => a.id === source);
  let room = Math.max(0, Math.min(view.cash, there ? there.balance : view.cash));
  const start = Object.fromEntries(goals.map((g) => { const part = Math.min(room, g.still_to_save); room -= part; return [`g${g.id}`, part || undefined]; }));
  const total = (v) => goals.reduce((n, g) => n + (parseMoney(v[`g${g.id}`] ?? '') || 0), 0);
  const free = Math.max(0, view.safe);
  if (!goals.length) return html`<p>This cycle’s savings are already set aside.</p>`;
  return html`${income ? html`<div class="split-up"><p class="lead"><strong class="num">${money(income)}</strong> is in. Until ${shortDate(view.until)}, your balance goes to:</p>
      <${ShareBar} parts=${[['brand', view.reserved + view.carry], ['savings', view.to_save], ['gold', free]]} />
      <ul class="shares plain-shares">${[['brand', 'Bills, kept for you', view.reserved + view.carry], ['savings', 'Savings, to set aside now', view.to_save], ['gold', 'To spend', free]].map(([tone, name, amount]) => html`<li key=${tone}><i class=${tone} aria-hidden="true" /><span class="grow">${name}</span><strong class="num">${money(amount)}</strong></li>`)}</ul></div>`
      : html`<p class="lead">Change any amount, or clear it to skip that goal this time.</p>`}
    <${Form} submit="Set Aside" initial=${{ ...start, account_id: source ?? '' }} secondary=${html`<button type="button" class="link" onClick=${app.close}>Not Now</button>`}
      fields=${[...goals.map((g) => ({ name: `g${g.id}`, label: g.name, kind: 'money', quiet: true, hint: `${money(g.still_to_save)} planned this cycle`,
        check: (value, v) => (parseMoney(value) > g.left ? `This goal only needs ${money(g.left)} more.` : total(v) > view.cash ? `That is more than your balance of ${money(Math.max(0, view.cash))}.` : '') })),
        ...accountField(view, 'everyday', 'Take From', { check: (id, v) => sourceProblem(view, id, total(v)) })]}
      onSubmit=${(v) => { const moves = goals.map((g) => ({ goal_id: g.id, amount: v[`g${g.id}`] })).filter((m) => m.amount > 0);
        if (!moves.length) throw new Error('Enter an amount for at least one goal, or choose Not Now.');
        return app.act((after) => `${money(moves.reduce((n, m) => n + m.amount, 0))} set aside. ${leftToSpend(after)}`, 'POST', 'set-aside', { moves, account_id: v.account_id ?? null }); }}>
      ${(v) => html`<div class="leaves"><p><span>Set aside in all</span><strong class="num">${money(total(v))}</strong></p></div>`}<//>`;
}

const Cycle = ({ app, renew }) => html`<${Form} initial=${renew ? { ...app.state.settings, cycle_start: app.state.today, cycle_end: addDays(app.state.today, daysBetween(app.state.settings.cycle_start, app.state.settings.cycle_end)) } : { ...app.state.settings, cycle_day: Number(readDays(app.state.settings.pay_days, 1)?.[0] ?? app.state.settings.cycle_day), ...pairStart(readDays(app.state.settings.pay_days, 2) ?? [1, 16]) }} submit="Save Changes"
  fields=${[
    { name: 'cycle_type', label: 'Budget Cycle', kind: 'select', quiet: true, options: [['monthly', 'Monthly'], ['semimonthly', 'Twice a month'], ['weekly', 'Weekly'], ['irregular', 'Irregular income'], ['custom', 'Custom dates']] },
    { name: 'cycle_day', label: 'Start Day of the Month', kind: 'number', required: true, hint: 'For example, the day you’re usually paid.', show: (v) => v.cycle_type === 'monthly', check: (v) => (Number(v) >= 1 && Number(v) <= 31 ? '' : 'Enter a day from 1 to 31.') },
    ...pairFields((v) => v.cycle_type === 'semimonthly').map((field) => (field.name === 'pair' ? { ...field, label: 'Starts On' } : { ...field, label: field.label.replace('Payday', 'Start Day') })),
    { name: 'week_start', label: 'Start Day of the Week', kind: 'select', numeric: true, quiet: true, options: ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'].map((d, i) => [i, d]), show: (v) => v.cycle_type === 'weekly' },
    { name: 'cycle_start', label: 'Start Date', kind: 'date', value: app.state.today, required: true, show: (v) => v.cycle_type === 'custom' || v.cycle_type === 'irregular' },
    { name: 'cycle_end', label: 'End Date', kind: 'date', required: true, check: (value, v) => (v.cycle_start && value <= v.cycle_start ? 'End date must be after the start date.' : ''), show: (v) => v.cycle_type === 'custom' || v.cycle_type === 'irregular' },
  ]}
  onSubmit=${({ pair, first_day, second_day, cycle_day: day, ...v }) => app.act('Budget cycle updated', 'PUT', 'settings', { ...v,
    ...(v.cycle_type === 'monthly' ? { pay_days: String(day) } : v.cycle_type === 'semimonthly' ? { pay_days: pairOf({ repeats: 'semimonthly', pair, first_day, second_day }) } : {}) })} />
  <p class="hint">Plans set per month or per week are adjusted to fit the cycle you choose.</p>`;

const Lifestyle = ({ app }) => html`<${Form} initial=${app.state.settings.preferences} submit="Save"
  fields=${[
    { name: 'meals', label: 'Meals Already Covered', max: 60, hint: 'For example, weekday lunches and dinners.' },
    { name: 'commute_name', label: 'Alternative Transportation', max: 30, hint: 'For example, shuttle or jeepney.' },
    { name: 'commute_fare', label: 'Alternative Fare', kind: 'money' },
    { name: 'commute_minutes', label: 'Alternative Travel Time (Minutes)', kind: 'number' },
    { name: 'ride_minutes', label: 'Booked Ride Travel Time (Minutes)', kind: 'number' },
    { name: 'late_trips', label: 'Late Trips per Month', kind: 'number', hint: 'Trips where a booked ride feels safer.' },
  ]}
  onSubmit=${(v) => app.act('Preferences saved', 'PUT', 'settings', { preferences: v })} />`;

const Cash = ({ app }) => html`<${Form} submit="Update Balance" initial=${{ cash: balanceUnknown(app.state) ? undefined : Math.max(0, app.view.cash) }}
  fields=${[{ name: 'cash', label: 'Current Balance', kind: 'money', zero: true, big: true, first: true, required: true, hint: 'Include cash, bank accounts and e-wallets. Leave out your savings goals.' }]}
  onSubmit=${(v) => app.act('Balance updated', 'PUT', 'settings', { opening_cash: app.state.settings.opening_cash + (v.cash - app.view.cash) })} />`;

const Plans = ({ app, action }) => html`
  <p>This changes your plans only. Nothing is spent or moved.</p>
  <table class="changes"><thead><tr><th>Plan</th><th>Now</th><th>New</th></tr></thead><tbody>
    ${[...action.categories, ...action.goals].map((c) => html`<tr key=${c.name}><td>${c.name}</td><td class="num">${money(c.from ?? 0)}</td><td class="num"><strong>${money(c.plan)}</strong></td></tr>`)}
  </tbody></table>
  <${Form} fields=${[]} submit="Apply Changes" secondary=${html`<button type="button" class="link" onClick=${app.close}>Keep Current Plans</button>`}
    onSubmit=${() => app.act('Plans updated', 'PUT', 'plans', { categories: action.categories.map(({ id, plan }) => ({ id, plan })), goals: action.goals.map(({ id, plan }) => ({ id, plan })) })} />`;

/** Says what goes and what stays before anything is removed. The person's own records also need a typed word. */
function Erase({ app }) {
  const { state } = app;
  const sample = state.settings.sample === 1;
  return html`<div class="erase" onInput=${(event) => event.stopPropagation()}>
    <p>${sample ? 'The example numbers go away, and you set up Montra with your own.' : 'You will start again from an empty Montra.'}</p>
    <${GoesStays} state=${state} stays="Your account, name and sign-in" />
    <${Form} danger submit=${sample ? 'Clear Sample Data' : 'Delete All Records'}
      fields=${sample ? [] : [{ name: 'word', label: 'Type DELETE to confirm', required: true, missing: 'Type the word DELETE.', max: 10, check: (v) => (String(v).trim().toUpperCase() === 'DELETE' ? '' : 'Type the word DELETE.') }]}
      secondary=${html`<button type="button" onClick=${app.close}>${sample ? 'Keep Sample' : 'Keep Records'}</button>`}
      onSubmit=${() => app.act(sample ? 'Sample data cleared' : 'All records deleted', 'POST', 'erase')} />
    <p class="hint">You can undo this for 30 seconds after.</p></div>`;
}

const Note = ({ app, note = {} }) => html`<${Form} initial=${{ color: 'gold', ...note }} submit=${note.id ? 'Save Changes' : 'Save Note'}
  fields=${[
    { name: 'title', label: 'Title', required: true, max: 60 },
    { name: 'body', label: 'Details', kind: 'textarea', max: 500 },
    { name: 'date', label: 'Pin to Date', kind: 'date', hint: 'Leave blank to keep it in your notes list.' },
    { name: 'color', label: 'Color', kind: 'swatch', options: [['gold', 'Yellow'], ['teal', 'Green'], ['rose', 'Rose'], ['sky', 'Blue']] },
  ]}
  onSubmit=${async (v) => { await app.act(note.id ? 'Note saved' : v.date ? `Pinned to ${shortDate(v.date)}` : 'Note saved', note.id ? 'PUT' : 'POST', `notes${note.id ? `/${note.id}` : ''}`, { done: Boolean(note.done), ...v }); if (v.date && app.page === 'calendar') app.setDay(v.date); }}
  remove=${note.id && { what: 'Note', question: `Delete “${note.title}”?`, run: () => app.act('Note deleted', 'DELETE', `notes/${note.id}`) }} />`;

// ---------- Opened by the shortcuts on Home ----------

const Pick = ({ items }) => html`<ul class="rows">${items.map(([key, name, text, amount, run]) => html`<li key=${key}><button type="button" class="row" onClick=${run}><${Badge} name=${name} />
  <span class="grow"><strong>${name}</strong><small>${text}</small></span><span class="num">${amount}</span><${Icon} name="next" size="16" /></button></li>`)}</ul>`;

const ChooseBill = ({ app }) => html`<p class="lead">Which bill did you pay?</p>
  <${Pick} items=${app.state.bills.filter((b) => !b.paid).sort((a, b) => (a.due_date < b.due_date ? -1 : 1)).map((b) => [b.id, b.name,
    dueIn(daysBetween(app.state.today, b.due_date), b.due_date), money(amountDue(b) - paidTowards(app.state, b)), () => app.open('pay', { bill: b })])} />`;
const ChooseGoal = ({ app }) => {
  const { view } = app;
  const waiting = view.goals.filter((g) => g.still_to_save > 0);
  return html`${waiting.length > 1 && html`<button type="button" class="primary save-all" onClick=${() => app.open('set-aside')}>Set Aside All, ${money(view.to_save)}</button>`}
    <p class="lead">${waiting.length > 1 ? 'Or choose one goal' : 'Which goal is this for?'}</p>
    <${Pick} items=${view.goals.filter((g) => g.left > 0).sort((a, b) => (b.still_to_save > 0) - (a.still_to_save > 0)).map((g) => [g.id, g.name, g.still_to_save > 0 ? `${money(g.still_to_save)} to set aside this cycle` : `${money(g.saved)} of ${money(g.target)}`, '', () => app.open('move', { goal: g, direction: 'in' })])} />`;
};

const Working = ({ app }) => {
  const { view } = app;
  const short = view.safe < 0;
  return html`<p class="lead">Money for your bills and savings until ${shortDate(view.until)} is set aside first. What is left is yours to use.</p>
    <${Statement} rows=${[['cash', 'Current balance', view.cash], ['bills', 'Upcoming bills', -view.reserved], ...carried(view), ['savings', 'Planned savings', -view.to_save], ...(view.owed > 0 ? [['cash', 'Owed on credit cards', -view.owed]] : []), ['safe', short ? 'Short by' : 'You can spend', Math.abs(view.safe)]]} />
    ${!short && html`<p class="hint">Spread over ${view.days} ${view.days === 1 ? 'day' : 'days'}, that is ${money(Math.floor(view.per_day / 100) * 100)} a day.</p>`}
    ${view.accounts.some((a) => a.use === 'everyday') && html`<h2>What is in your balance</h2>
      <${Facts} facts=${[...view.accounts.filter((a) => a.use === 'everyday').map((a) => [a.name, money(a.balance)]), ...(view.loose ? [['Not in an account', money(view.loose)]] : [])]} />
      <p class="hint">Savings accounts are never counted as money to spend.</p>`}
    <h2>Your balance until payday</h2><${BalanceChart} state=${app.state} view=${view} />`;
};

/** Type a price to see what buying it today would leave. Nothing is saved until it's added. */
function Afford({ app }) {
  const { view } = app;
  const [price, setPrice] = useState('');
  const amount = parseMoney(price) || 0;
  const problem = price.trim() ? amountProblem(price, true) : '';
  const left = view.safe - amount;
  const verdict = !amount ? null : left >= 0 ? ['yes', 'Yes, you can buy it', html`You would have <strong class="num">${money(left)}</strong> left, or <strong class="num">${money(Math.floor(left / view.days / 100) * 100)}</strong> a day until ${shortDate(view.until)}.`]
    : amount <= view.cash ? ['wait', 'Better to wait', html`You have the cash, but <strong class="num">${money(Math.min(amount, -left))}</strong> of it is for your bills and savings.`]
      : ['no', 'Not right now', html`It costs <strong class="num">${money(amount - Math.max(0, view.cash))}</strong> more than your balance.`];
  return html`<form onSubmit=${(e) => { e.preventDefault(); if (amount) app.open('transaction', { draft: { type: 'expense', amount } }); }}>
    <div class="field"><label for="price">How much is it?</label><span class="with-symbol big"><span aria-hidden="true">${symbol()}</span>
      <input id="price" data-first inputMode="decimal" autoComplete="off" placeholder="0" value=${price} aria-describedby="price-note" aria-invalid=${problem ? 'true' : undefined} onChange=${(e) => setPrice(e.target.value.replace(/[^\d.,-]/g, ''))} /></span></div>
    <div aria-live="polite" id="price-note">${problem ? html`<p class="error"><${Icon} name="alert" size="16" />${problem}</p>` : verdict ? html`<div class=${`verdict ${verdict[0]}`}><strong><${Icon} name=${verdict[0] === 'yes' ? 'check' : 'alert'} size="20" />${verdict[1]}</strong><p>${verdict[2]}</p></div>` : html`<p class="hint">You can spend ${money(Math.max(0, view.safe))} until ${shortDate(view.until)}.</p>`}</div>
    ${amount > 0 && html`<div class="buttons"><button class="primary">Add as Expense</button></div>`}</form>`;
}

/** The bell's list: what is owed soon and whether the balance covers it, then each thing with the button that deals with it. */
function Notices({ app, fresh = [] }) {
  const { view } = app;
  const list = noticesFor(app.state, view);
  const owed = list.reduce((n, x) => n + (x.owed ?? 0), 0);
  const next = view.due.find((d) => d.days >= 0);
  const run = (n) => { if (n.open) app.open(...n.open); else { app.close(); app.go(...n.go); } };
  return html`<div class="notices">
    ${owed > 0 && html`<div class="owed"><p>To pay by ${shortDate(addDays(app.state.today, 3))}</p><strong class="num">${money(owed)}</strong>
      <p class=${view.cash >= owed ? 'enough' : 'not-enough'}><${Icon} name=${view.cash >= owed ? 'check' : 'alert'} size="16" />${view.cash >= owed ? `Your ${money(view.cash)} balance covers it` : `${money(owed - Math.max(0, view.cash))} more than your balance`}</p></div>`}
    ${noticeGroups(list).map(([title, items]) => html`<section key=${title}><h3>${title}</h3><ul class="rows">${items.map((n) => html`<li class=${`row ${n.tone ?? ''}-row`} key=${n.key}><${Badge} name=${n.title} icon=${n.icon} />
      <span class="grow"><strong>${n.title}${fresh.includes(n.key) && html`<i class="new-dot" role="img" aria-label="New" />`}</strong><small class=${n.tone ?? ''}>${n.text}</small></span><button type="button" class="small" aria-label=${`${n.label}: ${n.title}`} onClick=${() => run(n)}>${n.label}</button></li>`)}</ul></section>`)}
    ${!list.length && html`<div class="caught-up"><${Badge} icon="check" /><strong>You’re all caught up</strong>
      <p>${next ? `Next is ${next.bill.name}, ${money(next.left)}, ${dueIn(next.days, next.due).replace(/^D/, 'd')}.` : 'Bills due soon, paydays and budgets you go over will show here.'}</p></div>`}
    <ul class="rows on-device"><${Reminders} app=${app} /></ul></div>`;
}

const SHEETS = {
  notices: [() => 'Notifications', Notices],
  account: [(p) => (p.account?.id ? `Edit ${p.account.name}` : 'Add Account'), AccountForm], 'check-balance': [() => 'Update Balance', CheckBalance],
  card: [(p, app) => app.view.accounts.find((a) => a.id === p.id)?.name ?? 'Account', CardDetails],
  transfer: [(p, app) => { const to = app.view.accounts.find((a) => a.id === p.to); return to?.use === 'credit' ? `Pay ${to.name}` : 'Transfer Between Accounts'; }, Transfer], 'transfer-done': [() => 'Transfer', TransferDone],
  'choose-bill': [() => 'Pay a Bill', ChooseBill], 'choose-goal': [() => 'Set Aside Savings', ChooseGoal],
  working: [() => 'How This Is Calculated', Working], afford: [() => 'Can I Buy It?', Afford],
  jar: [() => 'Jar Settings', ({ app }) => html`<${JarForm} app=${app} jar=${app.view.jar} />`], 'jar-day': [(p) => fullDate(p.date), JarDay],
  note: [(p) => (p.note?.id ? 'Edit Note' : 'New Note'), Note],
  transaction: [(p) => (p.draft?.id ? 'Edit Transaction' : 'Add Transaction'), Transaction],
  bill: [(p) => (p.bill?.id ? `Edit ${p.bill.name}` : p.bill?.kind === 'installment' ? 'Add Installment' : 'Add Bill'), Bill],
  bills: [() => 'Add Bills', Bills],
  pay: [(p) => `Pay ${p.bill.name}`, Pay],
  category: [(p) => (p.category?.id ? `Edit ${p.category.name}` : 'Add Category'), Category],
  income: [(p) => (p.source?.id ? `Edit ${p.source.name}` : 'Add Income Source'), Income],
  autoplan: [() => 'Automatic Budget', AutoPlan], 'pay-came': [(p) => `Your ${p.entry.note} came in`, PayCame],
  receive: [(p) => `${p.source.name} received`, Receive],
  'goal-view': [(p, app) => app.view.goals.find((g) => g.id === p.id)?.name ?? 'Goal', ({ app, id }) => { const g = app.view.goals.find((x) => x.id === id); return g ? html`<div class="goal-list goal-alone"><${GoalCard} app=${app} g=${g} alone /></div>` : html`<p>This goal was deleted.</p>`; }],
  goal: [(p) => (p.goal?.id ? `Edit ${p.goal.name}` : 'New Goal'), Goal],
  move: [(p) => (p.direction === 'in' ? `Set Aside for ${p.goal.name}` : `Withdraw from ${p.goal.name}`), Move],
  'set-aside': [(p) => (p.income ? 'Split Your Money' : 'Set Aside Savings'), SetAside],
  cycle: [() => 'Budget Cycle', Cycle], lifestyle: [() => 'Lifestyle Preferences', Lifestyle], cash: [() => 'Update Balance', Cash],
  confirm: [(p) => p.title, (props) => html`<${Confirm} ...${props} />`],
  plans: [() => 'Review Changes', Plans], erase: [(p, app) => (app.state.settings.sample ? 'Clear sample data?' : 'Delete all your records?'), Erase],
};

/** Asks before something that is hard to take back. run does it; an error it throws is shown here. */
const Confirm = ({ app, text, yes, no, busy, run }) => html`<p>${text}</p>
  <${Form} danger fields=${[]} submit=${yes} busy=${busy} secondary=${html`<button type="button" class="link" onClick=${app.close}>${no}</button>`} onSubmit=${run} />`;

export function OpenSheet({ app }) {
  const phone = usePhone();
  if (!app.sheet) return null;
  const [name, props = {}] = app.sheet;
  const [title, Content] = SHEETS[name];
  return html`<${Sheet} key=${name} small=${name === 'confirm' || name === 'erase'} fly=${phone && name === 'card' ? flyCard : undefined} title=${title(props, app)} onClose=${app.close}><${Guard}><${Content} app=${app} ...${props} /><//><//>`;
}
