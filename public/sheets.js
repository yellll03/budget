// Every form that opens over a page: adding, editing and paying.
import { html, useState } from './react.js';
import { Facts, Form, Sheet } from './ui.js';
import { fullDate, money, parseMoney } from './format.js';
import { addMonths } from './dates.js';
import { amountDue, paidTowards, purchase } from './money.js';

const named = (label = 'Name', max = 60) => ({ name: 'name', label, required: true, missing: 'Enter a name.', max });
const categoryField = (state) => ({
  name: 'category_id', label: 'Category', kind: 'select', numeric: true, quiet: true,
  options: [['', 'No category'], ...state.categories.map((c) => [c.id, c.name])],
});

function Transaction({ app, draft = {} }) {
  const { state } = app;
  const editing = Boolean(draft.id);
  return html`<${Form}
    initial=${{ type: 'expense', date: state.today, ...draft }} submit=${editing ? 'Save changes' : 'Add transaction'}
    fields=${[
      ...(draft.bill_due ? [] : [{ name: 'type', label: 'Type', kind: 'choice', options: [['expense', 'Expense'], ['income', 'Income']] }]),
      { name: 'amount', label: 'Amount', kind: 'money', required: true, missing: 'Enter an amount.' },
      { ...categoryField(state), show: (v) => v.type !== 'income' && !draft.bill_due },
      { name: 'note', label: 'What was it for?', max: 120 },
      { name: 'date', label: 'Date', kind: 'date', required: true, missing: 'Choose a date.' },
    ]}
    onSubmit=${(v) => app.act(editing ? 'Changes saved' : v.type === 'income' ? 'Income added' : 'Expense added', editing ? 'PUT' : 'POST', `transactions${editing ? `/${draft.id}` : ''}`, { type: draft.type ?? 'expense', category_id: draft.category_id ?? null, ...v })}
    remove=${editing && {
      label: 'Delete', question: draft.bill_due ? 'Delete this payment? The bill will show as unpaid again.' : 'Delete this transaction?',
      run: () => app.act('Transaction deleted', 'DELETE', `transactions/${draft.id}`),
    }} />`;
}

function Bill({ app, bill = {} }) {
  const { state } = app;
  const editing = Boolean(bill.id);
  const kinds = [['bill', 'Bill'], ['subscription', 'Subscription'], ['installment', 'Installment']];
  const parts = (v) => v.kind === 'installment';
  return html`<${Form}
    initial=${{ kind: 'bill', repeats: 'monthly', due_date: bill.kind === 'installment' ? addMonths(state.today, 1) : state.today, payments: 3, ...bill, price: bill.total ? bill.total - bill.fees : bill.price, fees: bill.fees || undefined }}
    submit=${editing ? 'Save changes' : 'Add'}
    fields=${[
      ...(bill.kind === 'installment' && editing ? [{ name: 'kind', label: 'Type', kind: 'choice', options: [kinds[2]] }]
        : [{ name: 'kind', label: 'Type', kind: 'choice', options: editing ? kinds.slice(0, 2) : kinds }]),
      named(),
      { name: 'amount', label: 'Amount each time', kind: 'money', required: true, missing: 'Enter an amount.', show: (v) => !parts(v) },
      { name: 'price', label: 'Price of the item', kind: 'money', required: true, missing: 'Enter the price.', show: parts },
      { name: 'fees', label: 'Total fees and interest', kind: 'money', zero: true, hint: 'Copy this from the seller’s terms. Leave it blank if there are none.', show: parts },
      { name: 'payments', label: 'Number of monthly payments', kind: 'number', required: true, missing: 'Enter how many payments.', show: parts, check: (v) => (Number(v) >= 2 && Number(v) <= 60 && Number.isInteger(Number(v)) ? '' : 'Enter 2 to 60 payments.') },
      { name: 'due_date', label: 'Next payment due', kind: 'date', required: true, missing: 'Choose a date.' },
      { name: 'repeats', label: 'Repeats', kind: 'select', quiet: true, options: [['monthly', 'Every month'], ['weekly', 'Every week'], ['never', 'One time only']], show: (v) => !parts(v) },
    ]}
    onSubmit=${(v) => app.act(editing ? 'Changes saved' : `${v.name.trim()} added`, editing ? 'PUT' : 'POST', `bills${editing ? `/${bill.id}` : ''}`, { category_id: bill.category_id ?? null, ...v })}
    remove=${editing && {
      label: 'Delete', question: `Delete ${bill.name}? Payments you already made stay in your transactions.`,
      run: () => app.act(`${bill.name} deleted`, 'DELETE', `bills/${bill.id}`),
    }}>
    ${(v) => parts(v) && parseMoney(v.price) > 0 && Number(v.payments) >= 2 && Number(v.payments) <= 60 && html`<${Facts} facts=${(() => {
      const result = purchase(state, { price: parseMoney(v.price), fees: parseMoney(v.fees) || 0, payments: Math.floor(Number(v.payments)) });
      return [['Each month', money(result.first)], ['Total you’ll pay', money(result.total)]];
    })()} />`}
  <//>`;
}

function Pay({ app, bill }) {
  const { state } = app;
  const left = amountDue(bill) - paidTowards(state, bill);
  const [part, setPart] = useState(false);
  return html`
    <${Facts} facts=${[['Due', fullDate(bill.due_date)], ['Left to pay', money(left)], ...(bill.kind === 'installment' ? [['Payment', `${bill.payments_made + 1} of ${bill.payments}`]] : [])]} />
    <${Form} key=${part} submit="Record payment" initial=${{ amount: part ? undefined : left, date: state.today }}
      fields=${[
        ...(part ? [{ name: 'amount', label: 'Amount paid', kind: 'money', required: true, missing: 'Enter an amount.', check: (v) => (parseMoney(v) > left ? `That’s more than the ${money(left)} left.` : '') }] : []),
        { name: 'date', label: 'Date paid', kind: 'date', required: true, missing: 'Choose a date.' },
      ]}
      secondary=${html`<button type="button" class="link" onClick=${() => setPart(!part)}>${part ? 'Pay it in full' : 'Pay part of it'}</button>`}
      onSubmit=${(v) => app.act(v.amount && v.amount < left ? 'Part payment recorded' : `${bill.name} paid`, 'POST', `bills/${bill.id}/pay`, { amount: left, ...v })} />
    <p class="hint">Montra records payments you’ve made. It doesn’t move money.</p>`;
}

const Category = ({ app, category = {} }) => html`<${Form}
  initial=${{ plan_every: 'month', ...category }} submit=${category.id ? 'Save changes' : 'Add category'}
  fields=${[
    named('Name', 40),
    { name: 'plan', label: 'Planned amount', kind: 'money', hint: 'Leave blank if you only want to track it.' },
    { name: 'plan_every', label: 'That amount is', kind: 'choice', options: [['month', 'Per month'], ['week', 'Per week']] },
  ]}
  onSubmit=${(v) => app.act(category.id ? 'Changes saved' : `${v.name.trim()} added`, category.id ? 'PUT' : 'POST', `categories${category.id ? `/${category.id}` : ''}`, v)}
  remove=${category.id && {
    label: 'Delete', question: `Delete ${category.name}? Its transactions stay, without a category.`,
    run: () => app.act(`${category.name} deleted`, 'DELETE', `categories/${category.id}`),
  }} />`;

const Income = ({ app, source = {} }) => html`<${Form}
  initial=${{ repeats: 'monthly', next_date: app.state.today, ...source }} submit=${source.id ? 'Save changes' : 'Add income'}
  fields=${[
    named('Where it comes from'),
    { name: 'amount', label: 'Usual amount', kind: 'money', required: true, missing: 'Enter an amount. A rough one is fine.' },
    { name: 'repeats', label: 'How often', kind: 'select', quiet: true, options: [['monthly', 'Every month'], ['semimonthly', 'Twice a month'], ['weekly', 'Every week'], ['irregular', 'It varies']] },
    { name: 'next_date', label: 'Next expected', kind: 'date', required: true, missing: 'Choose a date.', show: (v) => v.repeats !== 'irregular' },
  ]}
  onSubmit=${(v) => app.act(source.id ? 'Changes saved' : `${v.name.trim()} added`, source.id ? 'PUT' : 'POST', `income${source.id ? `/${source.id}` : ''}`, v)}
  remove=${source.id && {
    label: 'Delete', question: `Delete ${source.name}? Income you already recorded stays.`,
    run: () => app.act(`${source.name} deleted`, 'DELETE', `income/${source.id}`),
  }} />`;

const Receive = ({ app, source }) => html`<${Form} submit="Add to cash" initial=${{ amount: source.amount, date: app.state.today }}
  fields=${[
    { name: 'amount', label: 'Amount received', kind: 'money', required: true, missing: 'Enter an amount.' },
    { name: 'date', label: 'Date received', kind: 'date', required: true, missing: 'Choose a date.' },
  ]}
  onSubmit=${(v) => app.act(`${source.name} added`, 'POST', `income/${source.id}/receive`, v)} />`;

const Goal = ({ app, goal = {} }) => html`<${Form} initial=${goal} submit=${goal.id ? 'Save changes' : 'Add goal'}
  fields=${[
    named('What are you saving for?'),
    { name: 'target', label: 'Target amount', kind: 'money', required: true, missing: 'Enter a target.' },
    ...(goal.id ? [] : [{ name: 'saved', label: 'Already saved', kind: 'money' }]),
    { name: 'plan', label: 'Planned each month', kind: 'money', hint: 'Set aside from what’s safe to spend. You can change it any time.' },
    { name: 'deadline', label: 'Target date', kind: 'date' },
  ]}
  onSubmit=${(v) => app.act(goal.id ? 'Changes saved' : `${v.name.trim()} added`, goal.id ? 'PUT' : 'POST', `goals${goal.id ? `/${goal.id}` : ''}`, v)}
  remove=${goal.id && {
    label: 'Delete', question: `Delete ${goal.name}? Any money saved for it goes back to your cash.`,
    run: () => app.act(`${goal.name} deleted`, 'DELETE', `goals/${goal.id}`),
  }} />`;

const Move = ({ app, goal, direction }) => html`
  <${Facts} facts=${direction === 'in' ? [['Cash now', money(app.view.cash)], ['Planned this cycle', money(goal.still_to_save)]] : [['Saved', money(goal.saved)]]} />
  <${Form} submit=${direction === 'in' ? 'Add to savings' : 'Move to cash'} initial=${{ amount: direction === 'in' ? goal.still_to_save || undefined : undefined }}
    fields=${[{ name: 'amount', label: 'Amount', kind: 'money', required: true, missing: 'Enter an amount.' }]}
    onSubmit=${(v) => app.act(direction === 'in' ? 'Added to savings' : 'Moved back to cash', 'POST', `goals/${goal.id}/moves`, { ...v, direction })} />
  <p class="hint">${direction === 'in' ? 'This keeps the money apart from what you can spend. It isn’t counted as an expense.' : 'This money becomes spendable again.'}</p>`;

const Cycle = ({ app }) => html`<${Form} initial=${app.state.settings} submit="Save changes"
  fields=${[
    { name: 'cycle_type', label: 'I budget', kind: 'select', quiet: true, options: [['monthly', 'Monthly'], ['semimonthly', 'Twice a month'], ['weekly', 'Weekly'], ['irregular', 'With irregular income'], ['custom', 'Between two dates']] },
    { name: 'cycle_day', label: 'Month starts on day', kind: 'number', required: true, hint: 'For example, the day you’re usually paid.', show: (v) => v.cycle_type === 'monthly', check: (v) => (Number(v) >= 1 && Number(v) <= 28 ? '' : 'Choose a day from 1 to 28.') },
    { name: 'week_start', label: 'Week starts on', kind: 'select', numeric: true, quiet: true, options: ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'].map((d, i) => [i, d]), show: (v) => v.cycle_type === 'weekly' },
    { name: 'cycle_start', label: 'From', kind: 'date', value: app.state.today, required: true, show: (v) => v.cycle_type === 'custom' || v.cycle_type === 'irregular' },
    { name: 'cycle_end', label: 'Make it last until', kind: 'date', required: true, missing: 'Choose the day your money should last until.', show: (v) => v.cycle_type === 'custom' || v.cycle_type === 'irregular' },
  ]}
  onSubmit=${(v) => app.act('Money cycle changed', 'PUT', 'settings', v)} />
  <p class="hint">Plans set per month or per week are adjusted to fit the cycle you choose.</p>`;

const Lifestyle = ({ app }) => html`<${Form} initial=${app.state.settings.preferences} submit="Save"
  fields=${[
    { name: 'meals', label: 'Meals already covered', max: 60, hint: 'For example, weekday lunches and dinners.' },
    { name: 'commute_name', label: 'Another way to get home', max: 30, hint: 'For example, shuttle or jeepney.' },
    { name: 'commute_fare', label: 'Its usual fare', kind: 'money' },
    { name: 'commute_minutes', label: 'Its travel time in minutes', kind: 'number' },
    { name: 'ride_minutes', label: 'A booked ride takes, in minutes', kind: 'number' },
    { name: 'late_trips', label: 'Late trips home per month', kind: 'number', hint: 'Trips where a booked ride feels safer.' },
  ]}
  onSubmit=${(v) => app.act('Preferences saved', 'PUT', 'settings', { preferences: v })} />`;

const Cash = ({ app }) => html`<${Form} submit="Correct balance" initial=${{ cash: Math.max(0, app.view.cash) }}
  fields=${[{ name: 'cash', label: 'Cash you actually have now', kind: 'money', zero: true, required: true, hint: 'Count your wallet, bank and e-wallets. Leave out protected savings.' }]}
  onSubmit=${(v) => app.act('Balance corrected', 'PUT', 'settings', { opening_cash: app.state.settings.opening_cash + (v.cash - app.view.cash) })} />`;

const Plans = ({ app, action }) => html`
  <p>This changes your plans only. Nothing is spent or moved.</p>
  <table class="changes"><thead><tr><th>Plan</th><th>Now</th><th>New</th></tr></thead><tbody>
    ${[...action.categories, ...action.goals].map((c) => html`<tr key=${c.name}><td>${c.name}</td><td class="num">${money(c.from ?? 0)}</td><td class="num"><strong>${money(c.plan)}</strong></td></tr>`)}
  </tbody></table>
  <${Form} fields=${[]} submit="Make this change" secondary=${html`<button type="button" class="link" onClick=${app.close}>Not now</button>`}
    onSubmit=${() => app.act('Plans updated', 'PUT', 'plans', { categories: action.categories.map(({ id, plan }) => ({ id, plan })), goals: action.goals.map(({ id, plan }) => ({ id, plan })) })} />`;

const Erase = ({ app }) => html`
  <p>${app.state.settings.sample ? 'This clears the sample month so you can enter your own numbers.' : 'This removes every transaction, bill, goal, income source and plan. Your account stays.'}</p>
  <${Form} fields=${[]} submit=${app.state.settings.sample ? 'Clear the sample' : 'Erase my records'} secondary=${html`<button type="button" class="link" onClick=${app.close}>Keep everything</button>`}
    onSubmit=${() => app.act('Records cleared', 'POST', 'erase')} />`;

const SHEETS = {
  transaction: [(p) => (p.draft?.id ? 'Edit transaction' : 'Add transaction'), Transaction],
  bill: [(p) => (p.bill?.id ? `Edit ${p.bill.name}` : 'Add bill or plan'), Bill],
  pay: [(p) => `Pay ${p.bill.name}`, Pay],
  category: [(p) => (p.category?.id ? `Edit ${p.category.name}` : 'Add category'), Category],
  income: [(p) => (p.source?.id ? `Edit ${p.source.name}` : 'Add income source'), Income],
  receive: [(p) => `${p.source.name} received`, Receive],
  goal: [(p) => (p.goal?.id ? `Edit ${p.goal.name}` : 'New goal'), Goal],
  move: [(p) => (p.direction === 'in' ? `Add to ${p.goal.name}` : `Take from ${p.goal.name}`), Move],
  cycle: [() => 'Money cycle', Cycle], lifestyle: [() => 'Lifestyle details', Lifestyle], cash: [() => 'Correct your balance', Cash],
  plans: [() => 'Review the change', Plans], erase: [(p, app) => (app.state.settings.sample ? 'Start with my own numbers' : 'Erase all records'), Erase],
};

export function OpenSheet({ app }) {
  if (!app.sheet) return null;
  const [name, props = {}] = app.sheet;
  const [title, Content] = SHEETS[name];
  return html`<${Sheet} key=${name} title=${title(props, app)} onClose=${app.close}><${Content} app=${app} ...${props} /><//>`;
}
