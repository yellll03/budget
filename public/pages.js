// The four main pages, plus profile.
import { html, useEffect, useState } from './react.js';
import { Badge, Empty, Facts, Icon, Meter, Section, Statement, Tabs } from './ui.js';
import { dueIn, fullDate, longDate, money, shortDate } from './format.js';
import { balanceUnknown, cycleEnded } from './checks.js';
import { addDays, dayOfWeek } from './dates.js';
import { amountDue, paidTowards } from './money.js';
import { suggestions } from './assistant.js';
import { Chat, WhatICanUse, doAction } from './chat.js';
import { GOAL_TYPES } from './choices.js';

export const cycleName = { weekly: 'This week', semimonthly: 'This half-month', monthly: 'This month', irregular: 'This period', custom: 'This period' };
const everyName = { weekly: 'Weekly', semimonthly: 'Twice a month', monthly: 'Monthly', irregular: 'Irregular', never: 'One time' };

// ---------- Home ----------

export const wholePeso = (amount) => Math.floor(amount / 100) * 100;

/** What Montra needs before its numbers are complete. The same list drives Get Started and the bar on Home. */
const setupSteps = (app) => {
  const { state } = app;
  return [
    ['coin', 'Add your current balance', 'Balance', 'Cash, bank accounts and e-wallets', !balanceUnknown(state), () => app.open('cash')],
    ['income', 'Add your income', 'Income', 'Salary, allowance or any other source', state.income.length > 0, () => app.open('income')],
    ['bill', 'Add your monthly bills', 'Bills', 'Pick from a list and set each amount', state.bills.length > 0, () => app.open('bills')],
    ['goals', 'Create a savings goal', 'Goal', 'Emergency fund, travel or a gadget', state.goals.length > 0, () => app.open('goal')],
  ];
};

/** Stays until everything is in, or the person hides it. */
function SetupBar({ app }) {
  const steps = setupSteps(app);
  const done = steps.filter(([, , , , ready]) => ready).length;
  if (done === steps.length || app.state.settings.preferences.setup_hidden) return null;
  const hide = () => app.act('Setup list hidden', 'PUT', 'settings', { preferences: { setup_hidden: true } }).catch((error) => app.say(error.message));
  return html`<section class="setup-bar" aria-label="Finish setting up"><div><h2>Finish setting up</h2><p>${done} of ${steps.length} done</p></div>
    <ul>${steps.map(([icon, title, short, , ready, open]) => html`<li key=${short}>${ready ? html`<span class="ready"><${Icon} name="check" size="16" />${short}<span class="sr"> added</span></span>`
      : html`<button type="button" class="small with-icon" aria-label=${title} onClick=${open}><${Icon} name="plus" size="16" />${short}</button>`}</li>`)}</ul>
    <button type="button" class="link" onClick=${hide}>Hide</button></section>`;
}

/** The first thing on Home: how much can be spent, and the three amounts behind it. */
function Wallet({ app }) {
  const { view } = app;
  const short = view.safe < 0;
  if (balanceUnknown(app.state)) {
    return html`<section class="wallet" aria-labelledby="safe"><h2 id="safe">How much do you have right now?</h2>
      <p class="wallet-ask">Tell Montra your current balance and it will show what you can safely spend.</p>
      <button type="button" class="gold" onClick=${() => app.open('cash')}>Add My Balance</button></section>`;
  }
  return html`<section class="wallet" aria-labelledby="safe">
    <div class="wallet-head"><h2 id="safe">${short ? 'You are short by' : 'You can spend'}</h2>
      <button type="button" class="link" onClick=${() => app.open('working')}>How is this calculated?</button></div>
    <p class="figure num">${money(Math.abs(view.safe))}</p>
    <p>${short ? `Bills and savings due by ${shortDate(view.until)} are more than your balance.`
      : view.days === 1 ? 'For today' : `${money(wholePeso(view.per_day))} a day until ${shortDate(view.until)}`}</p>
    <div class="pockets">
      <button type="button" onClick=${() => app.open('cash')}><small>Balance</small><strong class="num">${money(view.cash)}</strong><span class="sr">Update</span></button>
      <button type="button" onClick=${() => app.go('budget', 'bills')}><small>For bills</small><strong class="num">${money(view.reserved)}</strong><span class="sr">View bills</span></button>
      <button type="button" onClick=${() => app.go('goals')}><small>For savings</small><strong class="num">${money(view.to_save)}</strong><span class="sr">View goals</span></button>
    </div>
  </section>`;
}

/** The four things people come here to do. */
function Shortcuts({ app }) {
  const { state, view } = app;
  const open = view.goals.filter((g) => g.left > 0);
  const list = [
    ['plus', 'Add', 'Add transaction', () => app.open('transaction')],
    ['bill', 'Pay Bill', 'Pay a bill', () => (state.bills.some((b) => !b.paid) ? app.open('choose-bill') : app.open('bills'))],
    ['goals', 'Save', 'Save money to a goal', () => (open.length > 1 ? app.open('choose-goal') : open.length ? app.open('move', { goal: open[0], direction: 'in' }) : app.open('goal'))],
    ['bag', 'Can I Buy It?', 'Check a price before buying', () => app.open('afford')],
  ];
  return html`<div class="shortcuts">${list.map(([icon, label, full, run]) => html`<button type="button" key=${label} aria-label=${full === label ? undefined : `${label}: ${full}`} onClick=${run}><i aria-hidden="true"><${Icon} name=${icon} size="24" /></i>${label}</button>`)}</div>`;
}

/** Only what needs doing, most urgent first, each with the button that does it. */
function NextUp({ app }) {
  const { state, view } = app;
  const [tip] = suggestions(state, view);
  const items = [
    ...(cycleEnded(state, view) ? [['calendar', 'Start a new budget cycle', `The last one ended on ${shortDate(view.cycle.end)}`, 'Start', () => app.open('cycle', { renew: true })]] : []),
    ...state.income.filter((s) => s.next_date && s.next_date <= state.today).map((s) => ['income', `Did you receive your ${s.name}?`, `Expected ${s.next_date === state.today ? 'today' : `on ${shortDate(s.next_date)}`}`, 'Record', () => app.open('receive', { source: s })]),
    ...view.due.filter((d) => d.current).slice(0, 3).map((d) => [null, d.bill.name, `${money(d.left)}, ${dueIn(d.days, d.due).replace(/^D/, 'd')}`, 'Pay', () => app.open('pay', { bill: d.bill }), d.days < 0 ? 'late' : d.days <= 3 ? 'soon' : '']),
    ...(tip?.action ? [['assistant', tip.title, 'Suggestion', tip.action.label, () => doAction(app, tip.action)]] : []),
  ].slice(0, 4);
  return html`<${Section} title="Next Up" action=${state.bills.length > 0 && html`<button type="button" class="link" onClick=${() => app.go('budget', 'bills')}>All bills</button>`}>
    ${items.length ? html`<ul class="rows">${items.map(([icon, title, text, label, run, tone]) => html`<li class="row" key=${title}><${Badge} name=${title} icon=${icon ?? undefined} />
      <span class="grow"><strong>${title}</strong><small class=${tone ?? ''}>${text}</small></span><button type="button" class="small" aria-label=${`${label}: ${title}`} onClick=${run}>${label}</button></li>`)}</ul>`
      : html`<${Empty} title=${state.bills.length ? 'You are all caught up. Nothing is due.' : 'Bills to pay and things to do will show here.'} />`}<//>`;
}

const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
/** Everyday spending, bills left out. The current day or week is gold. */
function Spending({ app }) {
  const { state } = app;
  const { today } = state;
  const daily = Array.from({ length: 7 }, (_, i) => { const d = addDays(today, i - 6); return [i === 6 ? 'Today' : DAYS[dayOfWeek(d)], d, d]; });
  const weekly = Array.from({ length: 4 }, (_, i) => { const end = addDays(today, (i - 3) * 7); return [i === 3 ? 'This week' : `${shortDate(addDays(end, -6))}`, addDays(end, -6), end]; });
  const sum = (ranges) => ranges.map(([label, from, to]) => ({ label, total: state.transactions.filter((t) => t.type === 'expense' && !t.bill_due && t.date >= from && t.date <= to).reduce((n, t) => n + t.amount, 0) }));
  const [range, setRange] = useState(() => (sum(daily).filter((x) => x.total).length < 2 && sum(weekly).some((x) => x.total) ? 'weeks' : 'days'));
  const bars = sum(range === 'days' ? daily : weekly);
  const total = bars.reduce((n, x) => n + x.total, 0);
  const top = Math.max(...bars.map((x) => x.total));
  return html`<${Section} title="Spending" action=${html`<${Tabs} label="Period" value=${range} onChange=${setRange} tabs=${[['days', '7 Days'], ['weeks', '4 Weeks']]} />`}>
    ${total ? html`<p class="chart-total"><strong class="num">${money(total)}</strong> spent, bills not included</p>
      <ul class="chart">${bars.map((x, i) => html`<li key=${x.label}><span class="num">${x.total ? money(wholePeso(x.total)) : ''}</span><i class=${i === bars.length - 1 ? 'now' : ''} style=${{ height: `${x.total ? Math.max(3, (x.total / top) * 124) : 0}px` }} /><small>${x.label}<span class="sr">${x.total ? '' : ': nothing spent'}</span></small></li>`)}</ul>`
      : html`<${Empty} title="Nothing spent in this period." />`}<//>`;
}

const amountOf = (t) => `${t.type === 'income' ? '+' : '−'}${money(t.amount)}`;
const TransactionRow = ({ app, t, dated }) => {
  const category = t.bill_due ? 'Bill payment' : t.type === 'income' ? 'Income' : app.state.categories.find((c) => c.id === t.category_id)?.name ?? 'Uncategorized';
  const name = t.note || category;
  return html`<li><button type="button" class="row" onClick=${() => app.open('transaction', { draft: t })}><${Badge} name=${`${name} ${category}`} icon=${t.type === 'income' ? 'income' : undefined} />
    <span class="grow"><strong>${name}</strong><small>${[dated && shortDate(t.date), name !== category && category].filter(Boolean).join(', ') || ' '}</small></span>
    <span class=${`num ${t.type === 'income' ? 'in' : ''}`}>${amountOf(t)}</span><b class="sr">Edit</b></button></li>`;
};

/** Shown to new people, and beside the sign-in form. */
export const EXAMPLE = [['cash', 'Current balance', 1000000], ['bills', 'Upcoming bills', -400000], ['savings', 'Planned savings', -150000], ['safe', 'You can spend', 450000]];

/** A new account sees only what to do next, not a page of zeros. */
function Start({ app }) {
  const [busy, setBusy] = useState(false);
  const explore = async () => {
    setBusy(true);
    try { await app.act('Sample data loaded', 'POST', 'sample'); } catch (error) { app.say(error.message); setBusy(false); }
  };
  return html`<div class="first"><div class="start"><h2>Get Started</h2>
    <p class="lead">Four quick steps, in any order. Montra then shows how much you can safely spend.</p>
    <ol>${setupSteps(app).map(([icon, title, , text, , open]) => html`<li key=${title}><button type="button" onClick=${open}><${Badge} icon=${icon} /><span class="grow"><strong>${title}</strong><small>${text}</small></span><${Icon} name="next" size="18" /></button></li>`)}</ol>
    <div class="buttons"><button type="button" class="primary" onClick=${() => app.guided()}>Start Guided Setup</button>
      <button type="button" disabled=${busy} onClick=${explore}>${busy ? 'Loading…' : 'Explore With Sample Data'}</button></div>
    <p class="hint">Sample data shows a full month. You can clear it any time.</p></div>
    <section class="how" aria-labelledby="how"><h2 id="how">How Montra Works It Out</h2><p>An example with sample amounts</p>
      <${Statement} rows=${EXAMPLE} />
      <p>Bills and savings are set aside first, so what is left is yours to use.</p></section></div>`;
}

/** The two cards below only show where there is room for them. */
function CategoryCard({ app }) {
  const { view } = app;
  const list = view.categories.filter((c) => c.cycle_plan > 0 || c.spent > 0).sort((a, b) => (b.spent / (b.cycle_plan || 1)) - (a.spent / (a.cycle_plan || 1))).slice(0, 5);
  return html`<${Section} title="Budget by Category" class="roomy" action=${html`<button type="button" class="link" onClick=${() => app.go('budget', 'plan')}>Open budget</button>`}>
    ${list.length ? html`<ul class="cats">${list.map((c) => html`<li key=${c.id}><p><span>${c.name}</span><span class="num">${money(c.spent)}${c.cycle_plan > 0 && html` <small>of ${money(c.cycle_plan)}</small>`}</span></p>
      ${c.cycle_plan > 0 && html`<${Meter} value=${c.spent} max=${c.cycle_plan} label=${c.name} tone=${c.left < 0 ? 'over' : ''} />`}</li>`)}</ul>`
      : html`<${Empty} title="Give a category a limit to track it here." action=${html`<button type="button" class="small" onClick=${() => app.go('budget', 'plan')}>Set Budgets</button>`} />`}<//>`;
}
function Recent({ app }) {
  const list = app.state.transactions.slice(0, 4);
  return html`<${Section} title="Recent Transactions" class="roomy" action=${list.length > 0 && html`<button type="button" class="link" onClick=${() => app.go('budget', 'transactions')}>View all</button>`}>
    ${list.length ? html`<ul class="rows">${list.map((t) => html`<${TransactionRow} key=${t.id} app=${app} t=${t} dated />`)}</ul>` : html`<${Empty} title="Nothing recorded yet." />`}<//>`;
}

export function Home({ app }) {
  const { state, view } = app;
  if (!state.transactions.length && !state.bills.length && !state.income.length && !state.goals.length && !state.notes.length && !view.cash) return html`<${Start} app=${app} />`;
  return html`<${SetupBar} app=${app} /><div class="home-grid">
      <div class="home-main"><${Wallet} app=${app} /><${Shortcuts} app=${app} /></div>
      <${NextUp} app=${app} />
      <${Spending} app=${app} />
      <${Section} title="Savings Goals" action=${view.goals.length > 0 && html`<button type="button" class="link" onClick=${() => app.go('goals')}>All goals</button>`}>
        ${view.goals.length ? html`<ul class="goals-mini">${view.goals.slice(0, 3).map((g) => html`<li key=${g.id}><div class="line"><${Badge} name=${g.name} /><span class="grow"><strong>${g.name}</strong><small class="num">${money(g.saved)} of ${money(g.target)}</small></span><b class="num">${Math.min(100, Math.floor((g.saved / g.target) * 100))}%</b></div>
          <${Meter} value=${g.saved} max=${g.target} label=${g.name} tone="gold" /></li>`)}</ul>`
          : html`<${Empty} title="Save for a trip, an emergency or a gadget." action=${html`<button type="button" class="small" onClick=${() => app.open('goal')}>Add Goal</button>`} />`}
      <//>
      <${CategoryCard} app=${app} />
      <${Recent} app=${app} />
    </div>`;
}

// ---------- Budget ----------

function Plan({ app }) {
  const { view } = app;
  const parts = [
    ['Bills', view.bills_plan, view.bills_paid, 'paid', () => app.go('budget', 'bills')],
    ['Everyday spending', view.everyday_plan, view.everyday_spent, 'spent', () => app.go('budget', 'transactions')],
    ['Savings', view.savings_plan, view.savings_plan - view.to_save, 'saved', () => app.go('goals')],
  ].filter(([, plan, actual]) => plan + actual > 0);
  return html`<div class="split plan">
    ${!parts.length && html`<${Section} title="Plan for This Cycle"><${Empty} title="Add your bills or give a category a budget, and your plan for this cycle will show here." action=${html`<div class="buttons"><button type="button" class="small primary" onClick=${() => app.open('bills')}>Add Bills</button><button type="button" class="small" onClick=${() => app.open('income')}>Add Income</button></div>`} /><//>`}
    ${parts.length > 0 && html`<${Section} title="Plan for This Cycle"><ul class="rows">
      ${parts.map(([name, plan, actual, word, open]) => html`<li key=${name}><button type="button" class="row stack" onClick=${open}>
        <span class="line"><span class="grow"><strong>${name}</strong></span><span class="num">${money(actual)} <small>${word}${plan > 0 ? ` of ${money(plan)}` : ''}</small></span></span>
        ${plan > 0 && html`<${Meter} value=${actual} max=${plan} label=${`${name} ${word}`} tone=${actual > plan ? 'over' : ''} />`}
        <small class=${plan > 0 && actual > plan ? 'late' : ''}>${plan <= 0 ? 'No budget set' : actual > plan ? `${money(actual - plan)} over` : actual === plan ? 'Complete' : `${money(plan - actual)} left`}</small></button></li>`)}</ul>
      ${view.unplanned < 0 && view.everyday_plan > 0 && !balanceUnknown(app.state) && html`<p class="hint">Your category budgets are ${money(-view.unplanned)} more than you can safely spend.</p>`}
      ${view.unplanned > 0 && view.everyday_plan > 0 && html`<p class="hint">${money(view.unplanned)} is not assigned to a category.</p>`}<//>`}
    <${Section} title="Categories" class="tiles" action=${html`<button type="button" class="link" onClick=${() => app.open('category')}>Add Category</button>`}>
      ${view.categories.length ? html`<ul class="rows">${view.categories.map((c) => html`<li key=${c.id}><button type="button" class="row stack" onClick=${() => app.open('category', { category: app.state.categories.find((x) => x.id === c.id) })}>
          <span class="line"><${Badge} name=${c.name} /><span class="grow">${c.name}</span>${c.cycle_plan ? html`<span class="num">${money(c.spent)} <small>of ${money(c.cycle_plan)}</small></span>` : html`${c.spent > 0 && html`<span class="num">${money(c.spent)}</span>`}<span class="set">Set Budget</span>`}</span>
          ${c.cycle_plan > 0 && html`<${Meter} value=${c.spent} max=${c.cycle_plan} label=${c.name} tone=${c.left < 0 ? 'over' : ''} />`}
          ${c.cycle_plan > 0 && c.left < 0 && html`<small class="late">${money(-c.left)} over budget</small>`}
          ${c.cycle_plan > 0 && html`<b class="sr">Edit budget</b>`}</button></li>`)}
          ${view.uncategorised > 0 && html`<li class="row"><span class="grow">Uncategorized</span><span class="num">${money(view.uncategorised)}</span></li>`}</ul>`
        : html`<${Empty} title="No categories yet" />`}
    <//>
    <div class="roomy"><${Spending} app=${app} /></div><${TopSpending} app=${app} /></div>`;
}

/** The biggest everyday expenses of this cycle, beside the chart on wide screens. */
function TopSpending({ app }) {
  const { state, view } = app;
  const list = state.transactions.filter((t) => t.type === 'expense' && !t.bill_due && t.date >= view.cycle.start && t.date <= view.cycle.end).sort((a, b) => b.amount - a.amount).slice(0, 4);
  return html`<${Section} title="Biggest Expenses This Cycle" class="roomy">${list.length ? html`<ul class="rows">${list.map((t) => html`<${TransactionRow} key=${t.id} app=${app} t=${t} dated />`)}</ul>`
    : html`<${Empty} title="Your largest everyday expenses will be listed here." />`}<//>`;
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
  const spent = list.filter((t) => t.type === 'expense');
  const total = (items) => items.reduce((n, t) => n + t.amount, 0);
  const byName = new Map();
  for (const t of spent) {
    const name = t.bill_due ? 'Bills' : state.categories.find((c) => c.id === t.category_id)?.name ?? 'Uncategorized';
    byName.set(name, (byName.get(name) ?? 0) + t.amount);
  }
  const groups = [...byName].sort((a, b) => b[1] - a[1]).slice(0, 7);
  const received = total(list.filter((t) => t.type === 'income'));
  if (!state.transactions.length) {
    return html`<div class="blank"><${Badge} icon="coin" /><h2>No transactions yet</h2><p>Record what you spend and receive, and your totals will build up here.</p>
      <button type="button" class="primary" onClick=${() => app.open('transaction')}>Add Your First Transaction</button></div>`;
  }
  return html`<div class="split"><div>
    <div class="filters">
      <label class="search"><span class="sr">Search transactions</span><${Icon} name="search" size="18" /><input type="search" placeholder="Search" value=${text} onChange=${(e) => setText(e.target.value)} /></label>
      <label><span class="sr">Show</span><select value=${filter} onChange=${(e) => setFilter(e.target.value)}>
        <option value="cycle">${cycleName[view.cycle.type]}</option><option value="all">All Dates</option><option value="income">Income</option><option value="bills">Bill Payments</option>
        ${state.categories.map((c) => html`<option key=${c.id} value=${`c${c.id}`}>${c.name}</option>`)}</select></label>
    </div>
    ${days.length > 0 && html`<div class="tx-list">${days.map((day) => html`<section class="by-day" key=${day.date}><h2>${longDate(day.date)}${day.date.slice(0, 4) !== state.today.slice(0, 4) ? `, ${day.date.slice(0, 4)}` : ''}</h2>
      <ul class="rows">${day.items.map((t) => html`<${TransactionRow} key=${t.id} app=${app} t=${t} />`)}</ul></section>`)}</div>`}
    ${list.length > limit && html`<button type="button" onClick=${() => setLimit(limit + 100)}>Show More</button>`}
    ${!list.length && html`<${Empty} title="No matching transactions" />`}</div>
    ${list.length > 0 && html`<aside><${Section} title="Totals"><${Facts} facts=${[['Money in', money(received)], ['Money out', money(total(spent))], [received >= total(spent) ? 'Left over' : 'Overspent', money(Math.abs(received - total(spent)))]]} /><//>
      ${groups.length > 0 && html`<${Section} title="Where It Went"><ul class="cats">${groups.map(([name, amount]) => html`<li key=${name}><p><span>${name}</span><span class="num">${money(amount)}</span></p><${Meter} value=${amount} max=${total(spent)} label=${name} /></li>`)}</ul><//>`}</aside>`}</div>`;
}

function Bills({ app }) {
  const { state, view } = app;
  const groups = [['bill', 'Bills'], ['subscription', 'Subscriptions'], ['installment', 'Installments']];
  const open = state.bills.filter((b) => !b.paid);
  const done = state.bills.filter((b) => b.paid);
  if (!state.bills.length) {
    return html`<div class="blank"><${Badge} icon="bill" /><h2>No bills yet</h2><p>Add rent, utilities and subscriptions, and Montra will set the money aside before you spend it.</p>
      <button type="button" class="primary" onClick=${() => app.open('bills')}>Add Your First Bills</button></div>`;
  }
  const monthly = open.filter((b) => b.repeats !== 'never').reduce((n, b) => n + (b.repeats === 'weekly' ? Math.round((b.amount * 52) / 1200) * 100 : amountDue(b)), 0);
  const late = view.due.filter((d) => d.days < 0);
  return html`<div class="split bills"><div class="groups">
    ${groups.map(([kind, title]) => {
      const list = open.filter((b) => b.kind === kind);
      return list.length > 0 && html`<${Section} key=${kind} title=${title}><ul class="rows">${list.map((b) => {
        const paid = paidTowards(state, b);
        const amount = amountDue(b);
        const due = view.due.find((d) => d.bill.id === b.id && d.current);
        const settled = !due && b.payments_made > 0;
        return html`<li class="row" key=${b.id}><${Badge} name=${b.name} icon=${kind === 'installment' ? 'card' : undefined} />
          <button type="button" class="plain grow" onClick=${() => app.open('bill', { bill: b })}><strong>${b.name}</strong><b class="sr">Edit</b>
            <small class=${due?.days < 0 ? 'late' : due?.days <= 3 ? 'soon' : ''}>${settled ? `Paid. Next due ${shortDate(b.due_date)}` : due ? dueIn(due.days, due.due) : `Due ${fullDate(b.due_date)}`}${paid > 0 ? `, ${money(paid)} paid so far` : ''}</small>
            ${(kind === 'installment' || b.repeats !== 'monthly') && html`<small>${kind === 'installment' ? `Payment ${b.payments_made + 1} of ${b.payments}` : everyName[b.repeats]}</small>`}</button>
          <span class="num">${money(amount - paid)}</span>
          <button type="button" class="small" aria-label=${`${settled ? 'Pay Early' : 'Pay'} ${b.name}`} onClick=${() => app.open('pay', { bill: b })}>${settled ? 'Pay Early' : 'Pay'}</button></li>`;
      })}</ul><//>`;
    })}
    ${done.length > 0 && html`<details><summary>Completed (${done.length})</summary><ul class="rows">${done.map((b) => html`<li key=${b.id}><button type="button" class="row" onClick=${() => app.open('bill', { bill: b })}><span class="grow"><strong>${b.name}</strong><small>Fully paid</small></span><span class="num">${money(b.total ?? b.amount)}</span></button></li>`)}</ul></details>`}</div>
    ${html`<aside><${Section} title="Summary"><${Facts} facts=${[[`Due by ${shortDate(view.until)}`, money(view.reserved)], ['Paid this cycle', money(view.bills_paid)], ['Usual monthly total', money(monthly)], ...(late.length ? [['Overdue', money(late.reduce((n, d) => n + d.left, 0))]] : [])]} /><//></aside>`}</div>`;
}

function Income({ app }) {
  const { state, view } = app;
  const received = state.transactions.filter((t) => t.type === 'income');
  return html`<div class="split even">
    <${Section} title="Income Sources">${state.income.length ? html`<ul class="rows">${state.income.map((s) => html`<li class="row" key=${s.id}><${Badge} icon="income" />
      <button type="button" class="plain grow" onClick=${() => app.open('income', { source: s })}><strong>${s.name}</strong><b class="sr">Edit</b>
        <small>${s.next_date ? `${everyName[s.repeats]}, next on ${shortDate(s.next_date)}` : everyName[s.repeats]}</small></button>
      <span class="num">${money(s.amount)}</span><button type="button" class="small" aria-label=${`Record ${s.name}`} onClick=${() => app.open('receive', { source: s })}>Record</button></li>`)}</ul>`
    : html`<${Empty} title="Add your salary, allowance or any other source." action=${html`<button type="button" class="small" onClick=${() => app.open('income')}>Add Income Source</button>`} />`}<//>
    <${Section} title="Received"><p class="chart-total"><strong class="num">${money(view.received)}</strong> ${cycleName[view.cycle.type].toLowerCase()}</p>
      ${received.length ? html`<ul class="rows">${received.slice(0, 8).map((t) => html`<${TransactionRow} key=${t.id} app=${app} t=${t} dated />`)}</ul>` : html`<${Empty} title="Income you record will be listed here." />`}<//></div>`;
}

export function Budget({ app }) {
  const tab = app.tab ?? 'plan';
  // An empty page already has its own button, so the toolbar doesn't repeat it.
  const add = { bills: app.state.bills.length > 0 && ['Add Bills', 'bills'], income: app.state.income.length > 0 && ['Add Income Source', 'income'] }[tab];
  const Page = { plan: Plan, transactions: Transactions, bills: Bills, income: Income }[tab];
  return html`
    <div class=${`toolbar`}><${Tabs} label="Budget sections" value=${tab} onChange=${(next) => app.go('budget', next)}
        tabs=${[['plan', 'Overview'], ['transactions', 'Transactions'], ['bills', 'Bills'], ['income', 'Income']]} />
      ${add ? html`<button type="button" class="small with-icon" onClick=${() => app.open(add[1])}><${Icon} name="plus" size="16" />${add[0]}</button>`
        : tab === 'plan' && html`<button type="button" class="small" onClick=${() => app.open('cycle')}>Change Cycle</button>`}</div>
    <div class="page-width"><${Page} app=${app} /></div>`;
}

// ---------- Goals ----------

const GOAL_ICONS = { Gadget: 'phone', Home: 'house', Vehicle: 'car', 'Special Occasion': 'gift', 'Health and Medical': 'heart' };

function GoalCard({ app, g }) {
  const goal = app.state.goals.find((x) => x.id === g.id);
  const percent = Math.min(100, Math.floor((g.saved / g.target) * 100));
  return html`<article>
    <div class="goal-top"><${Badge} name=${g.name} /><h2 class="grow">${g.name}</h2>
      <button type="button" class="icon-button" aria-label=${`Edit ${g.name}`} onClick=${() => app.open('goal', { goal })}><${Icon} name="edit" size="18" /></button></div>
    <div class="goal-figure"><p><strong class="num">${money(g.saved)}</strong> of ${money(g.target)}</p><span class="num">${percent}%</span></div>
    <${Meter} value=${g.saved} max=${g.target} label=${g.name} tone="gold" />
    ${g.left === 0 ? html`<p class="reached"><${Icon} name="check" size="18" />Goal reached</p>` : html`<p class="goal-plan">${g.plan
      ? html`${money(g.plan)} a month reaches it in <strong>${shortDate(g.finish, true)}</strong>${g.deadline ? (g.late ? html`, <span class="soon">after your ${shortDate(g.deadline, true)} target</span>` : ', in time for your target') : ''}.`
      : html`${g.suggested ? `Save ${money(g.suggested)} a month to reach it by ${shortDate(g.deadline, true)}.` : 'No monthly contribution yet.'} <button type="button" class="link" onClick=${() => app.open('goal', { goal })}>Set Contribution</button>`}</p>`}
    <div class="buttons">${g.left > 0 && html`<button type="button" class="small primary" onClick=${() => app.open('move', { goal: g, direction: 'in' })}>Add Money</button>`}
      ${g.saved > 0 && html`<button type="button" class="small" onClick=${() => app.open('move', { goal: g, direction: 'out' })}>Withdraw</button>`}</div>
  </article>`;
}

export function Goals({ app }) {
  const { view } = app;
  const moves = app.state.moves.slice(0, 6);
  const nameOf = (m) => view.goals.find((g) => g.id === m.goal_id)?.name ?? 'Goal';
  const target = view.goals.reduce((t, g) => t + g.target, 0);
  return html`<div class="goals-page">
    <section class="saved"><div><h2>Total Saved</h2><p class="figure"><span class="num">${money(view.protected_savings)}</span></p>${target > 0 && html`<p>of ${money(target)} across ${view.goals.length} ${view.goals.length === 1 ? 'goal' : 'goals'}</p>`}</div>
      <button type="button" class="primary with-icon" onClick=${() => app.open('goal')}><${Icon} name="plus" size="18" />New Goal</button></section>
    ${view.goals.length ? html`<div class="goal-list">${view.goals.map((g) => html`<${GoalCard} key=${g.id} app=${app} g=${g} />`)}</div>`
      : html`<div class="starters"><h2>What are you saving for?</h2><p>Pick one to start. You can name it anything you like.</p>
        <ul>${GOAL_TYPES.slice(0, 8).map((type) => html`<li key=${type}><button type="button" onClick=${() => app.open('goal', { goal: { picked: type } })}><${Badge} name=${type} icon=${GOAL_ICONS[type]} />${type}</button></li>`)}</ul></div>`}
    ${moves.length > 0 && html`<${Section} title="Savings Activity" class="activity"><ul class="rows">${moves.map((m) => html`<li class="row" key=${m.id}><${Badge} name=${nameOf(m)} /><span class="grow"><strong>${nameOf(m)}</strong><small>${m.amount > 0 ? 'Added' : 'Withdrawn'}, ${fullDate(m.date)}</small></span><span class=${`num ${m.amount > 0 ? 'in' : ''}`}>${m.amount > 0 ? '+' : '−'}${money(Math.abs(m.amount))}</span></li>`)}</ul><//>`}</div>`;
}

// ---------- Assistant ----------

export const Assistant = ({ app }) => html`<div class="assistant-page"><${Chat} app=${app} /><aside><${WhatICanUse} app=${app} /></aside></div>`;

// ---------- Profile ----------

export function Profile({ app }) {
  const { state, session } = app;
  const { settings } = state;
  const cycles = { monthly: `Monthly, from day ${settings.cycle_day}`, semimonthly: 'Twice a month', weekly: 'Weekly', irregular: 'Irregular income', custom: 'Custom dates' };
  const setting = (label, value, action, onClick) => html`<li class="row"><span class="grow"><strong>${label}</strong><small>${value}</small></span><button type="button" class=${`link ${['Delete', 'Clear'].includes(action) ? 'danger-text' : ''}`} aria-label=${`${action} ${label.toLowerCase()}`} onClick=${onClick}>${action}</button></li>`;
  return html`<div class="page-width"><div class="thirds">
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
    </ul><button type="button" class="sign-out" onClick=${app.signOut}>Sign Out</button><//></div></div>`;
}
