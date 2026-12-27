// Every form that opens over a page: adding, editing and paying.
import { html, useState } from './react.js';
import { Facts, Form, Sheet } from './ui.js';
import { fullDate, money, parseMoney, shortDate } from './format.js';
import { addMonths } from './dates.js';
import { BillPicker } from './billpicker.js';
import { INCOME_SOURCES, goalFields, goalName, nameOf, pick, picked } from './choices.js';
import { amountDue, paidTowards, purchase } from './money.js';

const named = (label = 'Name', max = 60) => ({ name: 'name', label, required: true, max });
const categoryField = (state) => ({
  name: 'category_id', label: 'Category', kind: 'select', numeric: true, quiet: true,
  options: [['', 'Uncategorized'], ...state.categories.map((c) => [c.id, c.name])],
});

function Transaction({ app, draft = {} }) {
  const { state } = app;
  const editing = Boolean(draft.id);
  return html`<${Form}
    initial=${{ type: 'expense', date: state.today, ...draft }} submit=${editing ? 'Save Changes' : 'Add Transaction'}
    fields=${[
      ...(draft.bill_due ? [] : [{ name: 'type', label: 'Type', kind: 'choice', options: [['expense', 'Expense'], ['income', 'Income']] }]),
      { name: 'amount', label: 'Amount', kind: 'money', required: true },
      { ...categoryField(state), show: (v) => v.type !== 'income' && !draft.bill_due },
      { name: 'note', label: 'Description', max: 120 },
      { name: 'date', label: 'Date', kind: 'date', required: true },
    ]}
    onSubmit=${(v) => app.act(editing ? 'Changes saved' : v.type === 'income' ? 'Income added' : 'Expense added', editing ? 'PUT' : 'POST', `transactions${editing ? `/${draft.id}` : ''}`, { type: draft.type ?? 'expense', category_id: draft.category_id ?? null, ...v })}
    remove=${editing && {
      what: 'Transaction', question: draft.bill_due ? 'Delete this payment? The bill will show as unpaid again.' : 'Delete this transaction?',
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
      named(bill.kind === 'installment' ? 'Item' : 'Bill Name'),
      { name: 'amount', label: 'Amount', kind: 'money', required: true, show: (v) => !parts(v) },
      { name: 'price', label: 'Item Price', kind: 'money', required: true, show: parts },
      { name: 'fees', label: 'Fees and Interest', kind: 'money', zero: true, hint: 'As stated in the seller’s terms. Leave blank if there are none.', show: parts },
      { name: 'payments', label: 'Number of Monthly Payments', kind: 'number', required: true, show: parts, check: (v) => (Number(v) >= 2 && Number(v) <= 60 && Number.isInteger(Number(v)) ? '' : 'Enter a number from 2 to 60.') },
      { name: 'due_date', label: 'Due Date', kind: 'date', required: true },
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
    <${Form} key=${part} submit="Record Payment" initial=${{ amount: part ? undefined : left, date: state.today }}
      fields=${[
        ...(part ? [{ name: 'amount', label: 'Amount Paid', kind: 'money', required: true, check: (v) => (parseMoney(v) > left ? `Amount must not exceed ${money(left)}.` : '') }] : []),
        { name: 'date', label: 'Payment Date', kind: 'date', required: true },
      ]}
      secondary=${html`<button type="button" class="link" onClick=${() => setPart(!part)}>${part ? 'Pay in full' : 'Make a partial payment'}</button>`}
      onSubmit=${(v) => app.act(v.amount && v.amount < left ? 'Partial payment recorded' : `${bill.name} paid`, 'POST', `bills/${bill.id}/pay`, { amount: left, ...v })} />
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
  initial=${{ repeats: 'monthly', ...source, ...picked(source.name, INCOME_SOURCES) }} submit=${source.id ? 'Save Changes' : 'Add Income Source'}
  fields=${[
    ...pick('Income Source', 'Source Name', INCOME_SOURCES),
    { name: 'amount', label: 'Amount', kind: 'money', required: true },
    { name: 'repeats', label: 'Frequency', kind: 'select', quiet: true, options: [['monthly', 'Monthly'], ['semimonthly', 'Twice a month'], ['weekly', 'Weekly'], ['irregular', 'Irregular']] },
    { name: 'next_date', label: 'Next Payment Date', kind: 'date', required: true, show: (v) => v.repeats !== 'irregular' },
  ]}
  onSubmit=${(v) => { const ready = nameOf(v); return app.act(source.id ? 'Changes saved' : `${ready.name.trim()} added`, source.id ? 'PUT' : 'POST', `income${source.id ? `/${source.id}` : ''}`, ready); }}
  remove=${source.id && {
    what: 'Income Source', question: `Delete ${source.name}? Income already recorded will stay.`,
    run: () => app.act(`${source.name} deleted`, 'DELETE', `income/${source.id}`),
  }} />`;

const Receive = ({ app, source }) => html`<${Form} submit="Record Income" initial=${{ amount: source.amount, date: app.state.today }}
  fields=${[
    { name: 'amount', label: 'Amount Received', kind: 'money', required: true },
    { name: 'date', label: 'Date Received', kind: 'date', required: true },
  ]}
  onSubmit=${(v) => app.act(`${source.name} added`, 'POST', `income/${source.id}/receive`, v)} />`;

const Goal = ({ app, goal = {} }) => html`<${Form} initial=${goal} submit=${goal.id ? 'Save Changes' : 'Add Goal'}
  fields=${[
    ...(goal.id ? [named('Goal Name')] : goalFields),
    { name: 'target', label: 'Target Amount', kind: 'money', required: true },
    ...(goal.id ? [] : [{ name: 'saved', label: 'Amount Already Saved', kind: 'money' }]),
    { name: 'plan', label: 'Monthly Contribution', kind: 'money' },
    { name: 'deadline', label: 'Target Date', kind: 'date' },
  ]}
  onSubmit=${(v) => { const ready = goal.id ? v : goalName(v); return app.act(goal.id ? 'Changes saved' : `${ready.name.trim()} added`, goal.id ? 'PUT' : 'POST', `goals${goal.id ? `/${goal.id}` : ''}`, ready); }}
  remove=${goal.id && {
    what: 'Goal', question: `Delete ${goal.name}? Money saved for it returns to your balance.`,
    run: () => app.act(`${goal.name} deleted`, 'DELETE', `goals/${goal.id}`),
  }} />`;

function Bills({ app }) {
  const [rows, setRows] = useState([]);
  return html`<${BillPicker} rows=${rows} setRows=${setRows} submit=${rows.length > 1 ? `Add ${rows.length} Bills` : 'Add Bill'}
    onSubmit=${(bills) => app.act(bills.length > 1 ? `${bills.length} bills added` : `${bills[0].name} added`, 'POST', 'setup', { bills })} />
    <p class="hint">Paying for an item in parts? <button type="button" class="link" onClick=${() => app.open('bill', { bill: { kind: 'installment' } })}>Add an installment</button></p>`;
}

const Move = ({ app, goal, direction }) => html`
  <${Facts} facts=${direction === 'in' ? [['Current balance', money(app.view.cash)], ['Planned contribution', money(goal.still_to_save)]] : [['Saved', money(goal.saved)]]} />
  <${Form} submit=${direction === 'in' ? 'Add to Savings' : 'Withdraw'} initial=${{ amount: direction === 'in' ? goal.still_to_save || undefined : undefined }}
    fields=${[{ name: 'amount', label: 'Amount', kind: 'money', required: true }]}
    onSubmit=${(v) => app.act(direction === 'in' ? 'Added to savings' : 'Moved back to cash', 'POST', `goals/${goal.id}/moves`, { ...v, direction })} />
  <p class="hint">${direction === 'in' ? 'This amount is set aside and is not counted as an expense.' : 'This amount returns to your current balance.'}</p>`;

const Cycle = ({ app }) => html`<${Form} initial=${app.state.settings} submit="Save Changes"
  fields=${[
    { name: 'cycle_type', label: 'Budget Cycle', kind: 'select', quiet: true, options: [['monthly', 'Monthly'], ['semimonthly', 'Twice a month'], ['weekly', 'Weekly'], ['irregular', 'Irregular income'], ['custom', 'Custom dates']] },
    { name: 'cycle_day', label: 'Start Day of the Month', kind: 'number', required: true, hint: 'For example, the day you’re usually paid.', show: (v) => v.cycle_type === 'monthly', check: (v) => (Number(v) >= 1 && Number(v) <= 28 ? '' : 'Enter a day from 1 to 28.') },
    { name: 'week_start', label: 'Start Day of the Week', kind: 'select', numeric: true, quiet: true, options: ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'].map((d, i) => [i, d]), show: (v) => v.cycle_type === 'weekly' },
    { name: 'cycle_start', label: 'Start Date', kind: 'date', value: app.state.today, required: true, show: (v) => v.cycle_type === 'custom' || v.cycle_type === 'irregular' },
    { name: 'cycle_end', label: 'End Date', kind: 'date', required: true, show: (v) => v.cycle_type === 'custom' || v.cycle_type === 'irregular' },
  ]}
  onSubmit=${(v) => app.act('Budget cycle updated', 'PUT', 'settings', v)} />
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

const Cash = ({ app }) => html`<${Form} submit="Update Balance" initial=${{ cash: Math.max(0, app.view.cash) }}
  fields=${[{ name: 'cash', label: 'Current Balance', kind: 'money', zero: true, required: true, hint: 'Include cash, bank accounts and e-wallets. Leave out your savings goals.' }]}
  onSubmit=${(v) => app.act('Balance updated', 'PUT', 'settings', { opening_cash: app.state.settings.opening_cash + (v.cash - app.view.cash) })} />`;

const Plans = ({ app, action }) => html`
  <p>This changes your plans only. Nothing is spent or moved.</p>
  <table class="changes"><thead><tr><th>Plan</th><th>Now</th><th>New</th></tr></thead><tbody>
    ${[...action.categories, ...action.goals].map((c) => html`<tr key=${c.name}><td>${c.name}</td><td class="num">${money(c.from ?? 0)}</td><td class="num"><strong>${money(c.plan)}</strong></td></tr>`)}
  </tbody></table>
  <${Form} fields=${[]} submit="Apply Changes" secondary=${html`<button type="button" class="link" onClick=${app.close}>Keep Current Plans</button>`}
    onSubmit=${() => app.act('Plans updated', 'PUT', 'plans', { categories: action.categories.map(({ id, plan }) => ({ id, plan })), goals: action.goals.map(({ id, plan }) => ({ id, plan })) })} />`;

const Erase = ({ app }) => html`
  <p>${app.state.settings.sample ? 'This clears the sample month so you can enter your own numbers.' : 'This removes every transaction, bill, goal, income source and plan. Your account stays.'}</p>
  <${Form} fields=${[]} submit=${app.state.settings.sample ? 'Clear Sample Data' : 'Delete All Records'} secondary=${html`<button type="button" class="link" onClick=${app.close}>${app.state.settings.sample ? 'Keep Sample Data' : 'Keep My Records'}</button>`}
    onSubmit=${() => app.act('Records cleared', 'POST', 'erase')} />`;

const Note = ({ app, note = {} }) => html`<${Form} initial=${{ color: 'gold', ...note }} submit=${note.id ? 'Save Changes' : 'Save Note'}
  fields=${[
    { name: 'title', label: 'Title', required: true, max: 60 },
    { name: 'body', label: 'Details', kind: 'textarea', max: 500 },
    { name: 'date', label: 'Pin to Date', kind: 'date', hint: 'Leave blank to keep it in your notes list.' },
    { name: 'color', label: 'Color', kind: 'swatch', options: [['gold', 'Gold'], ['teal', 'Teal'], ['rose', 'Rose'], ['sky', 'Blue']] },
  ]}
  onSubmit=${async (v) => { await app.act(note.id ? 'Note saved' : v.date ? `Pinned to ${shortDate(v.date)}` : 'Note saved', note.id ? 'PUT' : 'POST', `notes${note.id ? `/${note.id}` : ''}`, { done: Boolean(note.done), ...v }); if (v.date && app.page === 'calendar') app.setDay(v.date); }}
  remove=${note.id && { what: 'Note', question: `Delete “${note.title}”?`, run: () => app.act('Note deleted', 'DELETE', `notes/${note.id}`) }} />`;

const SHEETS = {
  note: [(p) => (p.note?.id ? 'Edit Note' : 'New Note'), Note],
  transaction: [(p) => (p.draft?.id ? 'Edit Transaction' : 'Add Transaction'), Transaction],
  bill: [(p) => (p.bill?.id ? `Edit ${p.bill.name}` : p.bill?.kind === 'installment' ? 'Add Installment' : 'Add Bill'), Bill],
  bills: [() => 'Add Bills', Bills],
  pay: [(p) => `Pay ${p.bill.name}`, Pay],
  category: [(p) => (p.category?.id ? `Edit ${p.category.name}` : 'Add Category'), Category],
  income: [(p) => (p.source?.id ? `Edit ${p.source.name}` : 'Add Income Source'), Income],
  receive: [(p) => `${p.source.name} received`, Receive],
  goal: [(p) => (p.goal?.id ? `Edit ${p.goal.name}` : 'New Goal'), Goal],
  move: [(p) => (p.direction === 'in' ? `Add to ${p.goal.name}` : `Withdraw from ${p.goal.name}`), Move],
  cycle: [() => 'Budget Cycle', Cycle], lifestyle: [() => 'Lifestyle Preferences', Lifestyle], cash: [() => 'Update Balance', Cash],
  plans: [() => 'Review Changes', Plans], erase: [(p, app) => (app.state.settings.sample ? 'Clear Sample Data' : 'Delete All Records'), Erase],
};

export function OpenSheet({ app }) {
  if (!app.sheet) return null;
  const [name, props = {}] = app.sheet;
  const [title, Content] = SHEETS[name];
  return html`<${Sheet} key=${name} title=${title(props, app)} onClose=${app.close}><${Content} app=${app} ...${props} /><//>`;
}
