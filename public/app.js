// The pages. Each one loads its data, then returns the elements to show.

import {
  api, buildForm, confirmDelete, fullDate, fullWeekday, h, longDate, openForm, peso, shortDate, toast, weekday,
} from './ui.js';
import { emailProblem, passwordProblem, passwordRules, usernameProblem } from './rules.js';

const COLOURS = ['#e0761a', '#2f66b5', '#c23a3a', '#7a4fa3', '#2c8c57', '#7b8499', '#1c93a0', '#b8478a', '#8a5a2b', '#5d6f1e'];
const colour = (categories, id) => COLOURS[categories.findIndex((c) => c.id === id) % COLOURS.length] ?? '#b9c0d2';
const SAVED_COLOUR = '#ffe89a';

const view = document.getElementById('view');
let shownWeek = null; // a date in the week being viewed; null = the current week
let filters = {};
let account = {}; // { username, email } of the person signed in

/** Saves something, says so, then redraws the page with fresh numbers. */
async function save(message, ...request) {
  let result;
  try {
    result = await api(...request);
  } catch (error) {
    if (error.status === 401) { // signed out while the page was open
      document.getElementById('dialog').close();
      await render();
    }
    throw error;
  }
  toast(message);
  await render();
  return result;
}

const categoryOptions = (categories) => [['', 'No category'], ...categories.map((c) => [c.id, c.name])];

// ---------- Forms used on more than one page ----------

function entryFields(categories, today, entry = {}) {
  return [
    { name: 'type', label: 'Type', kind: 'switch', value: entry.type ?? 'expense', options: [['expense', 'Expense'], ['income', 'Income']] },
    { name: 'amount', label: 'Amount', kind: 'money', required: true, value: entry.amount },
    { name: 'date', label: 'Date', kind: 'date', required: true, value: entry.date ?? today },
    { name: 'category_id', label: 'Category', kind: 'select', number: true, options: categoryOptions(categories), value: entry.id ? entry.category_id : categories[0]?.id },
    { name: 'note', label: 'Note', hint: 'optional', value: entry.note, max: 200 },
  ];
}

/** Income has no category, so hide that field when Income is picked. */
function linkTypeToCategory(form) {
  const update = () => { form.elements.category_id.closest('.field').hidden = form.elements.type.value === 'income'; };
  for (const radio of form.elements.type) radio.addEventListener('change', update);
  update();
  return form;
}

function editEntry(entry, categories) {
  linkTypeToCategory(openForm({
    title: 'Edit entry', submit: 'Save changes', fields: entryFields(categories, entry.date, entry),
    onsubmit: (values) => save('Entry saved', 'PUT', `transactions/${entry.id}`, values),
  }));
}

function deleteEntry(entry) {
  confirmDelete({
    title: 'Delete this entry?', submit: 'Delete entry',
    message: `${entryName(entry)}, ${peso(entry.amount)} on ${shortDate(entry.date)}.${entry.bill_id ? ' If this was the latest payment, the bill becomes due again.' : ''}`,
    onsubmit: () => save('Entry deleted', 'DELETE', `transactions/${entry.id}`),
  });
}

const entryName = (entry) => entry.note || entry.category_name || (entry.type === 'income' ? 'Income' : 'Expense');

const entryRow = (entry, categories, showDate) => h('li', {},
  h('div', { class: 'main' },
    h('div', { class: 'name' }, entryName(entry)),
    h('div', { class: 'muted small' },
      [showDate && shortDate(entry.date), entry.type === 'income' ? 'Income' : entry.category_name ?? 'No category'].filter(Boolean).join(', '))),
  h('span', { class: `amount ${entry.type === 'income' ? 'income' : ''}` }, `${entry.type === 'income' ? '+' : '−'}${peso(entry.amount)}`),
  h('div', { class: 'actions' },
    h('button', { class: 'quiet small-button', 'aria-label': `Edit ${entryName(entry)}`, onclick: () => editEntry(entry, categories) }, 'Edit'),
    h('button', { class: 'quiet small-button', 'aria-label': `Delete ${entryName(entry)}`, onclick: () => deleteEntry(entry) }, 'Delete')));

function dueText(bill) {
  if (bill.paid) return 'Paid';
  const days = bill.days_until;
  if (days < 0) return `Overdue since ${shortDate(bill.due_date)}`;
  if (days === 0) return 'Due today';
  if (days === 1) return 'Due tomorrow';
  return days < 7 ? `Due ${fullWeekday(bill.due_date)}` : `Due ${fullDate(bill.due_date)}`;
}

function payBill(bill, today) {
  openForm({
    title: `Pay ${bill.name}`, submit: 'Mark as paid',
    message: 'This adds the payment to your expenses.',
    fields: [
      { name: 'amount', label: 'Amount paid', kind: 'money', required: true, value: bill.amount },
      { name: 'date', label: 'Date paid', kind: 'date', required: true, value: today },
    ],
    onsubmit: (values) => save(`${bill.name} marked as paid`, 'POST', `bills/${bill.id}/pay`, values),
  });
}

function moveMoney(goal, direction) {
  const adding = direction === 'in';
  openForm({
    title: adding ? `Add to ${goal.name}` : `Take out of ${goal.name}`,
    message: adding ? 'This comes out of what you can spend this week.' : `You have ${peso(goal.saved)} saved. What you take out goes back into this week’s money.`,
    submit: adding ? 'Add money' : 'Take out money',
    fields: [{ name: 'amount', label: 'Amount', kind: 'money', required: true, value: adding ? goal.per_week : null, wide: true }],
    onsubmit: ({ amount }) => save(adding ? 'Money added' : 'Money taken out', 'POST', `goals/${goal.id}/moves`, { amount, direction }),
  });
}

const meter = (part, total, fill) => h('div', { class: 'meter' },
  h('i', { style: `width:${Math.min(100, Math.max(0, (part / total) * 100))}%;background:${fill}` }));

// ---------- This week ----------

function weekBand(week) {
  const { categories } = week;
  const range = `${shortDate(week.start)} to ${shortDate(week.end)}`;
  const go = (date) => () => { shownWeek = date; render(); };

  const nav = h('div', { class: 'week-nav' },
    h('h1', { style: 'font-size:1.2rem;letter-spacing:0' }, week.is_current ? `This week, ${range}` : `Week of ${range}`),
    h('div', {},
      h('button', { class: 'small-button', onclick: go(week.previous) }, 'Previous week'),
      !week.is_current && h('button', { class: 'small-button', onclick: go(week.next) }, 'Next week'),
      !week.is_current && h('button', { class: 'small-button', onclick: go(null) }, 'This week')));

  if (!week.allowance_set && week.is_current) {
    return h('section', { class: 'band' }, nav,
      h('p', { class: 'left-amount', style: 'font-size:clamp(2.2rem,6vw,3.6rem)' }, 'How much is your weekly allowance?'),
      h('p', { class: 'left-text', style: 'margin-bottom:20px' }, 'Baon uses it to show what you can still spend each week.'),
      h('div', { style: 'max-width:340px' }, buildForm({
        submit: 'Set allowance',
        fields: [{ name: 'weekly_allowance', label: 'Weekly allowance', kind: 'money', required: true, wide: true }],
        onsubmit: async (values) => {
          const settings = await api('GET', 'settings');
          await save('Allowance set', 'PUT', 'settings', { ...settings, ...values });
        },
      })));
  }

  const over = week.left < 0;
  let sentence;
  if (!week.is_current) {
    sentence = `${over ? 'over what you had that week' : 'left at the end of that week'}${week.allowance_received ? '' : '. No allowance was recorded for it.'}`;
  }
  else if (over) sentence = 'over this week’s money';
  else if (week.days_left === 1) sentence = 'left for today, the last day of your week';
  else sentence = `left until ${fullWeekday(week.end)}. That’s ${peso(Math.floor(week.per_day / 100) * 100)} a day for ${week.days_left} days.`;

  // The strip is the week's money, cut into where each peso went.
  const parts = [
    ...categories.map((c) => ({ label: c.name, amount: c.spent, fill: `background:${colour(categories, c.id)}` })),
    { label: 'No category', amount: week.uncategorised, fill: 'background:#b9c0d2' },
    { label: 'Saved', amount: Math.max(0, week.saved), fill: `background:${SAVED_COLOUR}` },
    { label: 'Bills to pay', amount: week.bills_due, reserved: true },
    { label: 'Left', amount: Math.max(0, week.left), fill: 'background:#fff' },
  ].filter((part) => part.amount > 0);

  return h('section', { class: 'band' }, nav,
    h('strong', { class: 'left-amount' }, peso(Math.abs(week.left))),
    h('p', { class: 'left-text' }, sentence),
    parts.length > 0 && h('div', { class: 'strip', 'aria-hidden': 'true' }, parts.map((part) =>
      h('span', { class: part.reserved && 'reserved', style: `flex:${part.amount} 1 0;${part.fill ?? ''}`, title: `${part.label}: ${peso(part.amount)}` }))),
    h('ul', { class: 'key' }, parts.map((part) => h('li', {},
      h('span', { class: `swatch ${part.reserved ? 'reserved' : ''}`, style: part.fill }), `${part.label} ${peso(part.amount)}`))),
    h('ul', { class: 'days', 'aria-label': 'Spending by day' }, week.days.map((day) =>
      h('li', { class: day.date === week.today ? 'today' : day.date > week.today ? 'future' : null },
        h('div', { class: 'small' }, weekday(day.date)),
        h('div', { class: 'small' }, day.date > week.today && !day.spent ? '' : peso(day.spent))))));
}

async function weekPage() {
  const week = await api('GET', `week${shownWeek ? `?date=${shownWeek}` : ''}`);
  if (week.is_current) shownWeek = null;
  const [entries, goals, bills] = await Promise.all([api('GET', 'transactions'), api('GET', 'goals'), api('GET', 'bills')]);
  const { categories } = week;
  const thisWeek = entries.filter((entry) => entry.date >= week.start && entry.date <= week.end);
  const limited = categories.filter((c) => c.weekly_limit);
  const dueSoon = bills.filter((bill) => !bill.paid && bill.days_until <= 14).slice(0, 4);

  return [
    weekBand(week),
    h('div', { class: 'page columns' },
      h('div', { class: 'stack' },
        week.is_current && h('section', {},
          h('div', { class: 'head' }, h('h2', {}, 'Add an entry'),
            week.allowance_set && !week.allowance_received && h('button', {
              class: 'small-button',
              onclick: () => save('Allowance recorded', 'POST', 'allowance').catch((error) => toast(error.message)),
            }, `I got my ${peso(week.allowance)} allowance`)),
          linkTypeToCategory(buildForm({
            submit: 'Add entry', fields: entryFields(categories, week.today),
            onsubmit: (values) => save('Entry added', 'POST', 'transactions', values),
          }))),
        h('section', {},
          h('div', { class: 'head' }, h('h2', {}, 'Entries'), h('a', { href: '#entries' }, 'See all entries')),
          thisWeek.length
            ? h('ul', { class: 'rows' }, thisWeek.slice(0, 8).map((entry) => entryRow(entry, categories, true)))
            : h('p', { class: 'empty' }, 'Nothing recorded for this week.'))),

      h('div', { class: 'stack' },
        h('section', {},
          h('div', { class: 'head' }, h('h2', {}, 'Weekly limits'), h('a', { href: '#setup' }, 'Change limits')),
          limited.length
            ? h('ul', { class: 'rows' }, limited.map((c) => {
              const left = c.weekly_limit - c.spent;
              return h('li', {}, h('div', { class: 'main' },
                h('div', { style: 'display:flex;justify-content:space-between;gap:12px;flex-wrap:wrap' },
                  h('span', { class: 'name' }, c.name),
                  h('span', { class: left < 0 ? 'bad' : '' }, left < 0 ? `${peso(-left)} over ${peso(c.weekly_limit)}` : `${peso(left)} left of ${peso(c.weekly_limit)}`)),
                meter(c.spent, c.weekly_limit, left < 0 ? 'var(--red)' : colour(categories, c.id))));
            }))
            : h('p', { class: 'empty' }, 'No limits yet. Set one in Setup, for example ₱500 a week for food.')),

        week.is_current && h('section', {},
          h('div', { class: 'head' }, h('h2', {}, 'Bills coming up'), h('a', { href: '#bills' }, 'See all bills')),
          dueSoon.length
            ? h('ul', { class: 'rows' }, dueSoon.map((bill) => h('li', {},
              h('div', { class: 'main' }, h('div', { class: 'name' }, bill.name),
                h('div', { class: `small ${bill.days_until < 0 ? 'bad' : 'muted'}` }, dueText(bill))),
              h('span', { class: 'amount' }, peso(bill.amount)),
              h('button', { class: 'small-button', 'aria-label': `Pay ${bill.name}`, onclick: () => payBill(bill, week.today) }, 'Pay'))))
            : h('p', { class: 'empty' }, 'No bills due in the next two weeks.')),

        week.is_current && h('section', {},
          h('div', { class: 'head' }, h('h2', {}, 'Savings'), h('a', { href: '#savings' }, 'See all goals')),
          goals.length
            ? h('ul', { class: 'rows' }, goals.slice(0, 3).map((goal) => h('li', {},
              h('div', { class: 'main' }, h('div', { class: 'name' }, goal.name),
                h('div', { class: 'muted small' }, `${peso(goal.saved)} of ${peso(goal.target)}`), meter(goal.saved, goal.target, 'var(--band)')),
              h('button', { class: 'small-button', 'aria-label': `Add money to ${goal.name}`, onclick: () => moveMoney(goal, 'in') }, 'Add money'))))
            : h('p', { class: 'empty' }, 'No goals yet. Add one under Savings.')),

        week.is_current && h('section', {}, h('h2', {}, 'Money on hand'),
          h('p', { class: week.on_hand < 0 ? 'bad' : '', style: 'font-size:1.6rem;font-weight:750' }, peso(week.on_hand)),
          h('p', { class: 'muted small' }, 'All recorded income, minus expenses and savings. If this looks wrong, check that every allowance you received is recorded.')))),
  ];
}

// ---------- Entries ----------

async function entriesPage() {
  const query = new URLSearchParams(Object.entries(filters).filter(([, value]) => value));
  const [entries, categories] = await Promise.all([api('GET', `transactions?${query}`), api('GET', 'categories')]);
  const total = (type) => entries.filter((e) => e.type === type).reduce((sum, e) => sum + e.amount, 0);
  const set = (name) => (event) => { filters = { ...filters, [name]: event.target.value }; render(); };
  const select = (name, label, options) => h('label', {}, label, h('select', { name, onchange: set(name) },
    options.map(([value, text]) => h('option', { value, selected: String(value) === (filters[name] ?? '') }, text))));

  const byDay = Map.groupBy ? Map.groupBy(entries, (e) => e.date) : entries.reduce((map, e) => map.set(e.date, [...(map.get(e.date) ?? []), e]), new Map());

  return h('div', { class: 'page' },
    h('div', { class: 'head' }, h('h1', {}, 'Entries')),
    h('div', { class: 'filters' },
      h('label', {}, 'Month', h('input', { type: 'month', name: 'month', value: filters.month ?? '', onchange: set('month') })),
      select('type', 'Type', [['', 'All'], ['expense', 'Expenses'], ['income', 'Income']]),
      select('category', 'Category', [['', 'All'], ...categories.map((c) => [c.id, c.name]), ['none', 'No category']]),
      Object.values(filters).some(Boolean) && h('button', { class: 'quiet', onclick: () => { filters = {}; render(); } }, 'Clear filters')),
    entries.length > 0 && h('p', { style: 'margin-top:22px' }, `${peso(total('income'))} in, ${peso(total('expense'))} out`),
    entries.length
      ? [...byDay].map(([date, list]) => h('section', {},
        h('h2', { class: 'day-title' }, `${longDate(date)}, ${date.slice(0, 4)}`),
        h('ul', { class: 'rows' }, list.map((entry) => entryRow(entry, categories, false)))))
      : h('p', { class: 'empty', style: 'margin-top:24px' }, Object.values(filters).some(Boolean) ? 'No entries match these filters.' : 'No entries yet. Add your first one on the This week page.'));
}

// ---------- Savings ----------

function editGoal(goal) {
  openForm({
    title: goal ? 'Edit goal' : 'New savings goal', submit: goal ? 'Save changes' : 'Add goal',
    fields: [
      { name: 'name', label: 'What are you saving for?', required: true, value: goal?.name, max: 80, wide: true },
      { name: 'target', label: 'Target', kind: 'money', required: true, value: goal?.target },
      { name: 'deadline', label: 'Target date', hint: 'optional', kind: 'date', value: goal?.deadline },
    ],
    onsubmit: (values) => save(goal ? 'Goal saved' : 'Goal added', goal ? 'PUT' : 'POST', goal ? `goals/${goal.id}` : 'goals', values),
  });
}

async function savingsPage() {
  const goals = await api('GET', 'goals');
  return h('div', { class: 'page' },
    h('div', { class: 'head' }, h('h1', {}, 'Savings'), h('button', { class: 'primary', onclick: () => editGoal() }, 'Add goal')),
    goals.length === 0 && h('p', { class: 'empty' }, 'No goals yet. Add something you’re saving for and Baon works out how much to set aside each week.'),
    goals.map((goal) => {
      let pace = goal.left === 0 ? 'You reached this goal.' : `${peso(goal.left)} to go.`;
      if (goal.per_week) pace += ` Save ${peso(goal.per_week)} a week to reach it by ${fullDate(goal.deadline)}.`;
      else if (goal.deadline && goal.left) pace += ` The target date, ${fullDate(goal.deadline)}, has passed.`;
      return h('section', { class: 'goal' },
        h('div', { class: 'head', style: 'margin:0' }, h('h2', {}, goal.name), h('strong', {}, `${peso(goal.saved)} of ${peso(goal.target)}`)),
        meter(goal.saved, goal.target, 'var(--band)'),
        h('div', { class: 'head', style: 'margin:0' }, h('p', {}, pace),
          h('div', { class: 'actions' },
            h('button', { class: 'small-button', onclick: () => moveMoney(goal, 'in') }, 'Add money'),
            goal.saved > 0 && h('button', { class: 'small-button', onclick: () => moveMoney(goal, 'out') }, 'Take out'),
            h('button', { class: 'quiet small-button', 'aria-label': `Edit ${goal.name}`, onclick: () => editGoal(goal) }, 'Edit'),
            h('button', {
              class: 'quiet small-button', 'aria-label': `Delete ${goal.name}`,
              onclick: () => confirmDelete({
                title: `Delete ${goal.name}?`, submit: 'Delete goal',
                message: goal.saved ? `The ${peso(goal.saved)} you saved goes back to your money on hand.` : 'You have not saved anything for it yet.',
                onsubmit: () => save('Goal deleted', 'DELETE', `goals/${goal.id}`),
              }),
            }, 'Delete'))));
    }));
}

// ---------- Bills ----------

function editBill(bill, categories, today) {
  openForm({
    title: bill ? 'Edit bill' : 'New bill', submit: bill ? 'Save changes' : 'Add bill',
    fields: [
      { name: 'name', label: 'Name', required: true, value: bill?.name, max: 80, wide: true },
      { name: 'amount', label: 'Amount', kind: 'money', required: true, value: bill?.amount },
      { name: 'due_date', label: 'Due date', kind: 'date', required: true, value: bill?.due_date ?? today },
      { name: 'repeats', label: 'Repeats', kind: 'select', value: bill?.repeats ?? 'monthly', options: [['monthly', 'Every month'], ['weekly', 'Every week'], ['never', 'Does not repeat']] },
      { name: 'category_id', label: 'Category', kind: 'select', number: true, options: categoryOptions(categories), value: bill?.category_id },
    ],
    onsubmit: (values) => save(bill ? 'Bill saved' : 'Bill added', bill ? 'PUT' : 'POST', bill ? `bills/${bill.id}` : 'bills', values),
  });
}

async function billsPage() {
  const [bills, categories, { today }] = await Promise.all([api('GET', 'bills'), api('GET', 'categories'), api('GET', 'week')]);
  const repeats = { monthly: 'every month', weekly: 'every week' };
  return h('div', { class: 'page' },
    h('div', { class: 'head' }, h('h1', {}, 'Bills'), h('button', { class: 'primary', onclick: () => editBill(null, categories, today) }, 'Add bill')),
    bills.length
      ? h('ul', { class: 'rows' }, bills.map((bill) => h('li', {},
        h('div', { class: 'main' }, h('div', { class: 'name' }, bill.name),
          h('div', { class: `small ${!bill.paid && bill.days_until < 0 ? 'bad' : 'muted'}` }, [dueText(bill), repeats[bill.repeats]].filter(Boolean).join(', '))),
        h('span', { class: 'amount' }, peso(bill.amount)),
        h('div', { class: 'actions' },
          !bill.paid && h('button', { class: 'small-button', 'aria-label': `Pay ${bill.name}`, onclick: () => payBill(bill, today) }, 'Pay'),
          h('button', { class: 'quiet small-button', 'aria-label': `Edit ${bill.name}`, onclick: () => editBill(bill, categories, today) }, 'Edit'),
          h('button', {
            class: 'quiet small-button', 'aria-label': `Delete ${bill.name}`,
            onclick: () => confirmDelete({
              title: `Delete ${bill.name}?`, submit: 'Delete bill', message: 'Payments you already made stay in your entries.',
              onsubmit: () => save('Bill deleted', 'DELETE', `bills/${bill.id}`),
            }),
          }, 'Delete')))))
      : h('p', { class: 'empty' }, 'No bills yet. Add things you pay regularly, such as load, internet or dorm rent.'));
}

// ---------- Setup ----------

function editCategory(category) {
  openForm({
    title: category ? 'Edit category' : 'New category', submit: category ? 'Save changes' : 'Add category',
    fields: [
      { name: 'name', label: 'Name', required: true, value: category?.name, max: 40, wide: true },
      { name: 'weekly_limit', label: 'Weekly limit', hint: 'leave blank for none', kind: 'money', value: category?.weekly_limit, wide: true },
    ],
    onsubmit: (values) => save(category ? 'Category saved' : 'Category added', category ? 'PUT' : 'POST', category ? `categories/${category.id}` : 'categories', values),
  });
}

async function setupPage() {
  const [settings, categories] = await Promise.all([api('GET', 'settings'), api('GET', 'categories')]);
  const limits = categories.reduce((sum, c) => sum + (c.weekly_limit ?? 0), 0);
  return h('div', { class: 'page' },
    h('div', { class: 'head' }, h('h1', {}, 'Setup')),
    h('div', { class: 'columns' },
      h('section', {},
        h('div', { class: 'head' }, h('h2', {}, 'Categories and weekly limits'), h('button', { class: 'small-button', onclick: () => editCategory() }, 'Add category')),
        h('ul', { class: 'rows' }, categories.map((c) => h('li', {},
          h('span', { class: 'swatch', style: `background:${colour(categories, c.id)}` }),
          h('div', { class: 'main name' }, c.name),
          h('span', { class: c.weekly_limit ? 'amount' : 'muted' }, c.weekly_limit ? peso(c.weekly_limit) : 'No limit'),
          h('div', { class: 'actions' },
            h('button', { class: 'quiet small-button', 'aria-label': `Edit ${c.name}`, onclick: () => editCategory(c) }, 'Edit'),
            h('button', {
              class: 'quiet small-button', 'aria-label': `Delete ${c.name}`,
              onclick: () => confirmDelete({
                title: `Delete ${c.name}?`, submit: 'Delete category', message: 'Its entries and bills stay, but will have no category.',
                onsubmit: () => save('Category deleted', 'DELETE', `categories/${c.id}`),
              }),
            }, 'Delete'))))),
        settings.weekly_allowance && limits > settings.weekly_allowance && h('p', { class: 'bad', style: 'margin-top:14px' },
          `Your limits add up to ${peso(limits)}, which is more than your ${peso(settings.weekly_allowance)} allowance.`)),
      h('section', {},
        h('h2', { style: 'margin-bottom:14px' }, 'Allowance'),
        buildForm({
          submit: 'Save changes',
          fields: [
            { name: 'weekly_allowance', label: 'Weekly allowance', kind: 'money', value: settings.weekly_allowance, wide: true },
            { name: 'week_start', label: 'Your week starts on', kind: 'select', number: true, value: settings.week_start, wide: true,
              options: ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'].map((day, i) => [i, day]) },
          ],
          onsubmit: (values) => save('Changes saved', 'PUT', 'settings', values),
        }),
        h('h2', { style: 'margin:44px 0 14px' }, 'Your account'),
        h('p', {}, 'Username: ', h('strong', {}, account.username)),
        h('p', { style: 'margin-bottom:16px;overflow-wrap:anywhere' }, 'Email: ', account.email ? h('strong', {}, account.email) : 'not added yet'),
        h('div', { class: 'actions' },
          h('button', { onclick: changeEmail }, account.email ? 'Change email' : 'Add email'),
          h('button', { onclick: changePassword }, 'Change password'),
          h('button', { class: 'quiet', onclick: deleteAccount }, 'Delete account')))));
}

// ---------- Signing in ----------

let notice = ''; // shown once above the sign-in form

const currentPassword = (label) => ({
  name: 'password', label, kind: 'password', required: true, wide: true, max: 200,
  autocomplete: 'current-password', missing: 'Enter your password.',
});

/** A new password with its live checklist, and a second box to catch typing mistakes. */
const newPassword = (name, label, person) => [
  {
    name, label, kind: 'password', required: true, wide: true, max: 200, autocomplete: 'new-password', missing: 'Enter a password.',
    check: (value, values) => passwordProblem(value, person(values)),
    rules: (value, values) => passwordRules(value, person(values)),
  },
  {
    name: 'confirm', label: 'Type it again', kind: 'password', required: true, wide: true, max: 200, autocomplete: 'new-password',
    missing: 'Type your password again.', check: (value, values) => (value === values[name] ? '' : 'The two passwords don’t match.'),
  },
];

const emailField = (value) => ({
  name: 'email', label: 'Email', kind: 'email', required: true, wide: true, max: 254, value,
  autocomplete: 'email', missing: 'Enter your email address.', check: emailProblem,
});

function welcomePage(inviteOnly, creating = false, login = '') {
  const swap = () => {
    // Carry over what was typed, so nobody has to type it twice.
    const typed = view.querySelector(creating ? '[name=email]' : '[name=login]').value.trim();
    view.replaceChildren(welcomePage(inviteOnly, !creating, typed));
    const inputs = [...view.querySelectorAll('.fields input')];
    (inputs.find((input) => !input.value) ?? inputs[0]).focus();
  };
  const enter = async (path, values) => {
    await api('POST', path, values);
    shownWeek = null;
    filters = {};
    await render();
  };
  const message = notice;
  notice = '';

  const form = creating
    ? buildForm({
      submit: 'Create account', busy: 'Creating account…',
      fields: [
        emailField(login.includes('@') ? login : ''),
        {
          name: 'username', label: 'Username', required: true, wide: true, max: 30, value: login.includes('@') ? '' : login,
          autocomplete: 'username', missing: 'Choose a username.', check: usernameProblem,
        },
        ...newPassword('password', 'Password', (values) => values),
        ...(inviteOnly ? [{ name: 'code', label: 'Invite code', required: true, wide: true, max: 100 }] : []),
      ],
      onsubmit: async ({ confirm, ...values }) => {
        await enter('signup', values);
        toast(`Welcome, ${values.username.trim()}. Your account is ready.`);
      },
    })
    : buildForm({
      submit: 'Sign in', busy: 'Signing in…',
      fields: [
        { name: 'login', label: 'Username or email', required: true, wide: true, max: 254, value: login, autocomplete: 'username', missing: 'Enter your username or email.' },
        currentPassword('Password'),
        { name: 'remember', label: 'Keep me signed in for 30 days', kind: 'checkbox' },
      ],
      onsubmit: (values) => enter('signin', values),
    });

  return h('div', { class: 'welcome' },
    h('section', { class: 'pitch' },
      h('h1', {}, 'Make your baon last the week'),
      h('p', {}, 'Record what you spend and see how much of your allowance is left, after bills and savings.')),
    h('section', { class: 'enter' },
      h('h2', {}, creating ? 'Create an account' : 'Sign in'),
      message && h('p', { class: 'notice', role: 'status' }, message),
      form,
      creating && h('p', { class: 'muted' }, 'Keep your password somewhere safe. Baon can’t send password reset emails yet.'),
      h('p', {}, creating ? 'Already have an account? ' : 'New here? ',
        h('button', { type: 'button', class: 'quiet', style: 'padding:0 4px', onclick: swap }, creating ? 'Sign in' : 'Create an account'))));
}

document.getElementById('sign-out').addEventListener('click', async () => {
  try {
    await api('POST', 'signout');
    account = {};
    location.hash = '';
    await render();
  } catch (error) {
    toast(error.message);
  }
});

const changePassword = () => openForm({
  title: 'Change password', submit: 'Change password', message: 'This signs you out on your other devices.',
  fields: [
    currentPassword('Current password'),
    ...newPassword('new_password', 'New password', () => ({ username: account.username, email: account.email ?? '' })),
  ],
  onsubmit: ({ confirm, ...values }) => save('Password changed', 'PUT', 'account/password', values),
});

const changeEmail = () => openForm({
  title: account.email ? 'Change email' : 'Add your email', submit: account.email ? 'Change email' : 'Add email',
  message: 'You can use your email or your username to sign in.',
  fields: [emailField(account.email), currentPassword('Your password')],
  onsubmit: (values) => save(account.email ? 'Email changed' : 'Email added', 'PUT', 'account/email', values),
});

const deleteAccount = () => openForm({
  title: 'Delete your account?', submit: 'Delete account', buttonClass: 'danger',
  message: 'This erases all your entries, bills and goals. It can’t be undone.',
  fields: [currentPassword('Your password')],
  onsubmit: async (values) => {
    await api('DELETE', 'account', values);
    account = {};
    location.hash = '';
    toast('Account deleted');
    await render();
  },
});

// ---------- Moving between pages ----------

const PAGES = { week: weekPage, entries: entriesPage, savings: savingsPage, bills: billsPage, setup: setupPage };
let latest = 0;

async function render() {
  const turn = ++latest;
  const name = location.hash.slice(1) in PAGES ? location.hash.slice(1) : 'week';
  for (const link of document.querySelectorAll('nav a')) {
    if (link.hash === `#${name}`) link.setAttribute('aria-current', 'page');
    else link.removeAttribute('aria-current');
  }
  let content;
  let signedIn = true;
  try {
    const session = await api('GET', 'session');
    signedIn = Boolean(session.username);
    if (!signedIn && account.username) notice = 'You’ve been signed out. Sign in again to continue.';
    account = session;
    content = signedIn ? await PAGES[name]() : welcomePage(session.invite_only);
  } catch (error) {
    content = h('div', { class: 'page' }, h('p', { class: 'empty' }, error.message),
      h('button', { style: 'margin-top:16px', onclick: render }, 'Try again'));
  }
  if (turn !== latest) return; // a newer page load has started, so drop this one
  document.querySelector('nav').hidden = !signedIn;
  document.getElementById('sign-out').hidden = !signedIn;
  view.replaceChildren(...[content].flat());
}

window.addEventListener('hashchange', async () => {
  await render();
  window.scrollTo(0, 0);
  view.focus({ preventScroll: true });
});
render();
