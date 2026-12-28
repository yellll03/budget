// The four main pages, plus profile.
import { html, useEffect, useState } from './react.js';
import { Badge, Empty, Facts, Icon, Meter, Pockets, Section, ShareBar, ShowFew, Statement, Tabs, Tag } from './ui.js';
import { dueIn, fullDate, longDate, money, shortDate } from './format.js';
import { balanceUnknown, cycleEnded, nearLimit } from './checks.js';
import { addDays, dayOfWeek, daysBetween, readDays } from './dates.js';
import { amountDue, balanceDays, budgetMood, paidTowards, spendingPace, waitsForPay } from './money.js';
import { Chat, ForYou, WhatICanUse } from './chat.js';
import { NetSavings, Switch, accountName } from './accounts-page.js';
import { GOAL_TYPES } from './choices.js';
import { CURRENCY } from './account.js';
import { payDaysText } from './choices.js';
import { ANSWERS, autoPlan, mainIncome } from './autoplan.js';
import { EAGER } from './autoplan-sheet.js';
import { paysToCheck } from './notices.js';
import { reminderStatus, turnOff, turnOn } from './reminders.js';
import { dropCoin } from './jar.js';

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

const MOODS = { tight: 'Tight', short: 'Short' };

/** The first thing on Home: what can be spent, and the three amounts it comes from. The status only speaks up when something is wrong. */
function Hero({ app }) {
  const { state, view } = app;
  if (balanceUnknown(state)) {
    return html`<section class="spend" aria-labelledby="safe"><h2 id="safe">How much do you have right now?</h2>
      <p class="hero-ask">Tell Montra your current balance and it will show what you can safely spend.</p>
      <button type="button" class="invert" onClick=${() => app.open('cash')}>Add My Balance</button></section>`;
  }
  const short = view.safe < 0;
  const tone = budgetMood(view);
  const { out } = balanceDays(state, view);
  const label = app.covered ? 'Show amounts' : 'Hide amounts';
  const from = [['Balance', view.cash, 'View accounts', () => app.go('accounts')], ['For bills', view.reserved + view.carry, 'View bills', () => app.go('budget', 'bills')], ['For savings', view.to_save, 'View goals', () => app.go('goals')],
    ...(view.owed > 0 ? [['For cards', view.owed, 'View credit cards', () => app.go('accounts')]] : [])];
  return html`<section class="spend" aria-labelledby="safe">
    <div class="spend-head"><h2 id="safe">${short ? 'You are short by' : 'You can spend'}</h2>
      <button type="button" class="icon-button cover" aria-label=${label} title=${label} onClick=${app.toggleAmounts}><${Icon} name=${app.covered ? 'eye-off' : 'eye'} size="20" /></button>
      <button type="button" class="link" onClick=${() => app.open('working')}>See how<span class="sr"> this is calculated</span></button></div>
    <p class="hero-figure num">${money(Math.abs(view.safe))}</p>
    <p class="spend-line">${tone !== 'track' && html`<${Tag} tone=${tone} text=${MOODS[tone]} />`}<span>${short ? `Your money runs out ${out ? `on ${shortDate(out)}` : `before ${shortDate(view.until)}`}`
      : view.days === 1 ? 'For today' : `${money(wholePeso(view.per_day))} a day until ${shortDate(view.until)}`}</span></p>
    <div class="spend-from">${from.map(([name, amount, hint, open]) => html`<button type="button" key=${name} onClick=${open}><small>${name}</small><strong class="num">${money(amount)}</strong><span class="sr">${hint}</span></button>`)}</div>
  </section>`;
}

/** The four things people come here to do. */
function Shortcuts({ app }) {
  const { state, view } = app;
  const open = view.goals.filter((g) => g.left > 0);
  const list = [
    ['plus', 'Add', 'Add transaction', () => app.open('transaction')],
    ['bill', 'Pay Bill', 'Pay a bill', () => (state.bills.some((b) => !b.paid) ? app.open('choose-bill') : app.open('bills'))],
    ['goals', 'Set Aside', 'Money for a goal', () => (open.length > 1 ? app.open('choose-goal') : open.length ? app.open('move', { goal: open[0], direction: 'in' }) : app.open('goal'))],
    ['bag', 'Can I Buy It?', 'Check a price before buying', () => app.open('afford')],
  ];
  return html`<div class="shortcuts">${list.map(([icon, label, full, run]) => html`<button type="button" key=${label} aria-label=${full === label ? undefined : `${label}: ${full}`} onClick=${run}><${Icon} name=${icon} size="20" />${label}</button>`)}</div>`;
}

/** Only what needs doing, most urgent first, each with the button that does it. */
function NextUp({ app }) {
  const { state, view } = app;
  const items = [
    ...paysToCheck(state).map((entry) => ['income', `Your ${entry.note} came in`, `${money(entry.amount)} added ${entry.date === state.today ? 'today' : `on ${shortDate(entry.date)}`}`, 'Check', () => app.open('pay-came', { entry })]),
    ...(mainIncome(state) && !state.settings.preferences.autoplan && !view.everyday_plan ? [['budget', 'Plan your next payday', 'Montra can split it for you', 'Start', () => app.open('autoplan')]] : []),
    ...(cycleEnded(state, view) ? [['calendar', 'Start a new budget cycle', `The last one ended on ${shortDate(view.cycle.end)}`, 'Start', () => app.open('cycle', { renew: true })]] : []),
    ...state.income.filter((s) => s.next_date && s.next_date <= state.today).map((s) => ['income', `Did you receive your ${s.name}?`, `Expected ${s.next_date === state.today ? 'today' : `on ${shortDate(s.next_date)}`}`, 'Record', () => app.open('receive', { source: s })]),
    ...view.accounts.filter((a) => a.due && a.counted).map((a) => ({ a, days: daysBetween(state.today, a.due) })).filter(({ days }) => days <= 7)
      .map(({ a, days }) => ['card', a.name, `${money(a.owed)}, ${dueIn(days, a.due).replace(/^D/, 'd')}`, 'Pay', () => app.open('transfer', { to: a.id }), days <= 3 ? 'soon' : '']),
    ...view.due.filter((d) => d.current).slice(0, 3).map((d) => [null, d.bill.name, `${money(d.left)}, ${dueIn(d.days, d.due).replace(/^D/, 'd')}`, 'Pay', () => app.open('pay', { bill: d.bill }), d.days < 0 ? 'late' : d.days <= 3 ? 'soon' : '']),
  ].slice(0, view.jar && !view.jar.done ? 2 : 3);
  // Saving is half of the plan, so it keeps a place beside the bills until this cycle's share is set aside.
  const toSave = view.safe >= 0 && view.goals.find((g) => g.still_to_save > 0);
  if (toSave && items.length > 2) items.pop();
  const waiting = view.goals.filter((g) => g.still_to_save > 0).length;
  if (toSave) items.push(waiting > 1 ? ['goals', 'Savings', `${money(view.to_save)} for ${waiting} goals`, 'Set Aside', () => app.open('set-aside')]
    : [null, toSave.name, `${money(toSave.still_to_save)} this cycle`, 'Set Aside', () => app.open('move', { goal: toSave, direction: 'in' })]);
  if (view.jar && !view.jar.done) items.push(['jar', 'Savings Jar', `${money(view.jar.jar_amount)} for ${view.jar.jar_every === 'week' ? 'this week' : 'today'}`, 'Drop', () => dropCoin(app)]);
  return html`<${Section} title="Next Up" class="next" action=${state.bills.length > 0 && html`<button type="button" class="link" onClick=${() => app.go('budget', 'bills')}>All bills</button>`}>
    ${items.length ? html`<ul class="rows">${items.map(([icon, title, text, label, run, tone]) => html`<li class="row" key=${title}><${Badge} name=${title} icon=${icon ?? undefined} />
      <span class="grow"><strong>${title}</strong><small class=${tone ?? ''}>${text}</small></span><button type="button" class="small" aria-label=${`${label}: ${title}`} onClick=${run}>${label}</button></li>`)}</ul>`
      : html`<${Empty} title=${state.bills.length ? 'You are all caught up. Nothing is due.' : 'Bills to pay and things to do will show here.'} />`}<//>`;
}

const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
/** Everyday spending, bills left out. The current day or week is the darkest. */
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
  return html`<${Section} title="Spending" class="spending" action=${html`<${Tabs} label="Period" value=${range} onChange=${setRange} tabs=${[['days', '7 Days'], ['weeks', '4 Weeks']]} />`}>
    ${total ? html`<p class="chart-total"><strong class="num">${money(total)}</strong> spent, bills not included</p>
      <ul class="chart">${bars.map((x, i) => html`<li key=${x.label}><span class="num">${x.total ? money(wholePeso(x.total)) : ''}</span><i class=${i === bars.length - 1 ? 'now' : ''} style=${{ height: `${x.total ? Math.max(3, (x.total / top) * 108) : 0}px` }} /><small>${x.label}<span class="sr">${x.total ? '' : ': nothing spent'}</span></small></li>`)}</ul>`
      : html`<${Empty} title="Nothing spent in this period." />`}<//>`;
}

const amountOf = (t) => `${t.type === 'income' ? '+' : '−'}${money(t.amount)}`;
const TransactionRow = ({ app, t, dated }) => {
  const category = t.bill_due ? 'Bill payment' : t.type === 'income' ? 'Income' : app.state.categories.find((c) => c.id === t.category_id)?.name ?? 'Uncategorized';
  const name = t.note || category;
  const account = accountName(app.state, t.account_id);
  return html`<li><button type="button" class="row" onClick=${() => app.open('transaction', { draft: t })}><${Badge} name=${`${name} ${category}`} icon=${t.type === 'income' ? 'income' : undefined} />
    <span class="grow"><strong>${name}</strong><small>${[dated && shortDate(t.date), name !== category && category, account].filter(Boolean).join(', ') || ' '}</small></span>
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

/** Nothing recorded yet, so Home shows the first steps in place of the numbers. */
const isNew = ({ state, view }) => !view.cash && ['transactions', 'bills', 'income', 'goals', 'notes', 'accounts'].every((list) => !state[list].length);

export function Home({ app }) {
  const { state, view } = app;
  if (isNew(app)) return html`<${Start} app=${app} />`;
  return html`<div class="home"><${Hero} app=${app} /><${Shortcuts} app=${app} /><${SetupBar} app=${app} /><${NextUp} app=${app} />
      ${!balanceUnknown(state) && html`<${NetSavings} app=${app} />`}
      <${Spending} app=${app} />
      <${Section} title="Goals" class="goals" action=${view.goals.length > 0 && html`<button type="button" class="link" onClick=${() => app.go('goals')}>All goals</button>`}>
        ${view.goals.length ? html`<ul class="goals-mini">${[...view.goals].sort(goalOrder).slice(0, 2).map((g) => html`<li key=${g.id}><div class="line"><${Badge} name=${g.name} /><span class="grow"><strong>${g.name}</strong><small class="num">${money(g.saved)} of ${money(g.target)}</small></span><b class="num">${Math.min(100, Math.floor((g.saved / g.target) * 100))}%</b></div>
          <${Meter} value=${g.saved} max=${g.target} label=${g.name} /></li>`)}</ul>`
          : html`<${Empty} title="Save for a trip, an emergency or a gadget." action=${html`<button type="button" class="small" onClick=${() => app.open('goal')}>Add Goal</button>`} />`}
      <//>
    </div>`;
}

// ---------- Budget ----------

/** The automatic budget in one line: what it does, or an offer to turn it on. */
function AutoBar({ app }) {
  const { autoplan } = app.state.settings.preferences;
  const main = mainIncome(app.state);
  if (!main) return null;
  const plan = autoplan?.on ? autoPlan(app.state, app.view, autoplan) : null;
  const wrong = plan?.problem ? `Paused. ${plan.problem}` : plan?.done && plan.goals.some((g) => g.id == null) ? 'All your goals are reached. Update this to keep saving.' : '';
  return html`<section class="auto-bar" aria-label="Automatic budget"><${Badge} icon="calendar" />
    <p class="grow"><strong>${autoplan?.on ? `Automatic budget: ${EAGER[autoplan.eager][0]}` : 'Let Montra plan each payday'}</strong>
      <small class=${wrong ? 'soon' : ''}>${wrong || (autoplan?.on ? `Saves up to ${Math.round(ANSWERS.eager[autoplan.eager] * 100)}% after bills. Refreshed every payday.` : 'Bills first, then savings, then money for your lifestyle.')}</small></p>
    <button type="button" class=${autoplan?.on ? 'small' : 'small primary'} onClick=${() => app.open('autoplan')}>${autoplan?.on ? 'Change' : 'Plan It for Me'}</button></section>`;
}

/** How often the budget starts again, in words. */
function cycleName(settings) {
  const pair = readDays(settings.pay_days, 2);
  return { monthly: `Monthly, from day ${readDays(settings.pay_days, 1)?.[0] ?? settings.cycle_day}`, semimonthly: pair ? `Twice a month, from ${pair.map((d) => (d === 31 ? 'the last day' : d)).join(' and ')}` : 'Twice a month', weekly: 'Weekly', irregular: 'Irregular income', custom: 'Custom dates' }[settings.cycle_type];
}

/** The plan first, across the whole page: how the money is split between bills, spending and savings. Then the detail. */
function Plan({ app }) {
  const { view } = app;
  const pace = spendingPace(view, app.state.today);
  const left = (plan, actual) => (actual > plan ? html`<b class="late">${money(actual - plan)} over</b>` : actual === plan ? 'Complete' : `${money(plan - actual)} left`);
  const parts = [
    ['Bills', 'brand', view.bills_plan, left(view.bills_plan, view.bills_paid), () => app.go('budget', 'bills')],
    ['Everyday', 'gold', view.everyday_plan, html`${left(view.everyday_plan, view.everyday_spent)}${pace?.mood === 'tight' && html`, <b class="soon">spending fast</b>`}`, () => app.go('budget', 'transactions')],
    ['Savings', 'savings', view.savings_plan, left(view.savings_plan, view.savings_plan - view.to_save), () => app.go('goals')],
  ].filter(([, , plan]) => plan > 0);
  const known = !balanceUnknown(app.state) && view.everyday_plan > 0;
  const total = parts.reduce((n, [, , plan]) => n + plan, 0);
  const cycle = html`<p class="cycle-line"><span>${cycleName(app.state.settings)}</span><button type="button" class="link" onClick=${() => app.open('cycle')}>Change Cycle</button></p>`;
  const edit = (c) => () => app.open('category', { category: app.state.categories.find((x) => x.id === c.id) });
  const planned = view.categories.filter((c) => c.cycle_plan > 0).sort((a, b) => b.spent / b.cycle_plan - a.spent / a.cycle_plan);
  const open = view.categories.filter((c) => !(c.cycle_plan > 0));
  return html`<div class="plan-tab"><div class="plan-top">
    ${!parts.length ? html`<${Section} title="Plan for This Cycle"><p class="hint">Add your bills or give a category a budget, and your plan will show here.</p><div class="buttons"><button type="button" class="small invert" onClick=${() => app.open('bills')}>Add Bills</button><button type="button" class="small" onClick=${() => app.open('income')}>Add Income</button></div>${cycle}<//>`
      : html`<${Section} title=${`Where Your ${money(total)} Goes`} class="allocation" action=${known && view.unplanned === 0 && html`<span class="ready"><${Icon} name="check" size="18" />Fully planned</span>`}>
        <${ShareBar} parts=${parts.map(([, tone, plan]) => [tone, plan])} />
        <div class="under-bar" style=${{ '--shares': parts.map(([, , plan]) => `minmax(min-content, ${plan}fr)`).join(' ') }}><${Pockets} parts=${parts.map(([name, tone, plan, note, go]) => [name, tone, money(plan), note, go])} /></div>
        ${waitsForPay(app.state) ? html`<p class="hint">Your new budget starts with your next payday, on ${shortDate(app.state.settings.preferences.autoplan.from)}.</p>` : known && view.unplanned < 0 && html`<p class="hint">Your category budgets are ${money(-view.unplanned)} more than you can safely spend.</p>`}
        ${!waitsForPay(app.state) && known && view.unplanned > 0 && html`<p class="hint">${money(view.unplanned)} is not assigned to a category.</p>`}${cycle}<//>`}
    <${AutoBar} app=${app} /></div>
    <div class="budget-tab"><div>
      <${Section} title="Categories" action=${html`<button type="button" class="link" onClick=${() => app.open('category')}>Add Category</button>`}>
        ${planned.length > 0 && html`<${ShowFew} list=${planned} first=${Math.max(6, planned.filter((c) => c.left < 0).length)} noun="Categories">${(shown) => html`<ul class="envelopes">${shown.map((c) => html`<li key=${c.id}><button type="button" onClick=${edit(c)}>
          <span class="line"><strong>${c.name}</strong><strong class=${`num ${c.left < 0 ? 'late' : ''}`}>${money(Math.abs(c.left))} ${c.left < 0 ? 'over' : 'left'}</strong></span>
          <${Meter} value=${c.spent} max=${c.cycle_plan} label=${c.name} tone=${c.left < 0 ? 'over' : nearLimit(c.spent, c.cycle_plan) ? 'near' : ''} />
          <span class="line"><small>of ${money(c.cycle_plan)}</small>${nearLimit(c.spent, c.cycle_plan) && html`<small class="soon">${c.left ? 'Almost used' : 'Fully used'}</small>`}</span><b class="sr">Edit budget</b></button></li>`)}</ul>`}<//>`}
        ${open.length > 0 && html`<div class="no-budget"><p>${planned.length ? 'No budget yet' : 'Choose a category and decide how much it gets each cycle.'}</p><ul>${open.map((c) => html`<li key=${c.id}><button type="button" class="small with-icon" onClick=${edit(c)}><${Icon} name="plus" size="16" /><b class="sr">Set a budget for</b>${c.name}${c.spent > 0 && html`<span class="num">${money(c.spent)} spent</span>`}</button></li>`)}</ul></div>`}
        ${view.uncategorised > 0 && html`<p class="no-category"><span>Spent without a category</span><strong class="num">${money(view.uncategorised)}</strong></p>`}
        ${!view.categories.length && html`<${Empty} title="No categories yet" />`}<//>
    </div><aside><${Spending} app=${app} /></aside></div></div>`;
}

function Transactions({ app }) {
  const { state, view } = app;
  const [text, setText] = useState('');
  // A category or account that has since been deleted can't stay chosen.
  const exists = [...state.categories.map((c) => `c${c.id}`), ...state.accounts.map((a) => `a${a.id}`), 'cycle', 'all', 'income', 'bills'].includes(app.shown);
  const [filter, setFilter] = [exists ? app.shown : 'cycle', app.setShown];
  const [limit, setLimit] = useState(25);
  const search = text.trim().toLowerCase();
  const list = state.transactions.filter((t) => {
    if (filter === 'cycle' && (t.date < view.cycle.start || t.date > view.cycle.end)) return false;
    if (filter === 'income' && t.type !== 'income') return false;
    if (filter === 'bills' && !t.bill_due) return false;
    if (filter.startsWith('a') && filter !== 'all' && String(t.account_id) !== filter.slice(1)) return false;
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
  const ranked = [...byName].sort((a, b) => b[1] - a[1]);
  const groups = ranked.length > 7 ? [...ranked.slice(0, 6), ['Everything else', ranked.slice(6).reduce((n, [, amount]) => n + amount, 0)]] : ranked;
  const received = total(list.filter((t) => t.type === 'income'));
  if (!state.transactions.length) {
    return html`<div class="blank"><${Badge} icon="coin" /><h2>No transactions yet</h2><p>Record what you spend and receive, and your totals will build up here.</p>
      <button type="button" class="invert" onClick=${() => app.open('transaction')}>Add Your First Transaction</button></div>`;
  }
  const out = total(spent);
  return html`<div class="budget-tab"><div>
    <div class="filters">
      <label class="search"><span class="sr">Search transactions</span><${Icon} name="search" size="18" /><input type="search" placeholder="Search" value=${text} onChange=${(e) => setText(e.target.value)} /></label>
      <label><span class="sr">Show</span><select value=${filter} onChange=${(e) => setFilter(e.target.value)}>
        <option value="cycle">This Cycle</option><option value="all">All Dates</option><option value="income">Income</option><option value="bills">Bill Payments</option>
        ${state.accounts.some((a) => a.use !== 'savings') && html`<optgroup label="Accounts">${state.accounts.filter((a) => a.use !== 'savings').map((a) => html`<option key=${a.id} value=${`a${a.id}`}>${a.name}</option>`)}</optgroup>`}
        <optgroup label="Categories">${state.categories.map((c) => html`<option key=${c.id} value=${`c${c.id}`}>${c.name}</option>`)}</optgroup></select></label>
    </div>
    ${days.length > 0 && html`<div class="tx-list">${days.map((day) => html`<section class="by-day" key=${day.date}><h2>${longDate(day.date)}${day.date.slice(0, 4) !== state.today.slice(0, 4) ? `, ${day.date.slice(0, 4)}` : ''}</h2>
      <ul class="rows">${day.items.map((t) => html`<${TransactionRow} key=${t.id} app=${app} t=${t} />`)}</ul></section>`)}</div>`}
    ${list.length > limit && html`<button type="button" class="show-more" onClick=${() => setLimit(limit + 50)}>Show ${Math.min(50, list.length - limit)} More</button>`}
    ${!list.length && html`<${Empty} title="No matching transactions" />`}</div>
    <aside><${Section} title="Totals"><${Facts} facts=${[['Money in', money(received)], ['Money out', money(out)], [received >= out ? 'Left over' : 'Overspent', money(Math.abs(received - out))]]} /><//>
      ${groups.length > 0 && html`<${Section} title="Where It Went"><ul class="cats">${groups.map(([name, amount]) => html`<li key=${name}><p><span>${name}</span><span class="num">${money(amount)}</span></p><${Meter} value=${amount} max=${total(spent)} label=${name} /></li>`)}</ul><//>`}</aside></div>`;
}

function Bills({ app }) {
  const { state, view } = app;
  const groups = [['bill', 'Bills'], ['subscription', 'Subscriptions'], ['installment', 'Installments']];
  const open = state.bills.filter((b) => !b.paid);
  const done = state.bills.filter((b) => b.paid);
  if (!state.bills.length) {
    return html`<div class="blank"><${Badge} icon="bill" /><h2>No bills yet</h2><p>Add rent, utilities and subscriptions, and Montra will set the money aside before you spend it.</p>
      <button type="button" class="invert" onClick=${() => app.open('bills')}>Add Your First Bills</button></div>`;
  }
  const monthly = open.filter((b) => b.repeats !== 'never').reduce((n, b) => n + (b.repeats === 'weekly' ? Math.round((b.amount * 52) / 1200) * 100 : amountDue(b)), 0);
  const late = view.due.filter((d) => d.days < 0);
  const overdue = late.reduce((n, d) => n + d.left, 0);
  const add = html`<button type="button" class="link" onClick=${() => app.open('bills')}>Add Bills</button>`;
  const used = groups.filter(([kind]) => open.some((b) => b.kind === kind));
  const cards = used.map(([kind, title], i) => {
      const list = open.filter((b) => b.kind === kind);
      return html`<${Section} key=${kind} title=${title} action=${i === 0 && add}><${ShowFew} list=${list} first=${Math.max(6, list.filter((b) => b.due_date < state.today).length)} noun=${title}>${(shown) => html`<ul class="rows">${shown.map((b) => {
        const paid = paidTowards(state, b);
        const amount = amountDue(b);
        const due = view.due.find((d) => d.bill.id === b.id && d.current);
        const settled = !due && b.payments_made > 0;
        return html`<li class="row" key=${b.id}><${Badge} name=${b.name} icon=${kind === 'installment' ? 'card' : undefined} />
          <button type="button" class="plain grow" onClick=${() => app.open('bill', { bill: b })}><strong>${b.name}</strong><b class="sr">Edit</b>
            <small class=${due?.days < 0 ? 'late' : due?.days <= 3 ? 'soon' : ''}>${settled ? `Next due ${shortDate(b.due_date)}` : due ? dueIn(due.days, due.due) : `Due ${fullDate(b.due_date)}`}${paid > 0 ? `, ${money(paid)} paid so far` : ''}</small>
            ${(kind === 'installment' || b.repeats !== 'monthly') && html`<small>${kind === 'installment' ? `Payment ${b.payments_made + 1} of ${b.payments}` : everyName[b.repeats]}</small>`}</button>
          <span class="num">${money(amount - paid)}</span>
          ${settled ? html`<span class="paid-stamp">Paid</span>` : html`<button type="button" class="small" aria-label=${`Pay ${b.name}`} onClick=${() => app.open('pay', { bill: b })}>Pay</button>`}</li>`;
      })}</ul>`}<//><//>`;
    });
  // The longest list goes first; the short ones sit under the summary, so neither column is left empty.
  return html`<div class="budget-tab"><div>${cards[0] ?? html`<${Section} title="Bills" action=${add}><p class="hint">Nothing left to pay.</p><//>`}
    ${done.length > 0 && html`<details><summary>Completed (${done.length})</summary><ul class="rows">${done.map((b) => html`<li key=${b.id}><button type="button" class="row" onClick=${() => app.open('bill', { bill: b })}><span class="grow"><strong>${b.name}</strong><small>Nothing left to pay</small></span><span class="num">${money(b.total ?? b.amount)}</span><span class="paid-stamp">Paid</span></button></li>`)}</ul></details>`}</div>
    <aside><${Section} title="Summary"><${Facts} facts=${[...(overdue ? [['Overdue', html`<span class="late">${money(overdue)}</span>`]] : []), ['Still to pay', money(view.reserved)], ['Paid this cycle', money(view.bills_paid)], ['Usual monthly total', money(monthly)]]} />
      ${view.reserved > 0 && html`<p class="hint">What you still have to pay is already kept out of what you can spend.</p>`}<//>${cards.slice(1)}</aside></div>`;
}

/** Pay that is added by itself has nothing to record, only something to check when it has just come in. */
function payButton(app, source) {
  const entry = paysToCheck(app.state).find((t) => t.income_id === source.id);
  if (entry) return html`<button type="button" class="small" aria-label=${`Check ${source.name}`} onClick=${() => app.open('pay-came', { entry })}>Check</button>`;
  if (source.auto && source.next_date > app.state.today) return null;
  return html`<button type="button" class="small" aria-label=${`Record ${source.name}`} onClick=${() => app.open('receive', { source })}>Record</button>`;
}

function Income({ app }) {
  const { state, view } = app;
  const received = state.transactions.filter((t) => t.type === 'income');
  const next = state.income.filter((s) => s.next_date).sort((a, b) => (a.next_date < b.next_date ? -1 : 1))[0];
  const wait = next && daysBetween(state.today, next.next_date);
  return html`<div class="budget-tab"><div>
    <${Section} title="Income Sources" action=${state.income.length > 0 && html`<button type="button" class="link" onClick=${() => app.open('income')}>Add Source</button>`}>${state.income.length ? html`<ul class="rows">${state.income.map((s) => html`<li class="row" key=${s.id}><${Badge} icon="income" />
      <button type="button" class="plain grow" onClick=${() => app.open('income', { source: s })}><strong>${s.name}</strong><b class="sr">Edit</b>
        <small>${s.pay_days ? `Every ${payDaysText(s)}` : everyName[s.repeats]}${s.next_date ? `, next on ${shortDate(s.next_date)}` : ''}${s.auto ? '. Added automatically' : ''}</small></button>
      <span class="num">${money(s.amount)}</span>${payButton(app, s)}</li>`)}</ul>`
    : html`<${Empty} title="Add your salary, allowance or any other source." action=${html`<button type="button" class="small" onClick=${() => app.open('income')}>Add Income Source</button>`} />`}<//>
    <${Section} title="Received">
      ${received.length ? html`<ul class="rows">${received.slice(0, 8).map((t) => html`<${TransactionRow} key=${t.id} app=${app} t=${t} dated />`)}</ul>` : html`<${Empty} title="Income you record will be listed here." />`}<//></div>
    <aside>${next ? html`<${Section} title="Next Income"><p class="next-in"><strong>${wait === 0 ? 'Today' : wait === 1 ? 'Tomorrow' : wait < 0 ? `${-wait} ${wait === -1 ? 'day' : 'days'} late` : `In ${wait} days`}</strong></p>
        <${Facts} facts=${[['From', next.name], ['Amount', money(next.amount)], ['Expected', shortDate(next.next_date)], ['Received this cycle', money(view.received)]]} />
        ${wait <= 0 && html`<button type="button" class="small primary" onClick=${() => app.open('receive', { source: next })}>Record It</button>`}<//>`
      : html`<${Section} title="Next Income"><p class="hint">Add your salary or allowance, and Montra plans your spending up to that day.</p><//>`}</aside></div>`;
}

export function Budget({ app }) {
  const tab = app.tab ?? 'plan';
  const Page = { plan: Plan, transactions: Transactions, bills: Bills, income: Income }[tab];
  return html`
    <div class="toolbar"><${Tabs} label="Budget sections" value=${tab} onChange=${(next) => app.go('budget', next)}
        tabs=${[['plan', 'Overview'], ['transactions', 'Transactions'], ['bills', 'Bills'], ['income', 'Income']]} /></div>
    <div class="page-width"><${Page} app=${app} /></div>`;
}

// ---------- Goals ----------

const GOAL_ICONS = { Gadget: 'phone', Home: 'house', Vehicle: 'car', 'Special Occasion': 'gift', 'Health and Medical': 'heart' };

const monthsLate = (g) => { const at = (date) => Number(date.slice(0, 4)) * 12 + Number(date.slice(5, 7)); return at(g.finish) - at(g.deadline); };

/** `alone` is the same card in a window of its own, which already shows the name. */
export function GoalCard({ app, g, alone }) {
  const goal = app.state.goals.find((x) => x.id === g.id);
  const kept = accountName(app.state, g.account_id);
  const late = g.late ? monthsLate(g) : 0;
  return html`<article>
    ${!alone && html`<div class="goal-top"><${Badge} name=${g.name} /><div class="grow"><h2>${g.name}</h2>${kept && html`<small>In ${kept}</small>`}</div>
      <button type="button" class="icon-button" aria-label=${`Edit ${g.name}`} onClick=${() => app.open('goal', { goal })}><${Icon} name="edit" size="18" /></button></div>`}
    <div><div class="goal-figure"><p><strong class="num">${money(g.saved)}</strong> of ${money(g.target)}</p></div>
    <${Meter} value=${g.saved} max=${g.target} label=${g.name} /></div>
    ${g.left === 0 ? html`<p class="reached"><${Icon} name="check" size="18" />Goal reached</p>` : html`<p class="goal-plan">${g.plan
      ? html`<span>${money(g.plan)} a month, done ${shortDate(g.finish, true)}</span>${g.deadline && (late ? html`<strong class="soon">${late} ${late === 1 ? 'month' : 'months'} late</strong>` : html`<strong class="in">On time</strong>`)}${late > 0 && g.suggested > g.plan && html`<span class="catch-up">Save ${money(g.suggested)} a month to finish on time. <button type="button" class="link" onClick=${() => app.open('goal', { goal })}>Change Plan</button></span>`}`
      : html`<span>${g.suggested ? `Save ${money(g.suggested)} a month to reach it by ${shortDate(g.deadline, true)}.` : 'No monthly contribution yet.'} <button type="button" class="link" onClick=${() => app.open('goal', { goal })}>Set Contribution</button></span>`}</p>`}
    <div class="buttons">${g.left > 0 && html`<button type="button" class="small" onClick=${() => app.open('move', { goal: g, direction: 'in' })}>Set Aside</button>`}
      ${g.saved > 0 && html`<button type="button" class="small quiet-link" onClick=${() => app.open('move', { goal: g, direction: 'out' })}>Withdraw</button>`}
      ${alone && html`<button type="button" class="small quiet-link" onClick=${() => app.open('goal', { goal })}>Edit</button>`}</div>
  </article>`;
}

const FEW = 4; // more goals than this become a list
/** What needs attention first: late, then nearest target date, then nearest to done. Reached goals go last. */
const goalOrder = (a, b) => (a.left === 0) - (b.left === 0) || b.late - a.late || (a.deadline ?? '9999').localeCompare(b.deadline ?? '9999') || b.saved / b.target - a.saved / a.target;

/** Many goals, one line each. A line opens the full goal. */
function GoalRows({ app, goals }) {
  const list = [...goals].sort(goalOrder);
  const status = (g) => (g.left === 0 ? ['Goal reached', 'in'] : g.late ? [`${monthsLate(g)} ${monthsLate(g) === 1 ? 'month' : 'months'} late`, 'soon'] : g.finish && g.plan ? [`${g.deadline ? 'On time, ' : ''}${g.deadline ? 'done' : 'Done'} ${shortDate(g.finish, true)}`, ''] : ['No monthly contribution yet', '']);
  return html`<${Section} title="Your Goals" class="line-rows"><${ShowFew} list=${list} noun="Goals">${(shown) => html`<ul>${shown.map((g) => { const [text, tone] = status(g); return html`<li key=${g.id}>
      <button type="button" class="open-line" onClick=${() => app.open('goal-view', { id: g.id })}><${Badge} name=${g.name} /><span class="grow"><strong>${g.name}</strong><small class=${tone}>${text}</small></span>
        <span class="line-sum"><span class="num"><b>${money(g.saved)}</b> of ${money(g.target)}</span><${Meter} value=${g.saved} max=${g.target} label=${g.name} /></span></button>
      ${g.left > 0 ? html`<button type="button" class="small" aria-label=${`Set Aside: ${g.name}`} onClick=${() => app.open('move', { goal: g, direction: 'in' })}>Set Aside</button>` : html`<span class="line-done" aria-hidden="true"><${Icon} name="check" size="18" /></span>`}</li>`; })}</ul>`}<//><//>`;
}

export function Goals({ app }) {
  const { view } = app;
  const moves = app.state.moves.filter((m) => m.goal_id !== view.jar?.id).slice(0, 5);
  const nameOf = (m) => app.state.goals.find((g) => g.id === m.goal_id)?.name ?? 'Goal';
  const target = view.goals.reduce((t, g) => t + g.target, 0);
  const saved = view.goals.reduce((t, g) => t + g.saved, 0);
  const monthly = view.goals.reduce((t, g) => t + (g.left > 0 ? g.plan ?? 0 : 0), 0);
  const waiting = view.goals.filter((g) => g.still_to_save > 0);
  const planned = waiting.length ? [...waiting].sort((a, b) => b.still_to_save - a.still_to_save) : view.goals.filter((g) => g.planned > 0);
  const named = planned.length > 3 ? 2 : 3; // three lines at most, so the two cards on top stay the same height
  const setAside = () => (waiting.length > 1 ? app.open('set-aside') : app.open('move', { goal: waiting[0], direction: 'in' }));
  return html`<div class="goals-page">
    ${target > 0 && html`<section class="spend"><div class="spend-head"><h2>Total Saved</h2></div>
        <p class="figure hero-figure num" aria-live="polite">${money(saved)}</p>
        <p class="so-far"><span>of ${money(target)} across ${view.goals.length} ${view.goals.length === 1 ? 'goal' : 'goals'}</span><b>${Math.min(100, Math.floor((saved / target) * 100))}%</b></p>
        <${Meter} value=${saved} max=${target} label="Saved across all goals" />
        <div class="spend-from"><div><small>Left to save</small><strong class="num">${money(Math.max(0, target - saved))}</strong></div>
          <div><small>Every month</small><strong class="num">${money(monthly)}</strong></div>
          <div><small>Goals reached</small><strong class="num">${view.goals.filter((g) => g.left === 0).length} of ${view.goals.length}</strong></div></div></section>
      <${Section} title="This Cycle" class="cycle-card">${view.savings_plan > 0 ? html`<p class="figure num">${money(view.to_save)}</p>
          <small>${view.to_save > 0 ? `to set aside by ${shortDate(view.until)}` : `All done. ${money(view.savings_plan)} set aside`}</small>
          <ul class="shares plain-shares">${planned.slice(0, named).map((g) => html`<li key=${g.id}><span class="grow">${g.name}</span><strong class=${`num ${g.still_to_save > 0 ? '' : 'in'}`}>${g.still_to_save > 0 ? money(g.still_to_save) : 'Done'}</strong></li>`)}
            ${planned.length > named && html`<li><span class="grow muted">${planned.length - named} more ${planned.length - named === 1 ? 'goal' : 'goals'}</span><strong class=${`num ${view.to_save > 0 ? '' : 'in'}`}>${view.to_save > 0 ? money(planned.slice(named).reduce((t, g) => t + g.still_to_save, 0)) : 'Done'}</strong></li>`}</ul>
          ${waiting.length > 0 && html`<button type="button" class="primary" onClick=${setAside}>Set Aside</button>`}`
        : html`<p class="hint">Set a monthly contribution on a goal, and Montra keeps that money apart before you spend.</p>`}<//>`}
    ${view.goals.length > FEW ? html`<${GoalRows} app=${app} goals=${view.goals} />` : view.goals.length ? html`<div class="goal-list">${view.goals.map((g) => html`<${GoalCard} key=${g.id} app=${app} g=${g} />`)}</div>`
      : html`<div class="starters"><h2>What are you saving for?</h2><p>Pick one to start. You can name it anything you like.</p>
        <ul>${GOAL_TYPES.slice(0, 8).map((type) => html`<li key=${type}><button type="button" onClick=${() => app.open('goal', { goal: { picked: type } })}><${Badge} name=${type} icon=${GOAL_ICONS[type]} />${type}</button></li>`)}</ul></div>`}
    ${moves.length > 0 && html`<${Section} title="Savings Activity" class="activity"><ul class="rows">${moves.map((m) => html`<li class="row" key=${m.id}><${Badge} name=${nameOf(m)} /><span class="grow"><strong>${nameOf(m)}</strong><small>${m.amount > 0 ? 'Set aside' : 'Withdrawn'}, ${fullDate(m.date)}</small></span><span class=${`num ${m.amount > 0 ? 'in' : ''}`}>${m.amount > 0 ? '+' : '−'}${money(Math.abs(m.amount))}</span></li>`)}</ul><//>`}</div>`;
}

// ---------- Assistant ----------

export const Assistant = ({ app }) => html`<div class="assistant-page"><${Chat} app=${app} /><aside><${ForYou} app=${app} /><${WhatICanUse} app=${app} /></aside></div>`;

// ---------- Profile ----------

/** One switch for this browser. Not shown when the server can't send reminders. */
export function Reminders({ app }) {
  const [status, setStatus] = useState(() => reminderStatus(app.session));
  const [busy, setBusy] = useState(false);
  if (status === 'hidden') return null;
  const text = { on: 'On for this device', off: 'Bills due, overdue bills and paydays', blocked: 'Blocked in your browser’s site settings',
    install: 'Add Montra to your Home Screen first, then open it there', unsupported: 'This browser can’t show notifications' }[status];
  const flip = async () => {
    setBusy(true);
    try {
      if (status === 'on') { await turnOff(); app.say('Reminders are off'); } else if (await turnOn(app.session)) app.say('Reminders are on');
    } catch (error) { app.say(error.message); }
    setStatus(reminderStatus(app.session)); setBusy(false);
  };
  return html`<li class="row"><${Badge} icon="remind" /><span class="grow"><strong>Reminders</strong><small>${busy ? 'One moment…' : text}</small></span>
    ${['on', 'off'].includes(status) && html`<${Switch} on=${status === 'on'} label="Reminders" disabled=${busy} onChange=${flip} />`}</li>`;
}

/** Who is signed in, then the settings, with deleting and signing out last. A row that opens something is one big button; a row that is on or off has a switch. */
export function Profile({ app }) {
  const { state, session } = app;
  const { settings } = state;
  const name = settings.display_name || session.username;
  const setting = (icon, label, value, onClick, tone = '') => html`<li><button type="button" class=${`row ${tone}`} onClick=${onClick}><${Badge} icon=${icon} />
    <span class="grow"><strong>${label}</strong><small>${value}</small></span><${Icon} name="next" size="16" /></button></li>`;
  return html`<div class="page-width"><div class="who">
      <i aria-hidden="true">${[...name][0].toUpperCase()}</i>
      <div><h2>${name}</h2><p>Signed in as ${session.username}</p></div>
      <button type="button" class="with-icon" onClick=${() => app.account('name')}><${Icon} name="edit" size="18" /><span>Edit<b> Name</b></span></button></div>
    <div class="settings">
    <${Section} title="Account"><ul>
      ${setting('mail', 'Email address', session.email || 'Add one so you can reset your password', () => app.account('email'), session.email ? '' : 'needs')}
      ${setting('lock', 'Password', 'Changing it signs out your other devices', () => app.account('password'))}
    </ul><//>
    <${Section} title="Budget"><ul>
      ${setting('calendar', 'Budget cycle', cycleName(settings), () => app.open('cycle'))}
      ${setting('income', 'Income', state.income.length ? `${state.income.length} ${state.income.length === 1 ? 'source' : 'sources'}` : 'Add when you get paid', () => app.go('budget', 'income'))}
      ${setting('coin', 'Currency', CURRENCY.find(([code]) => code === settings.currency)?.[1] ?? settings.currency, () => app.account('currency'))}
      ${app.view.accounts.length ? setting('accounts', 'Accounts', `${app.view.accounts.length} added, ${money(app.view.cash)} to use`, () => app.go('accounts'))
        : setting('cash', 'Current balance', money(app.view.cash), () => app.open('cash'))}
      ${setting('food', 'Lifestyle', settings.preferences.meals || settings.preferences.commute_name || 'Your meals and commute, for better suggestions', () => app.open('lifestyle'))}
    </ul><//>
    <${Section} title="This Device"><ul>
      <li class="row"><${Badge} icon="cover" /><span class="grow"><strong>Hide amounts</strong><small>Covers figures on every page</small></span>
        <${Switch} on=${app.covered} label="Hide amounts" onChange=${app.toggleAmounts} /></li>
      <${Reminders} app=${app} />
    </ul><//>
    <${Section} title="Your Data" class="your-data"><ul>
      ${settings.sample ? setting('trash', 'Clear sample data', 'Start with your own numbers', () => app.open('erase'), 'deletes')
        : setting('trash', 'Delete records', 'Start over and keep your account', () => app.open('erase'), 'deletes')}
      ${setting('user', 'Delete account', 'Removes your records and sign-in for good', () => app.account('delete'), 'deletes')}
    </ul><//>
    <section class="signed-in" aria-label="Sign out"><p>Your records stay saved when you sign out.</p><button type="button" class="with-icon sign-out" onClick=${app.signOut}><${Icon} name="leave" size="20" />Sign Out</button></section></div></div>`;
}
