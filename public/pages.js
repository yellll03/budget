// The four main pages, plus profile.
import { html, useEffect, useState } from './react.js';
import { Amount, Badge, Donut, Empty, Facts, Icon, Meter, Section, Tabs } from './ui.js';
import { dueIn, fullDate, longDate, money, shortDate } from './format.js';
import { amountDue, goalProgress, paidTowards } from './money.js';
import { lookAhead } from './calendar-data.js';
import { WeekStrip, inDays } from './calendar.js';
import { suggestions } from './assistant.js';
import { Chat, WhatICanUse, doAction } from './chat.js';

export const cycleName = { weekly: 'This week', semimonthly: 'This half-month', monthly: 'This month', irregular: 'This period', custom: 'This period' };
const everyName = { weekly: 'Weekly', semimonthly: 'Twice a month', monthly: 'Monthly', irregular: 'Irregular', never: 'One time' };

// ---------- Home ----------

const wholePeso = (amount) => Math.floor(amount / 100) * 100;

/** Drag the slider to see what spending an amount today would leave. Nothing is saved until it's added. */
function TryAmount({ app }) {
  const { view } = app;
  const step = view.safe > 5000000 ? 10000 : view.safe > 500000 ? 5000 : 1000;
  const max = Math.floor(view.safe / step) * step;
  const [amount, setAmount] = useState(0);
  useEffect(() => setAmount(0), [view.safe]);
  if (max < step * 2) return null;
  const left = view.safe - amount;
  return html`<div class="try"><label for="try">What if I spend <strong class="num">${money(amount)}</strong> today?</label>
    <input id="try" type="range" min="0" max=${max} step=${step} value=${amount} style=${{ '--at': `${(amount / max) * 100}%` }} aria-valuetext=${`${money(amount)}. ${money(wholePeso(left / view.days))} left per day`} onChange=${(e) => setAmount(Number(e.target.value))} />
    <div class="try-result"><span><strong class="num">${money(wholePeso(left / view.days))}</strong> left per day</span>
      ${amount > 0 && html`<button type="button" class="small gold" onClick=${() => app.open('transaction', { draft: { type: 'expense', amount } })}>Add as Expense</button>`}</div></div>`;
}

function Summary({ app }) {
  const { view } = app;
  const [active, setActive] = useState(null);
  const short = view.safe < 0;
  const base = Math.max(1, view.cash, view.reserved + view.to_save);
  const parts = [
    ['bills', 'Bills', view.reserved, `Set aside for ${view.due.length} upcoming ${view.due.length === 1 ? 'bill' : 'bills'}`],
    ['savings', 'Savings goals', view.to_save, 'Still planned for your goals this cycle'],
    ['safe', 'Safe to spend', Math.max(0, view.safe), `Yours to use until ${shortDate(view.until)}`],
  ];
  const shown = parts.find(([id]) => id === active);
  return html`<section class="summary" aria-labelledby="safe">
    <div class="safe">
      <h2 id="safe">${short ? 'Shortfall' : 'Safe to Spend'}</h2>
      <p class="figure"><${Amount} value=${Math.abs(view.safe)} /></p>
      <p>${short ? `Bills and savings due by ${shortDate(view.until)} exceed your balance.` : `${money(wholePeso(view.per_day))} per day until ${shortDate(view.until)}`}</p>
      <${TryAmount} app=${app} />
    </div>
    <div class="split">
      <button type="button" class="cash" onClick=${() => app.open('cash')}><span>Current Balance</span><b class="sr">Update</b><strong><${Amount} value=${view.cash} /></strong></button>
      <div class=${`bar ${active ? 'picking' : ''}`} aria-hidden="true">${parts.map(([id, , value]) => value > 0 && html`<i key=${id} class=${`${id} ${active === id ? 'active' : ''}`} style=${{ width: `${(value / base) * 100}%` }} />`)}</div>
      <div class="parts">${parts.map(([id, name, value]) => html`<button type="button" key=${id} aria-pressed=${active === id} onClick=${() => setActive(active === id ? null : id)} onMouseEnter=${() => setActive(id)} onMouseLeave=${() => setActive(null)}>
        <span><i class=${id} aria-hidden="true" />${name}</span><strong><${Amount} value=${value} /></strong></button>`)}</div>
      <p class="part-note" aria-live="polite">${shown ? shown[3] : 'Select a part to see what it covers.'}</p>
    </div>
  </section>`;
}

/** Payday, plans and goals to look forward to. */
function LookAhead({ app }) {
  const list = lookAhead(app.state, app.view);
  if (!list.length) return null;
  const looks = { income: ['income', 'gold'], note: ['pin', 'wine'], goal: ['goals', 'teal'] };
  return html`<section class="ahead" aria-label="Looking ahead">${list.map((item) => html`<button type="button" key=${item.kind} class=${looks[item.kind][1]} onClick=${() => { app.setDay(item.date); app.go('calendar'); }}>
    <${Badge} icon=${looks[item.kind][0]} tone=${looks[item.kind][1]} /><span class="grow"><small>${{ income: 'Next income', note: 'Coming up', goal: 'Goal date' }[item.kind]}</small><strong>${item.title}</strong></span>
    <span class="count"><strong>${item.days}</strong><small>${item.days === 1 ? 'day' : 'days'}</small></span></button>`)}</section>`;
}

const Actuals = ({ view }) => html`<dl class="actuals">
  <div><dt>Income</dt><dd><${Amount} value=${view.received} /></dd></div>
  <div><dt>Expenses</dt><dd><${Amount} value=${view.spent} /></dd></div>
  <div><dt>Savings</dt><dd><${Amount} value=${view.protected_savings} /></dd></div>
</dl>`;

const DueRow = ({ app, item }) => html`<li class="row"><${Badge} name=${item.bill.name} />
  <div class="grow"><strong>${item.bill.name}</strong>
    <small class=${item.days < 0 ? 'late' : item.days <= 3 ? 'soon' : ''}>${dueIn(item.days, item.due)}${item.paid > 0 ? `, ${money(item.paid)} already paid` : ''}</small></div>
  <span class="num">${money(item.left)}</span>
  ${item.current ? html`<button type="button" class="small" aria-label=${`Pay ${item.bill.name}`} onClick=${() => app.open('pay', { bill: item.bill })}>Pay</button>` : html`<span class="small-gap" />`}
</li>`;

const amountOf = (t) => `${t.type === 'income' ? '+' : '−'}${money(t.amount)}`;
const TransactionRow = ({ app, t, dated }) => {
  const category = t.bill_due ? 'Bill payment' : t.type === 'income' ? 'Income' : app.state.categories.find((c) => c.id === t.category_id)?.name ?? 'Uncategorized';
  const name = t.note || category;
  return html`<li><button type="button" class="row" onClick=${() => app.open('transaction', { draft: t })}><${Badge} name=${`${name} ${category}`} icon=${t.type === 'income' ? 'income' : undefined} tone=${t.type === 'income' ? 'teal' : undefined} />
    <span class="grow"><strong>${name}</strong><small>${[dated && shortDate(t.date), name !== category && category].filter(Boolean).join(', ') || ' '}</small></span>
    <span class=${`num ${t.type === 'income' ? 'in' : ''}`}>${amountOf(t)}</span><b class="sr">Edit</b></button></li>`;
};

function Insight({ app }) {
  const [item] = suggestions(app.state, app.view);
  if (!item) return null;
  return html`<section class="insight" aria-label="Suggestion"><${Badge} icon="assistant" tone="teal" />
    <div><h2>${item.title}</h2><p>${item.brief}</p></div>
    ${item.action && html`<button type="button" class="small" onClick=${() => doAction(app, item.action)}>${item.action.label}</button>`}
  </section>`;
}

/** A new account sees only what to do next, not a page of zeros. */
function Start({ app }) {
  const todo = [
    ['income', 'gold', 'Add your income', 'Salary, allowance or any other source', () => app.open('income')],
    ['bill', 'wine', 'Add your monthly bills', 'Select them from a list and set each amount', () => app.open('bills')],
    ['goals', 'teal', 'Create a savings goal', 'Emergency fund, travel, education and more', () => app.open('goal')],
    ['pin', 'sky', 'Pin a note to your calendar', 'A plan, a reminder or something to look forward to', () => app.open('note', { note: { date: app.state.today } })],
  ];
  return html`<div class="first"><div class="start"><h2>Get Started</h2>
    <p class="lead">Add a few details and Montra will calculate how much you can safely spend.</p>
    <ol>${todo.map(([icon, tone, title, text, open]) => html`<li key=${title}><button type="button" onClick=${open}><${Badge} icon=${icon} tone=${tone} /><span class="grow"><strong>${title}</strong><small>${text}</small></span><${Icon} name="next" size="18" /></button></li>`)}</ol>
    <div class="buttons"><button type="button" class="primary" onClick=${() => app.guided()}>Start Guided Setup</button></div></div>
    <section class="how" aria-labelledby="how"><h2 id="how">How It Works</h2><p>An example with sample amounts</p>
      <dl><div><dt><i class="has" aria-hidden="true" />Money you have</dt><dd class="num">${money(1000000)}</dd></div>
        <div><dt><i class="bills" aria-hidden="true" />Upcoming bills</dt><dd class="num">−${money(400000)}</dd></div>
        <div><dt><i class="savings" aria-hidden="true" />Savings</dt><dd class="num">−${money(150000)}</dd></div>
        <div class="total"><dt><i class="safe" aria-hidden="true" />Safe to spend</dt><dd class="num">${money(450000)}</dd></div></dl>
      <p>Bills and savings are set aside first, so what is left is yours to use.</p></section></div>`;
}

export function Home({ app }) {
  const { state, view } = app;
  if (!state.transactions.length && !state.bills.length && !state.income.length && !state.goals.length && !state.notes.length && !view.cash) return html`<${Start} app=${app} />`;
  const expected = state.income.filter((s) => s.next_date && s.next_date <= state.today);
  const all = (label, to, tab) => html`<button type="button" class="link" aria-label=${`View all ${label}`} onClick=${() => app.go(to, tab)}>View all</button>`;
  return html`
    <${Summary} app=${app} />
    ${expected.map((s) => html`<div class="notice" key=${s.id}><p>Have you received your <strong>${s.name}</strong>? It was expected ${s.next_date === state.today ? 'today' : `on ${shortDate(s.next_date)}`}.</p>
      <button type="button" class="small" onClick=${() => app.open('receive', { source: s })}>Record Income</button></div>`)}
    <${LookAhead} app=${app} />
    <${WeekStrip} app=${app} />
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
          ${view.goals.length ? html`<ul class="mini goals">${view.goals.slice(0, 3).map((g) => html`<li key=${g.id}><div><span class="with-badge"><${Badge} name=${g.name} />${g.name}</span><span class="num">${money(g.saved)} of ${money(g.target)}</span></div>
            <${Meter} value=${g.saved} max=${g.target} label=${g.name} /></li>`)}</ul>`
            : html`<${Empty} title="No savings goals yet" action=${html`<button type="button" class="small" onClick=${() => app.open('goal')}>Add Goal</button>`} />`}
        <//>
      </div>
    </div>`;
}

// ---------- Budget ----------

function Plan({ app }) {
  const { view } = app;
  const [active, setActive] = useState(null);
  const parts = [
    { id: 'bills', name: 'Bills', value: view.bills_plan, actual: view.bills_paid, word: 'paid' },
    { id: 'spending', name: 'Spending', value: view.everyday_plan, actual: view.everyday_spent, word: 'spent' },
    { id: 'savings', name: 'Savings', value: view.savings_plan, actual: view.savings_plan - view.to_save, word: 'saved' },
  ];
  const planned = parts.reduce((t, x) => t + x.value, 0);
  const actual = parts.reduce((t, x) => t + x.actual, 0);
  const shown = parts.find((x) => x.id === active) ?? { name: 'Total budget', value: planned, actual, word: 'used' };
  return html`
    ${planned + actual > 0 && html`<section class="overview" aria-label="Budget summary">
      <${Donut} parts=${parts} active=${active}><small>${shown.name}</small><strong class="num">${money(shown.value)}</strong><small>${shown.value ? `${Math.round((shown.actual / shown.value) * 100)}% ${shown.word}` : 'No budget'}</small><//>
      <div class="overview-list">${parts.map((x) => html`<button type="button" key=${x.id} aria-pressed=${active === x.id} onClick=${() => setActive(active === x.id ? null : x.id)} onMouseEnter=${() => setActive(x.id)} onMouseLeave=${() => setActive(null)}>
          <span class="line"><i class=${x.id} aria-hidden="true" /><span class="grow">${x.name}</span><span class="num"><strong>${money(x.actual)}</strong> of ${money(x.value)}</span></span>
          <${Meter} value=${x.actual} max=${x.value} label=${`${x.name} ${x.word}`} tone=${x.actual > x.value ? 'over' : x.id} /></button>`)}
        ${view.unplanned < 0 && html`<p class="hint">Category budgets exceed your safe-to-spend amount by ${money(-view.unplanned)}.</p>`}
        ${view.unplanned > 0 && view.everyday_plan > 0 && html`<p class="hint">${money(view.unplanned)} is not assigned to a category.</p>`}</div>
    </section>`}
    <${Section} title="Categories" action=${html`<button type="button" class="link" onClick=${() => app.open('category')}>Add Category</button>`}>
      ${view.categories.length ? html`<ul class="rows">${view.categories.map((c) => html`<li key=${c.id}><button type="button" class="row stack" onClick=${() => app.open('category', { category: app.state.categories.find((x) => x.id === c.id) })}>
          <span class="line"><${Badge} name=${c.name} /><span class="grow">${c.name}</span>${c.cycle_plan ? html`<span class="num">${money(c.spent)} <small>of ${money(c.cycle_plan)}</small></span>` : html`${c.spent > 0 && html`<span class="num">${money(c.spent)}</span>`}<span class="set">Set Budget</span>`}</span>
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
    ${days.map((day) => html`<section class="by-day" key=${day.date}><h2>${longDate(day.date)}${day.date.slice(0, 4) !== state.today.slice(0, 4) ? `, ${day.date.slice(0, 4)}` : ''}</h2>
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
        return html`<li class="row" key=${b.id}><${Badge} name=${b.name} tone=${kind === 'installment' ? 'wine' : undefined} icon=${kind === 'installment' ? 'card' : undefined} />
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
  ${app.state.income.length ? html`<ul class="rows">${app.state.income.map((s) => html`<li class="row" key=${s.id}><${Badge} icon="income" tone="gold" />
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

function GoalCard({ app, g }) {
  const { view, state } = app;
  const [plan, setPlan] = useState(g.plan ?? 0);
  useEffect(() => setPlan(g.plan ?? 0), [g.plan]);
  const goal = state.goals.find((x) => x.id === g.id);
  const percent = Math.min(100, Math.floor((g.saved / g.target) * 100));
  const step = g.left > 1000000 ? 10000 : 5000;
  const max = Math.ceil(Math.min(g.left, Math.max((g.plan ?? 0) * 3, (g.suggested ?? 0) * 2, 500000)) / step) * step;
  const tried = goalProgress(state, { ...goal, plan }, view.cycle);
  const changed = plan !== (g.plan ?? 0);
  const save = () => app.act('Monthly contribution updated', 'PUT', 'plans', { categories: [], goals: [{ id: g.id, plan }] }).catch((error) => app.say(error.message));
  return html`<article>
    <div class="goal-top"><div class="ring" style=${{ '--p': `${percent}%` }} role="img" aria-label=${`${percent}% saved`}><${Badge} name=${g.name} /></div>
      <div class="grow"><h2>${g.name}</h2><p class="goal-figure"><strong><${Amount} value=${g.saved} /></strong> of ${money(g.target)}</p></div>
      <button type="button" class="icon-button" aria-label=${`Edit ${g.name}`} onClick=${() => app.open('goal', { goal })}><${Icon} name="edit" size="18" /></button></div>
    ${g.left === 0 ? html`<p class="reached"><${Icon} name="check" size="20" />Goal reached. Well done!</p>` : html`<div class="plan-slider">
      <label for=${`plan-${g.id}`}><span>Monthly contribution</span><strong class="num">${money(plan)}</strong></label>
      <input id=${`plan-${g.id}`} type="range" min="0" max=${max} step=${step} value=${plan} style=${{ '--at': `${Math.min(100, (plan / max) * 100)}%` }} aria-valuetext=${`${money(plan)} a month${tried.finish ? `, done by ${shortDate(tried.finish, true)}` : ''}`} onChange=${(e) => setPlan(Number(e.target.value))} />
      <p aria-live="polite">${tried.finish ? html`Done by <strong>${shortDate(tried.finish, true)}</strong>${g.deadline ? (tried.late ? html`, <span class="soon">after your ${shortDate(g.deadline, true)} target</span>` : ', on track for your target') : ''}` : 'Slide to see when you would reach this goal.'}</p>
    </div>`}
    <div class="buttons">${changed ? html`<button type="button" class="small primary" onClick=${save}>Save ${money(plan)} Monthly</button><button type="button" class="link" onClick=${() => setPlan(g.plan ?? 0)}>Reset</button>`
      : html`${g.left > 0 && html`<button type="button" class="small primary" onClick=${() => app.open('move', { goal: g, direction: 'in' })}>${g.still_to_save ? `Add ${money(g.still_to_save)}` : 'Add Money'}</button>`}
        ${g.saved > 0 && html`<button type="button" class="link" onClick=${() => app.open('move', { goal: g, direction: 'out' })}>Withdraw</button>`}`}</div>
  </article>`;
}

export function Goals({ app }) {
  const { view } = app;
  const target = view.goals.reduce((t, g) => t + g.target, 0);
  return html`
    <section class="saved"><div><h2>Total Saved</h2><p class="figure"><${Amount} value=${view.protected_savings} /></p>${target > 0 && html`<p>of ${money(target)} across ${view.goals.length} ${view.goals.length === 1 ? 'goal' : 'goals'}</p>`}</div>
      <button type="button" class="gold" onClick=${() => app.open('goal')}><${Icon} name="plus" size="18" />New Goal</button></section>
    ${view.goals.length ? html`<div class="goal-list">${view.goals.map((g) => html`<${GoalCard} key=${g.id} app=${app} g=${g} />`)}</div>`
      : html`<div class="invite"><${Badge} icon="goals" tone="teal" /><h2>What are you saving for?</h2><p>Set a target, then slide to see when you could reach it.</p></div>`}`;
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
