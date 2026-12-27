// The four main pages, plus profile.
import { html, useState } from './react.js';
import { Amount, Empty, Facts, Icon, Meter, Section, Tabs } from './ui.js';
import { dueIn, fullDate, longDate, money, shortDate } from './format.js';
import { amountDue, paidTowards } from './money.js';
import { suggestions } from './assistant.js';
import { Chat, WhatICanUse, doAction } from './chat.js';

export const cycleName = { weekly: 'This week', semimonthly: 'This half-month', monthly: 'This month', irregular: 'This stretch', custom: 'This period' };
const everyName = { weekly: 'Every week', semimonthly: 'Twice a month', monthly: 'Every month', irregular: 'Varies', never: 'One time' };

// ---------- Home ----------

function Summary({ app }) {
  const { view } = app;
  const short = view.safe < 0;
  const base = Math.max(1, view.cash, view.reserved + view.to_save);
  const parts = [
    ['For bills', view.reserved, 'bills'], ['For savings goals', view.to_save, 'savings'], ['Safe to spend', Math.max(0, view.safe), 'safe'],
  ];
  return html`<section class="summary" aria-labelledby="safe">
    <div class="safe">
      <h2 id="safe">${short ? 'Short by' : 'Safe to spend'}</h2>
      <p class="figure"><${Amount} value=${Math.abs(view.safe)} /></p>
      <p>${short ? `Bills and planned savings until ${shortDate(view.until)} need more than you have.`
        : `Until ${shortDate(view.until)}. That’s about ${money(Math.floor(view.per_day / 100) * 100)} a day${view.days > 1 ? ` for ${view.days} days` : ''}.`}</p>
    </div>
    <div class="split">
      <button type="button" class="cash" onClick=${() => app.open('cash')}>
        <span>Cash now</span><b class="sr">Correct this balance</b><strong><${Amount} value=${view.cash} /></strong></button>
      <div class="bar" aria-hidden="true">${parts.map(([name, value, tone]) => value > 0 && html`<i key=${name} class=${tone} style=${{ width: `${(value / base) * 100}%` }} />`)}</div>
      <dl>${parts.map(([name, value, tone]) => html`<div key=${name}><dt><i class=${tone} aria-hidden="true" />${name}</dt><dd><${Amount} value=${value} /></dd></div>`)}</dl>
    </div>
  </section>
  <dl class="actuals" aria-label=${cycleName[view.cycle.type]}>
    <div><dt>Received ${cycleName[view.cycle.type].toLowerCase()}</dt><dd><${Amount} value=${view.received} /></dd></div>
    <div><dt>Actually spent</dt><dd><${Amount} value=${view.spent} /></dd></div>
    <div><dt>Protected savings</dt><dd><${Amount} value=${view.protected_savings} /></dd></div>
  </dl>`;
}

const DueRow = ({ app, item }) => html`<li class="row">
  <div class="grow"><strong>${item.bill.name}</strong>
    <small class=${item.days < 0 ? 'late' : item.days <= 3 ? 'soon' : ''}>${dueIn(item.days, item.due)}${item.paid > 0 ? `, ${money(item.paid)} already paid` : ''}</small></div>
  <span class="num">${money(item.left)}</span>
  ${item.current ? html`<button type="button" class="small" aria-label=${`Pay ${item.bill.name}`} onClick=${() => app.open('pay', { bill: item.bill })}>Pay</button>` : html`<span class="small-gap" />`}
</li>`;

const amountOf = (t) => `${t.type === 'income' ? '+' : '−'}${money(t.amount)}`;
const TransactionRow = ({ app, t, dated }) => {
  const category = t.bill_due ? 'Bill payment' : t.type === 'income' ? 'Income' : app.state.categories.find((c) => c.id === t.category_id)?.name ?? 'No category';
  const name = t.note || category;
  return html`<li><button type="button" class="row" onClick=${() => app.open('transaction', { draft: t })}>
    <span class="grow"><strong>${name}</strong><small>${[dated && shortDate(t.date), name !== category && category].filter(Boolean).join(', ') || ' '}</small></span>
    <span class=${`num ${t.type === 'income' ? 'in' : ''}`}>${amountOf(t)}</span><b class="sr">Edit</b></button></li>`;
};

function Insight({ app }) {
  const [item] = suggestions(app.state, app.view);
  if (!item) return null;
  return html`<section class="insight" aria-label="Suggestion">
    <h2>${item.title}</h2><p>${item.body}</p>
    <div class="buttons">${item.action && html`<button type="button" class="small" onClick=${() => doAction(app, item.action)}>${item.action.label}</button>`}
      <button type="button" class="link" onClick=${() => app.go('assistant')}>More ideas</button></div>
  </section>`;
}

export function Home({ app }) {
  const { state, view } = app;
  const fresh = !state.transactions.length && !state.bills.length && !state.income.length;
  const close = [...view.categories].filter((c) => c.cycle_plan > 0).sort((a, b) => b.spent / b.cycle_plan - a.spent / a.cycle_plan || b.cycle_plan - a.cycle_plan).slice(0, 3);
  const expected = state.income.filter((s) => s.next_date && s.next_date <= state.today);
  return html`
    <${Summary} app=${app} />
    ${expected.map((s) => html`<div class="notice" key=${s.id}><p><strong>${s.name}</strong> was expected ${s.next_date === state.today ? 'today' : `on ${shortDate(s.next_date)}`}. Has it arrived?</p>
      <button type="button" class="small" onClick=${() => app.open('receive', { source: s })}>Yes, add it</button></div>`)}
    ${fresh && html`<${Empty} title="Start with what you know"
      action=${html`<div class="buttons"><button type="button" class="small" onClick=${() => app.open('income')}>Add income</button><button type="button" class="small" onClick=${() => app.open('bill')}>Add a bill</button></div>`}>
      Add your next income and one bill. Montra works out the rest.<//>`}
    <div class="columns">
      <div>
        <${Section} title="Coming up" action=${html`<button type="button" class="link" onClick=${() => app.go('budget', 'bills')}>All bills</button>`}>
          ${view.due.length ? html`<ul class="rows">${view.due.slice(0, 5).map((item) => html`<${DueRow} key=${`${item.bill.id}-${item.due}`} app=${app} item=${item} />`)}</ul>`
            : html`<${Empty} title="Nothing due">No bills need paying before ${shortDate(view.until)}.<//>`}
        <//>
        <${Section} title="Recent transactions" action=${html`<button type="button" class="link" onClick=${() => app.go('budget', 'transactions')}>See all</button>`}>
          ${state.transactions.length ? html`<ul class="rows">${state.transactions.slice(0, 5).map((t) => html`<${TransactionRow} key=${t.id} app=${app} t=${t} dated />`)}</ul>`
            : html`<${Empty} title="No transactions yet">Add one with the plus button, or tell the assistant what you spent.<//>`}
        <//>
      </div>
      <div>
        <${Insight} app=${app} />
        <${Section} title="Everyday budget" action=${html`<button type="button" class="link" onClick=${() => app.go('budget', 'plan')}>View budget</button>`}>
          ${view.everyday_plan > 0 ? html`
            <p class="lead"><span class="num">${money(view.everyday_spent)}</span> used of <span class="num">${money(view.everyday_plan)}</span></p>
            <${Meter} value=${view.everyday_spent} max=${view.everyday_plan} label="Everyday budget used" tone=${view.everyday_spent > view.everyday_plan ? 'over' : ''} />
            <ul class="mini">${close.map((c) => html`<li key=${c.id}><span>${c.name}</span><span class=${`num ${c.left < 0 ? 'late' : ''}`}>${c.left < 0 ? `${money(-c.left)} over` : `${money(c.left)} left`}</span></li>`)}</ul>`
            : html`<${Empty} title="No plan yet" action=${html`<button type="button" class="small" onClick=${() => app.go('budget', 'plan')}>Set a plan</button>`}>Planning is optional. Even one category helps.<//>`}
        <//>
        <${Section} title="Goals" action=${html`<button type="button" class="link" onClick=${() => app.go('goals')}>All goals</button>`}>
          ${view.goals.length ? html`<ul class="mini goals">${view.goals.slice(0, 3).map((g) => html`<li key=${g.id}><div><span>${g.name}</span><span class="num">${money(g.saved)} of ${money(g.target)}</span></div>
            <${Meter} value=${g.saved} max=${g.target} label=${g.name} /></li>`)}</ul>`
            : html`<${Empty} title="No goals yet" action=${html`<button type="button" class="small" onClick=${() => app.open('goal')}>Add a goal</button>`} />`}
        <//>
      </div>
    </div>`;
}

// ---------- Budget ----------

function Plan({ app }) {
  const { view } = app;
  const lines = [
    ['Bills and subscriptions', view.bills_paid, view.bills_plan, 'paid'],
    ['Everyday spending', view.everyday_spent, view.everyday_plan, 'spent'],
    ['Savings goals', view.savings_plan - view.to_save, view.savings_plan, 'saved'],
  ];
  return html`<div class="plan-grid"><div>
    <table class="plan"><caption class="sr">Planned and actual</caption>
      <thead><tr><th>${shortDate(view.cycle.start)} to ${shortDate(view.cycle.end)}</th><th>Planned</th><th>So far</th></tr></thead>
      <tbody>${lines.map(([name, actual, planned, word]) => html`<tr key=${name}><td>${name}</td><td class="num">${money(planned)}</td><td class="num">${money(actual)} <small>${word}</small></td></tr>`)}</tbody>
      <tfoot><tr><td>Total</td><td class="num">${money(lines.reduce((t, l) => t + l[2], 0))}</td><td class="num">${money(lines.reduce((t, l) => t + l[1], 0))}</td></tr></tfoot></table>
    ${view.unplanned !== 0 && html`<p class="hint">${view.unplanned > 0 ? `${money(view.unplanned)} of your safe-to-spend money has no plan. That’s fine to leave as breathing room.`
      : `Your everyday plans add up to ${money(-view.unplanned)} more than what’s safe to spend. You may want to lower one.`}</p>`}
    </div>
    <${Section} title="Everyday spending" action=${html`<button type="button" class="link" onClick=${() => app.open('category')}>Add category</button>`}>
      ${view.categories.length ? html`<ul class="rows">${view.categories.map((c) => html`<li key=${c.id}><button type="button" class="row stack" onClick=${() => app.open('category', { category: app.state.categories.find((x) => x.id === c.id) })}>
          <span class="line"><strong class="grow">${c.name}</strong><span class="num">${money(c.spent)}${c.cycle_plan ? ` of ${money(c.cycle_plan)}` : ''}</span></span>
          ${c.cycle_plan > 0 && html`<${Meter} value=${c.spent} max=${c.cycle_plan} label=${c.name} tone=${c.left < 0 ? 'over' : ''} />`}
          <small class=${c.left < 0 && c.cycle_plan ? 'late' : ''}>${!c.cycle_plan ? 'Tracking only' : c.left < 0 ? `${money(-c.left)} over plan` : `${money(c.left)} left`}</small><b class="sr">Edit plan</b></button></li>`)}
          ${view.uncategorised > 0 && html`<li class="row"><strong class="grow">No category</strong><span class="num">${money(view.uncategorised)}</span></li>`}</ul>`
        : html`<${Empty} title="No categories">Add one for something you spend on often.<//>`}
    <//></div>`;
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
        <option value="cycle">${cycleName[view.cycle.type]}</option><option value="all">All time</option><option value="income">Income</option><option value="bills">Bill payments</option>
        ${state.categories.map((c) => html`<option key=${c.id} value=${`c${c.id}`}>${c.name}</option>`)}</select></label>
    </div>
    ${days.map((day) => html`<section class="day" key=${day.date}><h2>${longDate(day.date)}${day.date.slice(0, 4) !== state.today.slice(0, 4) ? `, ${day.date.slice(0, 4)}` : ''}</h2>
      <ul class="rows">${day.items.map((t) => html`<${TransactionRow} key=${t.id} app=${app} t=${t} />`)}</ul></section>`)}
    ${list.length > limit && html`<button type="button" onClick=${() => setLimit(limit + 100)}>Show more</button>`}
    ${!list.length && html`<${Empty} title=${state.transactions.length ? 'Nothing matches' : 'No transactions yet'}
      action=${html`<button type="button" class="small" onClick=${() => app.open('transaction')}>Add transaction</button>`}>${state.transactions.length ? 'Try another word, or show all time.' : 'Record what you spend or receive.'}<//>`}`;
}

function Bills({ app }) {
  const { state, view } = app;
  const groups = [['bill', 'Bills'], ['subscription', 'Subscriptions'], ['installment', 'Installments']];
  const open = state.bills.filter((b) => !b.paid);
  const done = state.bills.filter((b) => b.paid);
  return html`
    <p class="lead"><span class="num">${money(view.reserved)}</span> set aside until ${shortDate(view.until)}. It leaves your cash only when you record a payment.</p>
    ${!state.bills.length && html`<${Empty} title="No bills yet" action=${html`<button type="button" class="small" onClick=${() => app.open('bill')}>Add bill or plan</button>`}>Add rent, load, subscriptions or something you’re paying in parts.<//>`}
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
            <small>${kind === 'installment' ? `Payment ${b.payments_made + 1} of ${b.payments}, ${money(b.total)} in total` : everyName[b.repeats]}</small></button>
          <span class="num">${money(amount - paid)}</span>
          <button type="button" class="small" aria-label=${`${settled ? 'Pay early' : 'Pay'} ${b.name}`} onClick=${() => app.open('pay', { bill: b })}>${settled ? 'Pay early' : 'Pay'}</button></li>`;
      })}</ul><//>`;
    })}
    ${done.length > 0 && html`<details><summary>Finished (${done.length})</summary><ul class="rows">${done.map((b) => html`<li key=${b.id}><button type="button" class="row" onClick=${() => app.open('bill', { bill: b })}><span class="grow"><strong>${b.name}</strong><small>Fully paid</small></span><span class="num">${money(b.total ?? b.amount)}</span></button></li>`)}</ul></details>`}`;
}

const Income = ({ app }) => html`
  ${app.state.income.length ? html`<ul class="rows">${app.state.income.map((s) => html`<li class="row" key=${s.id}>
      <button type="button" class="plain grow" onClick=${() => app.open('income', { source: s })}><strong>${s.name}</strong><b class="sr">Edit</b>
        <small>${s.next_date ? `Next expected ${fullDate(s.next_date)}` : 'No date set'}</small><small>${everyName[s.repeats]}</small></button>
      <span class="num">${money(s.amount)}</span><button type="button" class="small" aria-label=${`${s.name} received`} onClick=${() => app.open('receive', { source: s })}>Received</button></li>`)}</ul>
      <p class="hint">Expected income isn’t counted as cash until you mark it received.</p>`
    : html`<${Empty} title="No income sources" action=${html`<button type="button" class="small" onClick=${() => app.open('income')}>Add income source</button>`}>Salary, allowance, freelance work or anything else. Montra uses the next date to know how long your money must last.<//>`}`;

export function Budget({ app }) {
  const tab = app.tab ?? 'plan';
  const add = { plan: null, bills: ['Add bill or plan', 'bill'], income: ['Add income source', 'income'] }[tab];
  const Page = { plan: Plan, transactions: Transactions, bills: Bills, income: Income }[tab];
  return html`
    <div class=${`toolbar ${tab === 'plan' ? '' : 'narrow'}`}><${Tabs} label="Budget sections" value=${tab} onChange=${(next) => app.go('budget', next)}
        tabs=${[['plan', 'Plan'], ['transactions', 'Transactions'], ['bills', 'Bills'], ['income', 'Income']]} />
      ${add ? html`<button type="button" class="small" onClick=${() => app.open(add[1])}>${add[0]}</button>`
        : tab === 'plan' && html`<button type="button" class="small" onClick=${() => app.open('cycle')}>Change cycle</button>`}</div>
    <div class=${tab === 'plan' ? '' : 'page-width'}><${Page} app=${app} /></div>`;
}

// ---------- Goals ----------

export function Goals({ app }) {
  const { view } = app;
  return html`
    <div class="toolbar"><p class="lead"><span class="num">${money(view.protected_savings)}</span> protected. It’s kept apart from what you can spend.</p>
      <button type="button" class="small" onClick=${() => app.open('goal')}>New goal</button></div>
    ${!view.goals.length && html`<${Empty} title="What would you like to save for?" action=${html`<button type="button" class="small" onClick=${() => app.open('goal')}>Add a goal</button>`}>An emergency fund, a trip, a gadget, school. Any amount is a start.<//>`}
    <div class="goal-list">${view.goals.map((g) => html`<article key=${g.id}>
      <div class="section-head"><h2>${g.name}</h2><button type="button" class="link" aria-label=${`Edit ${g.name}`} onClick=${() => app.open('goal', { goal: app.state.goals.find((x) => x.id === g.id) })}>Edit</button></div>
      <p class="goal-figure"><strong><${Amount} value=${g.saved} /></strong> of ${money(g.target)}</p>
      <${Meter} value=${g.saved} max=${g.target} label=${`${g.name} progress`} />
      <${Facts} facts=${[
        ['Still to save', g.left ? money(g.left) : 'Done'],
        ...(g.deadline ? [['Target date', fullDate(g.deadline)]] : []),
        ...(g.left && g.plan ? [['Planned', `${money(g.plan)} a month`]] : []),
        ...(g.finish ? [['Estimated finish', shortDate(g.finish, true)]] : []),
      ]} />
      ${g.left > 0 && (g.late || !g.plan) && g.suggested && html`<p class="hint">${g.plan ? 'To finish on time' : 'A steady pace'} would be ${money(g.suggested)} a month. ${g.plan ? 'Moving the date works too.' : ''}</p>`}
      <div class="buttons">${g.left > 0 && html`<button type="button" class="small" onClick=${() => app.open('move', { goal: g, direction: 'in' })}>${g.still_to_save ? `Add ${money(g.still_to_save)}` : 'Add money'}</button>`}
        ${g.saved > 0 && html`<button type="button" class="link" onClick=${() => app.open('move', { goal: g, direction: 'out' })}>Take out</button>`}</div>
    </article>`)}</div>`;
}

// ---------- Assistant ----------

export const Assistant = ({ app }) => html`<div class="assistant-page"><${Chat} app=${app} /><aside><${WhatICanUse} app=${app} /></aside></div>`;

// ---------- Profile ----------

export function Profile({ app }) {
  const { state, session } = app;
  const { settings } = state;
  const cycles = { monthly: `Monthly, from day ${settings.cycle_day}`, semimonthly: 'Twice a month', weekly: 'Weekly', irregular: 'Irregular income', custom: 'Between two dates' };
  const setting = (label, value, action, onClick) => html`<li class="row"><span class="grow"><strong>${label}</strong><small>${value}</small></span><button type="button" class="link" aria-label=${`${action} ${label.toLowerCase()}`} onClick=${onClick}>${action}</button></li>`;
  return html`<div class="page-width">
    <${Section} title="You"><ul class="rows">
      ${setting('Name', settings.display_name || session.username, 'Change', () => app.account('name'))}
      ${setting('Email', session.email || 'Not added yet', session.email ? 'Change' : 'Add', () => app.account('email'))}
      ${setting('Password', 'Hidden for your security', 'Change', () => app.account('password'))}
    </ul><//>
    <${Section} title="Money"><ul class="rows">
      ${setting('Money cycle', cycles[settings.cycle_type], 'Change', () => app.open('cycle'))}
      ${setting('Currency', `${settings.currency}. Changes the symbol only, not the amounts`, 'Change', () => app.account('currency'))}
      ${setting('Cash balance', money(app.view.cash), 'Correct', () => app.open('cash'))}
    </ul><//>
    <${Section} title="Lifestyle"><ul class="rows">
      ${setting('Meals and commute', settings.preferences.meals || settings.preferences.commute_name || 'Helps the assistant suggest realistic options', 'Edit', () => app.open('lifestyle'))}
    </ul><//>
    <${Section} title="Your records"><ul class="rows">
      ${settings.sample ? setting('Sample month', 'You’re looking at example data', 'Clear', () => app.open('erase')) : setting('Records', 'Transactions, bills, goals and plans', 'Erase', () => app.open('erase'))}
      ${setting('Account', 'Removes your account and everything in it', 'Delete', () => app.account('delete'))}
    </ul><//>
    <button type="button" onClick=${app.signOut}>Sign out</button></div>`;
}
