// The four main pages, plus profile.
import { html, useState } from './react.js';
import { Amount, Empty, Facts, Icon, Meter, Section, Tabs } from './ui.js';
import { dueIn, fullDate, longDate, money, shortDate } from './format.js';
import { amountDue, paidTowards } from './money.js';
import { suggestions } from './assistant.js';
import { Chat, WhatICanUse, doAction } from './chat.js';

export const cycleName = { weekly: 'This week', semimonthly: 'This half-month', monthly: 'This month', irregular: 'This period', custom: 'This period' };
const everyName = { weekly: 'Weekly', semimonthly: 'Twice a month', monthly: 'Monthly', irregular: 'Irregular', never: 'One time' };

// ---------- Home ----------

function Summary({ app }) {
  const { view } = app;
  const short = view.safe < 0;
  const base = Math.max(1, view.cash, view.reserved + view.to_save);
  const parts = [['Bills', view.reserved, 'bills'], ['Savings goals', view.to_save, 'savings'], ['Safe to spend', Math.max(0, view.safe), 'safe']];
  return html`<section class="summary" aria-labelledby="safe">
    <div class="safe">
      <h2 id="safe">${short ? 'Shortfall' : 'Safe to Spend'}</h2>
      <p class="figure"><${Amount} value=${Math.abs(view.safe)} /></p>
      <p>${short ? `Bills and savings due by ${shortDate(view.until)} exceed your balance.` : `${money(Math.floor(view.per_day / 100) * 100)} per day until ${shortDate(view.until)}`}</p>
    </div>
    <div class="split">
      <button type="button" class="cash" onClick=${() => app.open('cash')}><span>Current Balance</span><b class="sr">Update</b><strong><${Amount} value=${view.cash} /></strong></button>
      <div class="bar" aria-hidden="true">${parts.map(([name, value, tone]) => value > 0 && html`<i key=${name} class=${tone} style=${{ width: `${(value / base) * 100}%` }} />`)}</div>
      <dl>${parts.slice(0, 2).map(([name, value, tone]) => html`<div key=${name}><dt><i class=${tone} aria-hidden="true" />${name}</dt><dd><${Amount} value=${value} /></dd></div>`)}</dl>
    </div>
  </section>`;
}

const Actuals = ({ view }) => html`<dl class="actuals">
  <div><dt>Income</dt><dd><${Amount} value=${view.received} /></dd></div>
  <div><dt>Expenses</dt><dd><${Amount} value=${view.spent} /></dd></div>
  <div><dt>Savings</dt><dd><${Amount} value=${view.protected_savings} /></dd></div>
</dl>`;

const DueRow = ({ app, item }) => html`<li class="row">
  <div class="grow"><strong>${item.bill.name}</strong>
    <small class=${item.days < 0 ? 'late' : item.days <= 3 ? 'soon' : ''}>${dueIn(item.days, item.due)}${item.paid > 0 ? `, ${money(item.paid)} already paid` : ''}</small></div>
  <span class="num">${money(item.left)}</span>
  ${item.current ? html`<button type="button" class="small" aria-label=${`Pay ${item.bill.name}`} onClick=${() => app.open('pay', { bill: item.bill })}>Pay</button>` : html`<span class="small-gap" />`}
</li>`;

const amountOf = (t) => `${t.type === 'income' ? '+' : '−'}${money(t.amount)}`;
const TransactionRow = ({ app, t, dated }) => {
  const category = t.bill_due ? 'Bill payment' : t.type === 'income' ? 'Income' : app.state.categories.find((c) => c.id === t.category_id)?.name ?? 'Uncategorized';
  const name = t.note || category;
  return html`<li><button type="button" class="row" onClick=${() => app.open('transaction', { draft: t })}>
    <span class="grow"><strong>${name}</strong><small>${[dated && shortDate(t.date), name !== category && category].filter(Boolean).join(', ') || ' '}</small></span>
    <span class=${`num ${t.type === 'income' ? 'in' : ''}`}>${amountOf(t)}</span><b class="sr">Edit</b></button></li>`;
};

function Insight({ app }) {
  const [item] = suggestions(app.state, app.view);
  if (!item) return null;
  return html`<section class="insight" aria-label="Suggestion">
    <div><h2>${item.title}</h2><p>${item.brief}</p></div>
    ${item.action && html`<button type="button" class="small" onClick=${() => doAction(app, item.action)}>${item.action.label}</button>`}
  </section>`;
}

/** A new account sees only what to do next, not a page of zeros. */
function Start({ app }) {
  const todo = [
    ['Add your income', 'Salary, allowance or any other source', () => app.open('income')],
    ['Add your monthly bills', 'Select them from a list and set each amount', () => app.open('bills')],
    ['Create a savings goal', 'Emergency fund, travel, education and more', () => app.open('goal')],
  ];
  return html`<div class="start"><h2>Get Started</h2>
    <p class="lead">Add a few details and Montra will calculate how much you can safely spend.</p>
    <ol>${todo.map(([title, text, open]) => html`<li key=${title}><button type="button" onClick=${open}><span><strong>${title}</strong><small>${text}</small></span><${Icon} name="next" size="18" /></button></li>`)}</ol>
    <div class="buttons"><button type="button" class="primary" onClick=${() => app.guided()}>Start Guided Setup</button></div></div>`;
}

export function Home({ app }) {
  const { state, view } = app;
  if (!state.transactions.length && !state.bills.length && !state.income.length && !state.goals.length && !view.cash) return html`<${Start} app=${app} />`;
  const expected = state.income.filter((s) => s.next_date && s.next_date <= state.today);
  const all = (label, to, tab) => html`<button type="button" class="link" aria-label=${`View all ${label}`} onClick=${() => app.go(to, tab)}>View all</button>`;
  return html`
    <${Summary} app=${app} />
    ${expected.map((s) => html`<div class="notice" key=${s.id}><p>Have you received your <strong>${s.name}</strong>? It was expected ${s.next_date === state.today ? 'today' : `on ${shortDate(s.next_date)}`}.</p>
      <button type="button" class="small" onClick=${() => app.open('receive', { source: s })}>Record Income</button></div>`)}
    <${Insight} app=${app} />
    <div class="columns">
      <div>
        <${Section} title="Upcoming Bills" action=${view.due.length > 0 && all('bills', 'budget', 'bills')}>
          ${view.due.length ? html`<ul class="rows">${view.due.slice(0, 4).map((item) => html`<${DueRow} key=${`${item.bill.id}-${item.due}`} app=${app} item=${item} />`)}</ul>`
            : html`<${Empty} title=${state.bills.length ? `No bills due before ${shortDate(view.until)}` : 'No bills added'} action=${!state.bills.length && html`<button type="button" class="small" onClick=${() => app.open('bills')}>Add Bills</button>`} />`}
        <//>
        <${Section} title="Recent Transactions" action=${state.transactions.length > 0 && all('transactions', 'budget', 'transactions')}>
          ${state.transactions.length ? html`<ul class="rows">${state.transactions.slice(0, 4).map((t) => html`<${TransactionRow} key=${t.id} app=${app} t=${t} dated />`)}</ul>`
            : html`<${Empty} title="No transactions yet" action=${html`<button type="button" class="small" onClick=${() => app.open('transaction')}>Add Transaction</button>`} />`}
        <//>
      </div>
      <div>
        <${Section} title=${cycleName[view.cycle.type]}><${Actuals} view=${view} />
          ${view.everyday_plan > 0 && html`<div class="used"><p><span>Budget used</span><span class="num">${money(view.everyday_spent)} of ${money(view.everyday_plan)}</span></p>
            <${Meter} value=${view.everyday_spent} max=${view.everyday_plan} label="Budget used" tone=${view.everyday_spent > view.everyday_plan ? 'over' : ''} /></div>`}
        <//>
        <${Section} title="Savings Goals" action=${view.goals.length > 0 && all('goals', 'goals')}>
          ${view.goals.length ? html`<ul class="mini goals">${view.goals.slice(0, 3).map((g) => html`<li key=${g.id}><div><span>${g.name}</span><span class="num">${money(g.saved)} of ${money(g.target)}</span></div>
            <${Meter} value=${g.saved} max=${g.target} label=${g.name} /></li>`)}</ul>`
            : html`<${Empty} title="No savings goals yet" action=${html`<button type="button" class="small" onClick=${() => app.open('goal')}>Add Goal</button>`} />`}
        <//>
      </div>
    </div>`;
}

// ---------- Budget ----------

function Plan({ app }) {
  const { view } = app;
  const lines = [
    ['Bills', view.bills_paid, view.bills_plan],
    ['Spending', view.everyday_spent, view.everyday_plan],
    ['Savings', view.savings_plan - view.to_save, view.savings_plan],
  ];
  const planned = lines.reduce((t, l) => t + l[2], 0);
  const actual = lines.reduce((t, l) => t + l[1], 0);
  return html`
    ${planned + actual > 0 && html`<section aria-label="Budget summary">
      <table class="plan"><thead><tr><th>${shortDate(view.cycle.start)} to ${shortDate(view.cycle.end)}</th><th>Budget</th><th>Actual</th></tr></thead>
        <tbody>${lines.map(([name, a, b]) => html`<tr key=${name}><td>${name}</td><td class="num">${money(b)}</td><td class="num">${money(a)}</td></tr>`)}</tbody>
        <tfoot><tr><td>Total</td><td class="num">${money(planned)}</td><td class="num">${money(actual)}</td></tr></tfoot></table>
      ${view.unplanned < 0 && html`<p class="hint">Category budgets exceed your safe-to-spend amount by ${money(-view.unplanned)}.</p>`}
      ${view.unplanned > 0 && view.everyday_plan > 0 && html`<p class="hint">${money(view.unplanned)} is not assigned to a category.</p>`}
    </section>`}
    <${Section} title="Categories" action=${html`<button type="button" class="link" onClick=${() => app.open('category')}>Add Category</button>`}>
      ${view.categories.length ? html`<ul class="rows">${view.categories.map((c) => html`<li key=${c.id}><button type="button" class="row stack" onClick=${() => app.open('category', { category: app.state.categories.find((x) => x.id === c.id) })}>
          <span class="line"><span class="grow">${c.name}</span>${c.cycle_plan ? html`<span class="num">${money(c.spent)} <small>of ${money(c.cycle_plan)}</small></span>` : html`${c.spent > 0 && html`<span class="num">${money(c.spent)}</span>`}<span class="set">Set Budget</span>`}</span>
          ${c.cycle_plan > 0 && html`<${Meter} value=${c.spent} max=${c.cycle_plan} label=${c.name} tone=${c.left < 0 ? 'over' : ''} />`}
          ${c.cycle_plan > 0 && c.left < 0 && html`<small class="late">${money(-c.left)} over budget</small>`}
          ${c.cycle_plan > 0 && html`<b class="sr">Edit budget</b>`}</button></li>`)}
          ${view.uncategorised > 0 && html`<li class="row"><span class="grow">Uncategorized</span><span class="num">${money(view.uncategorised)}</span></li>`}</ul>`
        : html`<${Empty} title="No categories yet" />`}
    <//>`;
}

function Transactions({ app }) {
  const { state, view } = app;
  const [text, setText] = useState('');
  const [filter, setFilter] = useState('cycle');
  const [limit, setLimit] = useState(60);
  const search = text.trim().toLowerCase();
  const list = state.transactions.filter((t) => {
    if (filter === 'cycle' && (t.date < view.cycle.start || t.date > view.cycle.end)) return false;
    if (filter === 'income' && t.type !== 'income') return false;
    if (filter === 'bills' && !t.bill_due) return false;
    if (filter.startsWith('c') && filter !== 'cycle' && String(t.category_id) !== filter.slice(1)) return false;
    const category = state.categories.find((c) => c.id === t.category_id)?.name ?? '';
    return !search || `${t.note} ${category} ${t.amount / 100}`.toLowerCase().includes(search);
  });
  const days = [];
  for (const t of list.slice(0, limit)) {
    if (days.at(-1)?.date !== t.date) days.push({ date: t.date, items: [] });
    days.at(-1).items.push(t);
  }
  return html`
    <div class="filters">
      <label class="search"><span class="sr">Search transactions</span><${Icon} name="search" size="18" /><input type="search" placeholder="Search" value=${text} onChange=${(e) => setText(e.target.value)} /></label>
      <label><span class="sr">Show</span><select value=${filter} onChange=${(e) => setFilter(e.target.value)}>
        <option value="cycle">${cycleName[view.cycle.type]}</option><option value="all">All Dates</option><option value="income">Income</option><option value="bills">Bill Payments</option>
        ${state.categories.map((c) => html`<option key=${c.id} value=${`c${c.id}`}>${c.name}</option>`)}</select></label>
    </div>
    ${days.map((day) => html`<section class="day" key=${day.date}><h2>${longDate(day.date)}${day.date.slice(0, 4) !== state.today.slice(0, 4) ? `, ${day.date.slice(0, 4)}` : ''}</h2>
      <ul class="rows">${day.items.map((t) => html`<${TransactionRow} key=${t.id} app=${app} t=${t} />`)}</ul></section>`)}
    ${list.length > limit && html`<button type="button" onClick=${() => setLimit(limit + 100)}>Show More</button>`}
    ${!list.length && html`<${Empty} title=${state.transactions.length ? 'No matching transactions' : 'No transactions yet'} />`}`;
}

function Bills({ app }) {
  const { state, view } = app;
  const groups = [['bill', 'Bills'], ['subscription', 'Subscriptions'], ['installment', 'Installments']];
  const open = state.bills.filter((b) => !b.paid);
  const done = state.bills.filter((b) => b.paid);
  return html`
    ${view.reserved > 0 && html`<p class="lead"><span class="num">${money(view.reserved)}</span> due by ${shortDate(view.until)}</p>`}
    ${!state.bills.length && html`<${Empty} title="No bills added" action=${html`<button type="button" class="small" onClick=${() => app.open('bills')}>Add Bills</button>`} />`}
    ${groups.map(([kind, title]) => {
      const list = open.filter((b) => b.kind === kind);
      return list.length > 0 && html`<${Section} key=${kind} title=${title}><ul class="rows">${list.map((b) => {
        const paid = paidTowards(state, b);
        const amount = amountDue(b);
        const due = view.due.find((d) => d.bill.id === b.id && d.current);
        const settled = !due && b.payments_made > 0;
        return html`<li class="row" key=${b.id}>
          <button type="button" class="plain grow" onClick=${() => app.open('bill', { bill: b })}><strong>${b.name}</strong><b class="sr">Edit</b>
            <small class=${due?.days < 0 ? 'late' : due?.days <= 3 ? 'soon' : ''}>${settled ? `Paid. Next due ${shortDate(b.due_date)}` : due ? dueIn(due.days, due.due) : `Due ${fullDate(b.due_date)}`}${paid > 0 ? `, ${money(paid)} paid so far` : ''}</small>
            ${(kind === 'installment' || b.repeats !== 'monthly') && html`<small>${kind === 'installment' ? `Payment ${b.payments_made + 1} of ${b.payments}` : everyName[b.repeats]}</small>`}</button>
          <span class="num">${money(amount - paid)}</span>
          <button type="button" class="small" aria-label=${`${settled ? 'Pay Early' : 'Pay'} ${b.name}`} onClick=${() => app.open('pay', { bill: b })}>${settled ? 'Pay Early' : 'Pay'}</button></li>`;
      })}</ul><//>`;
    })}
    ${done.length > 0 && html`<details><summary>Completed (${done.length})</summary><ul class="rows">${done.map((b) => html`<li key=${b.id}><button type="button" class="row" onClick=${() => app.open('bill', { bill: b })}><span class="grow"><strong>${b.name}</strong><small>Fully paid</small></span><span class="num">${money(b.total ?? b.amount)}</span></button></li>`)}</ul></details>`}`;
}

const Income = ({ app }) => html`
  ${app.state.income.length ? html`<ul class="rows">${app.state.income.map((s) => html`<li class="row" key=${s.id}>
      <button type="button" class="plain grow" onClick=${() => app.open('income', { source: s })}><strong>${s.name}</strong><b class="sr">Edit</b>
        <small>${s.next_date ? `${everyName[s.repeats]}, next on ${shortDate(s.next_date)}` : everyName[s.repeats]}</small></button>
      <span class="num">${money(s.amount)}</span><button type="button" class="small" aria-label=${`Record ${s.name}`} onClick=${() => app.open('receive', { source: s })}>Record</button></li>`)}</ul>`
    : html`<${Empty} title="No income sources" action=${html`<button type="button" class="small" onClick=${() => app.open('income')}>Add Income Source</button>`} />`}`;

export function Budget({ app }) {
  const tab = app.tab ?? 'plan';
  const add = { plan: null, bills: ['Add Bills', 'bills'], income: ['Add Income Source', 'income'] }[tab];
  const Page = { plan: Plan, transactions: Transactions, bills: Bills, income: Income }[tab];
  return html`
    <div class=${`toolbar`}><${Tabs} label="Budget sections" value=${tab} onChange=${(next) => app.go('budget', next)}
        tabs=${[['plan', 'Overview'], ['transactions', 'Transactions'], ['bills', 'Bills'], ['income', 'Income']]} />
      ${add ? html`<button type="button" class="small" onClick=${() => app.open(add[1])}>${add[0]}</button>`
        : tab === 'plan' && html`<button type="button" class="small" onClick=${() => app.open('cycle')}>Change Cycle</button>`}</div>
    <div class="page-width"><${Page} app=${app} /></div>`;
}

// ---------- Goals ----------

export function Goals({ app }) {
  const { view } = app;
  return html`
    <div class="toolbar"><p class="lead"><span class="num">${money(view.protected_savings)}</span> total saved</p>
      <button type="button" class="small" onClick=${() => app.open('goal')}>New Goal</button></div>
    ${!view.goals.length && html`<${Empty} title="No savings goals yet" action=${html`<button type="button" class="small" onClick=${() => app.open('goal')}>Add Goal</button>`} />`}
    <div class="goal-list">${view.goals.map((g) => html`<article key=${g.id}>
      <div class="section-head"><h2>${g.name}</h2><button type="button" class="link" aria-label=${`Edit ${g.name}`} onClick=${() => app.open('goal', { goal: app.state.goals.find((x) => x.id === g.id) })}>Edit</button></div>
      <p class="goal-figure"><strong><${Amount} value=${g.saved} /></strong> of ${money(g.target)}</p>
      <${Meter} value=${g.saved} max=${g.target} label=${`${g.name} progress`} />
      <${Facts} facts=${[
        ['Remaining', g.left ? money(g.left) : 'Completed'],
        ...(g.deadline ? [['Target date', fullDate(g.deadline)]] : []),
        ...(g.left && g.plan ? [['Monthly contribution', money(g.plan)]] : []),
        ...(g.finish ? [['Estimated completion', shortDate(g.finish, true)]] : []),
      ]} />
      ${g.left > 0 && (g.late || !g.plan) && g.suggested && html`<p class="hint">Save ${money(g.suggested)} a month to reach it on time.</p>`}
      <div class="buttons">${g.left > 0 && html`<button type="button" class="small" onClick=${() => app.open('move', { goal: g, direction: 'in' })}>${g.still_to_save ? `Add ${money(g.still_to_save)}` : 'Add Money'}</button>`}
        ${g.saved > 0 && html`<button type="button" class="link" onClick=${() => app.open('move', { goal: g, direction: 'out' })}>Withdraw</button>`}</div>
    </article>`)}</div>`;
}

// ---------- Assistant ----------

export const Assistant = ({ app }) => html`<div class="assistant-page"><${Chat} app=${app} /><aside><${WhatICanUse} app=${app} /></aside></div>`;

// ---------- Profile ----------

export function Profile({ app }) {
  const { state, session } = app;
  const { settings } = state;
  const cycles = { monthly: `Monthly, from day ${settings.cycle_day}`, semimonthly: 'Twice a month', weekly: 'Weekly', irregular: 'Irregular income', custom: 'Custom dates' };
  const setting = (label, value, action, onClick) => html`<li class="row"><span class="grow"><strong>${label}</strong><small>${value}</small></span><button type="button" class="link" aria-label=${`${action} ${label.toLowerCase()}`} onClick=${onClick}>${action}</button></li>`;
  return html`<div class="page-width">
    <${Section} title="Account"><ul class="rows">
      ${setting('Display name', settings.display_name || session.username, 'Change', () => app.account('name'))}
      ${setting('Email address', session.email || 'Not added yet', session.email ? 'Change' : 'Add', () => app.account('email'))}
      ${setting('Password', '••••••••', 'Change', () => app.account('password'))}
    </ul><//>
    <${Section} title="Preferences"><ul class="rows">
      ${setting('Budget cycle', cycles[settings.cycle_type], 'Change', () => app.open('cycle'))}
      ${setting('Currency', `${settings.currency}`, 'Change', () => app.account('currency'))}
      ${setting('Current balance', money(app.view.cash), 'Update', () => app.open('cash'))}
      ${setting('Lifestyle', settings.preferences.meals || settings.preferences.commute_name || 'Meals and commute', 'Edit', () => app.open('lifestyle'))}
    </ul><//>
    <${Section} title="Data"><ul class="rows">
      ${settings.sample ? setting('Sample data', 'Currently shown', 'Clear', () => app.open('erase')) : setting('Records', 'Transactions, bills, goals and budgets', 'Delete', () => app.open('erase'))}
      ${setting('Account', 'Permanently removes your account', 'Delete', () => app.account('delete'))}
    </ul><//>
    <button type="button" onClick=${app.signOut}>Sign Out</button></div>`;
}
