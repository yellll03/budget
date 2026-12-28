// The Accounts page: every e-wallet, bank and cash balance, what adds up to money after bills, and its forms.
import { html, useState } from './react.js';
import { Badge, Facts, Form, Icon, Meter, Section, ShareBar, ShowFew, usePhone, Figure } from './ui.js';
import { dueIn, fullDate, money, parseMoney, shortDate } from './format.js';
import { daysBetween } from './dates.js';
import { duplicateName, notFuture } from './checks.js';

const TYPES = { ewallet: ['phone', 'E-wallet'], bank: ['accounts', 'Bank'], cash: ['cash', 'Cash'], credit: ['card', 'Credit card'] };
const COLORS = [['burgundy', 'Burgundy'], ['navy', 'Navy'], ['green', 'Green'], ['plum', 'Plum'], ['ink', 'Black'], ['gold', 'Gold']];
const USUAL_COLOR = { ewallet: 'navy', bank: 'burgundy', cash: 'gold', credit: 'ink' };
const isCredit = (a) => a.type === 'credit';
const STALE = 25; // days before a balance is worth checking again

export const accountName = (state, id) => state.accounts.find((a) => a.id === id)?.name;

/** The account used last for this kind of entry (expense, income or bill), or the first everyday one. */
export function usualAccount(state, kind = 'expense') {
  const everyday = state.accounts.filter((a) => a.use === 'everyday');
  const possible = kind === 'income' ? everyday : state.accounts.filter((a) => a.use !== 'savings');
  const last = state.transactions.find((t) => (t.bill_due ? 'bill' : t.type) === kind && possible.some((a) => a.id === t.account_id));
  return last?.account_id ?? everyday[0]?.id ?? null;
}

const described = (a) => `${a.name}, ${isCredit(a) ? (a.available == null ? `${money(a.owed)} owed` : `${money(Math.max(0, a.available))} credit left`) : money(a.balance)}`;

/**
 * A dropdown of accounts for a form. Empty when there are none, so nobody is asked about something they don't use.
 * `use` is everyday, savings, or spending: an everyday account or a credit card.
 */
export function accountField(view, use, label, extra = {}) {
  const list = view.accounts.filter((a) => a.use === use || (use === 'spending' && a.use !== 'savings'));
  return list.length ? [{ name: 'account_id', label, kind: 'select', numeric: true, quiet: true,
    options: [...list.map((a) => [a.id, described(a)]), ['', 'Not in an account']], ...extra }] : [];
}

export const Switch = ({ on, label, onChange, disabled }) => html`<button type="button" class="switch" role="switch" aria-checked=${on} aria-label=${label} disabled=${disabled} onClick=${onChange}><i>${on && html`<${Icon} name="tick" size="14" />`}</i></button>`;

/** An account drawn like the card in a wallet. It never shows a number, because Montra never asks for one. */
export function CardFace({ account: a, holder, note }) {
  const [icon, label] = TYPES[a.type];
  return html`<span class=${`card-face ${a.color || USUAL_COLOR[a.type]}`}>
    <span class="card-top"><strong>${a.name}</strong>${note ?? html`<${Icon} name=${icon} size="22" />`}</span>
    ${a.type === 'bank' || isCredit(a) ? html`<i class="card-chip" aria-hidden="true" />` : html`<i class="card-chip none" />`}
    <span class="card-amount"><small class=${isCredit(a) ? '' : 'sr'}>${isCredit(a) ? 'You owe' : 'Balance'}</small><b class="num" style=${{ '--digits': money(isCredit(a) ? a.owed : a.balance).length }}>${money(isCredit(a) ? a.owed : a.balance)}</b></span>
    <span class="card-end"><span>${holder}</span><span>${label}</span></span></span>`;
}

const holderName = (app) => app.state.settings.display_name || app.session.username;

/** The one thing worth knowing about an account right now, and how much attention it needs. */
function status(app, a) {
  const { state } = app;
  const age = daysBetween(a.checked, state.today);
  if (a.due) {
    const days = daysBetween(state.today, a.due);
    return [dueIn(days, a.due), days <= 5 ? 'soon' : ''];
  }
  if (age > STALE) return [`Last checked ${shortDate(a.checked)}`, 'soon'];
  if (isCredit(a)) return [a.owed ? 'No due date set' : 'Nothing to pay', ''];
  const goals = state.goals.filter((g) => g.account_id === a.id).map((g) => g.name);
  return [goals.length ? `For ${goals.join(', ')}` : `Checked ${age === 0 ? 'today' : shortDate(a.checked)}`, ''];
}

const setCounted = (app, a, options) => app.act(`${a.name} ${a.counted ? 'left out of' : 'counted in'} your money after bills`, 'PUT', `accounts/${a.id}`, { counted: !a.counted }, options).catch((error) => app.say(error.message));

function Account({ app, a }) {
  const [text, tone] = status(app, a);
  return html`<li class=${a.counted ? '' : 'off'}><button type="button" class="card-button" onClick=${() => app.open('card', { id: a.id })}><${CardFace} account=${a} holder=${holderName(app)} /><span class="sr">Open</span></button>
    <div class="card-foot"><small class=${tone}>${text}</small><${Switch} on=${Boolean(a.counted)} label=${`Count ${a.name} in money after bills`} onChange=${() => setCounted(app, a)} /></div></li>`;
}

/** The same account on one line, for someone with a full wallet. */
function AccountLine({ app, a }) {
  const [text, tone] = status(app, a);
  const [icon, label] = TYPES[a.type];
  return html`<li class=${a.counted ? '' : 'off'}><button type="button" class="open-line" onClick=${() => app.open('card', { id: a.id })}><span class=${`card-face mini ${a.color || USUAL_COLOR[a.type]}`} aria-hidden="true"><${Icon} name=${icon} size="18" /></span>
      <span class="grow"><strong>${a.name}</strong><small class=${tone}>${label}, ${text[0].toLowerCase()}${text.slice(1)}</small></span><b class="num">${money(isCredit(a) ? a.owed : a.balance)}</b></button>
    <${Switch} on=${Boolean(a.counted)} label=${`Count ${a.name} in money after bills`} onChange=${() => setCounted(app, a)} /></li>`;
}

/** What a card says under its name. */
const CardNote = ({ app, a }) => { const [text, tone] = status(app, a); return html`<small class=${tone}>${!a.counted && !tone ? 'Not counted' : text}</small>`; };

/** On a phone the cards overlap like in a wallet, with the last one in front. Tapping one lifts it out into its own window. */
function Stack({ app, list }) {
  const lifted = app.sheet?.[0] === 'card' ? app.sheet[1].id : null;
  return html`<ul class="stack">${list.map((a) => html`<li key=${a.id} class=${`${a.counted ? '' : 'off'} ${a.id === lifted ? 'lifted' : ''}`}>
    <button type="button" class="card-button" aria-haspopup="dialog" onClick=${() => app.open('card', { id: a.id })}><${CardFace} account=${a} holder=${holderName(app)} note=${html`<${CardNote} app=${app} a=${a} />`} /></button></li>`)}</ul>`;
}

/** Flies the tapped card from its place in the stack to the open window, or back to where it came from. */
export function flyCard(dialog, back) {
  const card = dialog.querySelector('.lift .card-face');
  if (!card?.animate || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return Promise.resolve();
  const home = document.querySelector('.stack .lifted .card-face')?.getBoundingClientRect();
  if (back) dialog.classList.add('landing');
  card.parentElement.getAnimations().forEach((float) => back && float.cancel()); // measured at rest
  const now = card.getBoundingClientRect();
  const scale = home ? home.width / now.width : 1; // it shrinks around its middle, so the top edges are lined up from there
  const away = home ? `translate(${home.left + home.width / 2 - now.left - now.width / 2}px, ${home.top - now.top - (now.height * (1 - scale)) / 2}px) scale(${scale})` : 'translateY(60px)';
  const hidden = home ? Math.max(0, now.height - home.height / scale) : 0;
  const frames = [
    { transform: away, clipPath: `inset(-60px -60px ${hidden || -60}px round 14px)`, opacity: home ? 1 : 0 },
    { transform: 'translateY(-14px) rotate(-1.5deg)', clipPath: 'inset(-60px -60px -60px round 14px)', opacity: 1, offset: .72 },
    { transform: 'none', clipPath: 'inset(-60px -60px -60px round 14px)', opacity: 1 },
  ];
  const flight = card.animate(back ? [frames[2], frames[0]] : frames, { duration: back ? 280 : 520, easing: back ? 'cubic-bezier(.4, 0, .2, 1)' : 'cubic-bezier(.2, .8, .3, 1)', fill: back ? 'forwards' : 'none' });
  return flight.finished.catch(() => {});
}

/** What can be done with accounts. Wide screens show it beside the page title, phones on the first card. */
export const AccountActions = ({ app }) => html`<button type="button" onClick=${() => app.open('check-balance')}>Update Balances</button>
  ${canTransfer(app.view) && html`<button type="button" onClick=${() => app.open('transfer')}>Transfer</button>`}
  <button type="button" class="invert with-icon" onClick=${() => app.open('account')}><${Icon} name="plus" size="18" />Add Account</button>`;

const FULL = 6; // more accounts than this in one group become lines

export function Accounts({ app }) {
  const { state, view } = app;
  const phone = usePhone();
  if (!view.accounts.length) {
    return html`<div class="blank"><${Badge} icon="accounts" /><h2>See all your money in one place</h2>
      <p>Add your e-wallets, banks, cash and credit cards. Choose which ones count toward your money after bills.</p>
      <button type="button" class="invert" onClick=${() => app.open('account')}>Add Your First Account</button></div>`;
  }
  const group = (use, title, loose, looseText) => {
    const list = view.accounts.filter((a) => a.use === use);
    if (!list.length && !loose) return null;
    const total = list.reduce((n, a) => n + (use === 'credit' ? a.owed : a.balance), 0) + loose;
    return html`<${Section} title=${html`${title} <span class="num">${money(total)}</span>`} action=${!phone && html`<span class="hint">Count this</span>`}>
      ${phone || list.length > FULL ? html`${list.length > 0 && html`<${ShowFew} list=${list} noun="Accounts">${(shown) => (phone ? html`<${Stack} app=${app} list=${shown} />` : html`<ul class="line-list">${shown.map((a) => html`<${AccountLine} key=${a.id} app=${app} a=${a} />`)}</ul>`)}<//>`}
          ${loose !== 0 && html`<p class="no-category"><span><strong>Not in an account</strong><small>${looseText}</small></span><strong class="num">${money(loose)}</strong></p>`}`
        : html`<ul class="cards">${list.map((a) => html`<${Account} key=${a.id} app=${app} a=${a} />`)}
        ${loose !== 0 && html`<li><span class="card-face none"><span class="card-top"><strong>Not in an account</strong><${Icon} name="coin" size="22" /></span><span class="card-amount"><b class="num" style=${{ '--digits': money(loose).length }}>${money(loose)}</b></span><span class="card-end"><span>${looseText}</span></span></span></li>`}</ul>`}<//>`;
  };
  const others = view.not_counted;
  const parts = [['Yours to keep', 'gold', view.net], ...(others ? [['Not counted', 'savings', others]] : []), ...(view.owed > 0 ? [['Credit cards', 'cards', view.owed]] : []), [`Bills by ${shortDate(view.until)}`, 'brand', view.reserved, () => app.go('budget', 'bills')]];
  return html`<div class="accounts-page">
    <${Section} title="Money After Bills" class="after-bills"><${Figure} live>${money(view.net)}<//>
        <p class="lead">${view.accounts.filter((a) => a.counted).length} of ${view.accounts.length} accounts counted</p>
        <${ShareBar} parts=${parts.map(([, tone, amount]) => [tone, amount])} />
        <ul class="key">${parts.map(([name, tone, amount, open]) => { const inside = html`<i class=${tone} /><span class="grow">${name}</span><span class="num">${money(amount)}</span>`; return html`<li key=${name}>${open ? html`<button type="button" onClick=${open}>${inside}</button>` : inside}</li>`; })}</ul>
        <p class="hint">Turn off money you are holding for someone else. It stays on your list${view.accounts.some(isCredit) ? '. A card you turn off is one that someone else pays.' : ', and what you can spend does not change.'}</p>
        ${phone && html`<div class="account-actions"><${AccountActions} app=${app} /></div>`}<//>
    <div class="wallet">
      ${group('everyday', 'Everyday', view.loose, view.loose < 0 ? 'Spending recorded without an account' : 'Part of your balance with no account yet')}
      ${group('savings', 'Savings', view.loose_goals, 'Goal money. Edit the goal to choose where it is kept.')}
      ${group('credit', 'Credit Cards', 0)}</div>
    ${state.transfers.length > 0 && html`<${Section} title="Recent Transfers" class="transfers"><ul class="rows">${state.transfers.slice(0, 3).map((t) => html`<li key=${t.id}><button type="button" class="row" onClick=${() => app.open('transfer-done', { transfer: t })}>
        <span class="grow"><strong>${accountName(state, t.from_id) ?? 'Deleted account'} to ${accountName(state, t.to_id) ?? 'deleted account'}</strong><small>${shortDate(t.date)}</small></span><span class="num">${money(t.amount)}</span></button></li>`)}</ul><//>`}</div>`;
}

/** Everything about one account: its card, what happened on it, and what can be done with it. */
export function CardDetails({ app, id }) {
  const { state, view } = app;
  const phone = usePhone();
  const a = view.accounts.find((x) => x.id === id);
  if (!a) return null;
  const goalNamed = (goal) => state.goals.find((g) => g.id === goal)?.name ?? 'a goal';
  const history = [
    ...state.transactions.filter((t) => t.account_id === id).map((t) => ({ key: `t${t.id}`, date: t.date, name: t.note || (t.type === 'income' ? 'Income' : state.categories.find((c) => c.id === t.category_id)?.name ?? 'Expense'), amount: t.type === 'income' ? t.amount : -t.amount, open: () => app.open('transaction', { draft: t }) })),
    ...state.transfers.filter((t) => t.from_id === id || t.to_id === id).map((t) => ({ key: `m${t.id}`, date: t.date, amount: t.to_id === id ? t.amount : -t.amount,
      name: t.to_id === id ? (isCredit(a) ? `Paid from ${accountName(state, t.from_id) ?? 'a deleted account'}` : `From ${accountName(state, t.from_id) ?? 'a deleted account'}`) : `To ${accountName(state, t.to_id) ?? 'a deleted account'}`, open: () => app.open('transfer-done', { transfer: t }) })),
    ...state.moves.filter((m) => m.kept_in === id || m.account_id === id).map((m) => ({ key: `g${m.id}`, date: m.date, name: m.amount > 0 ? `Saved for ${goalNamed(m.goal_id)}` : `Withdrawn from ${goalNamed(m.goal_id)}`, amount: m.kept_in === id ? m.amount : -m.amount })),
  ].sort((x, y) => (x.date < y.date ? 1 : x.date > y.date ? -1 : 0));
  const facts = isCredit(a) ? [
    ...(a.credit_limit ? [['Credit limit', money(a.credit_limit)], ['Credit left', money(a.available)]] : []),
    ['Next due date', a.due_day ? (a.due ? fullDate(a.due) : 'Nothing to pay') : 'Not set'],
  ] : a.for_goals > 0 ? [['Saved for goals', money(a.for_goals)], ['Not for a goal', money(a.free)]] : [];
  const others = view.accounts.some((x) => x.id !== id && !isCredit(x));
  const about = html`${isCredit(a) && a.credit_limit > 0 && html`<${Meter} value=${a.owed} max=${a.credit_limit} label="Credit used" tone=${a.available < 0 ? 'over' : ''} />`}
    <${Facts} facts=${facts} />
    <div class="buttons">${isCredit(a) ? a.owed > 0 && others && html`<button type="button" class="primary" onClick=${() => app.open('transfer', { to: id })}>Pay Card</button>`
        : others && html`<button type="button" class="primary" onClick=${() => app.open('transfer', { from: id })}>Transfer</button>`}
      <button type="button" onClick=${() => app.open('check-balance', { id })}>Update Balance</button>
      <button type="button" onClick=${() => app.open('account', { account: a })}>Edit</button></div>
    <div class="section-head"><h2>Recent Activity</h2>${state.transactions.some((t) => t.account_id === id) && html`<button type="button" class="link" onClick=${() => { app.close(); app.setShown(`a${id}`); app.go('budget', 'transactions'); }}>All transactions</button>`}</div>
    ${history.length ? html`<ul class="rows">${history.slice(0, phone ? 3 : 6).map((h) => { const inner = html`<span class="grow"><strong>${h.name}</strong><small>${shortDate(h.date)}</small></span><span class=${`num ${h.amount > 0 ? 'in' : ''}`}>${h.amount > 0 ? '+' : ''}${money(h.amount)}</span>`;
      return html`<li key=${h.key}>${h.open ? html`<button type="button" class="row" onClick=${h.open}>${inner}</button>` : html`<span class="row">${inner}</span>`}</li>`; })}</ul>`
      : html`<p class="lead">Nothing recorded on this account yet.</p>`}`;
  if (!phone) return html`<${CardFace} account=${a} holder=${holderName(app)} />${about}`;
  return html`<div class=${`lift ${a.counted ? '' : 'off'}`}><${CardFace} account=${a} holder=${holderName(app)} note=${html`<${CardNote} app=${app} a=${a} />`} /></div>
    <div class="lift-panel"><p class="count-line"><span>Count in money after bills</span><${Switch} on=${Boolean(a.counted)} label=${`Count ${a.name} in money after bills`} onChange=${() => setCounted(app, a, { keep: true })} /></p>${about}</div>`;
}

/** The short version on Home. */
export function NetSavings({ app }) {
  const { view } = app;
  const { net_savings_part: savings, net_everyday_part: everyday } = view;
  return html`<${Section} title="Money After Bills" class="net" action=${html`<button type="button" class="link" onClick=${() => app.go('accounts')}>Accounts</button>`}>
    <${Figure}>${money(view.net)}<//><p class="lead">After bills due by ${shortDate(view.until)}</p>
    ${savings > 0 && everyday > 0 && html`<div class="stack-bar" aria-hidden="true"><i class="savings" style=${{ flexGrow: savings }} /><i class="gold" style=${{ flexGrow: everyday }} /></div>`}
    <ul class="key"><li><i class="savings" /><span class="grow">Savings</span><span class="num">${money(savings)}</span></li>
      <li><i class="gold" /><span class="grow">Everyday money</span><span class="num">${money(everyday)}</span></li></ul>
    ${view.owed > 0 && html`<p class="hint">${money(view.owed)} owed on credit cards is already taken off.</p>`}<//>`;
}

// ---------- Forms ----------

export function AccountForm({ app, account = {} }) {
  const { state, view } = app;
  const editing = Boolean(account.id);
  const unplaced = view.goals.filter((g) => g.account_id == null);
  const credit = (v) => v.type === 'credit';
  const savings = (v) => !credit(v) && (editing ? account.use : v.use) === 'savings';
  // A credit card and a place that holds money work differently, so one can't be turned into the other.
  const types = Object.entries(TYPES).filter(([id]) => !editing || (id === 'credit') === (account.type === 'credit'));
  const save = ({ balance, owed, use, ...v }) => {
    const goal_ids = unplaced.filter((g) => v[`goal_${g.id}`]).map((g) => g.id);
    const body = { name: v.name, type: v.type ?? account.type, counted: v.counted, color: v.color, goal_ids, ...(credit(v) || account.type === 'credit' ? { credit_limit: v.credit_limit, due_day: v.due_day } : {}) };
    return app.act(editing ? 'Changes saved' : `${v.name.trim()} added`, editing ? 'PUT' : 'POST', `accounts${editing ? `/${account.id}` : ''}`, editing ? body : { ...body, use, balance: credit(v) ? owed : balance });
  };
  return html`<${Form} submit=${editing ? 'Save Changes' : 'Add Account'}
    initial=${{ type: 'ewallet', use: 'everyday', ...account, color: account.color ?? '', counted: account.counted !== 0 }}
    fields=${[
      ...(types.length > 1 ? [{ name: 'type', label: 'Account Type', kind: 'choice', options: types.map(([id, [, label]]) => [id, label]) }] : []),
      { name: 'name', label: 'Account Name', required: true, max: 40, hint: 'For example, GCash or BPI Payroll.', check: duplicateName(state.accounts, 'an account', account.id) },
      ...(editing ? [] : [
        { name: 'balance', label: 'Current Balance', kind: 'money', required: true, zero: true, show: (v) => !credit(v) },
        { name: 'owed', label: 'Amount You Owe Now', kind: 'money', required: true, zero: true, hint: 'Enter 0 if it is fully paid.', show: credit },
        { name: 'use', label: 'What is it for?', kind: 'choice', options: [['everyday', 'Everyday'], ['savings', 'Savings']], show: (v) => !credit(v) },
      ]),
      ...(!editing || account.type === 'credit' ? [
        { name: 'credit_limit', label: 'Credit Limit', kind: 'money', show: (v) => credit(v) || account.type === 'credit' },
        { name: 'due_day', label: 'Payment Due Day', kind: 'number', hint: 'The day of the month, from 1 to 31.', show: (v) => credit(v) || account.type === 'credit', check: (v) => (Number(v) >= 1 && Number(v) <= 31 ? '' : 'Enter a day from 1 to 31.') },
      ] : []),
      { name: 'color', label: 'Card Color', kind: 'swatch', options: COLORS },
      ...unplaced.map((g) => ({ name: `goal_${g.id}`, label: `Keeps my ${g.name} money (${money(g.saved)})`, kind: 'checkbox', show: savings })),
      { name: 'counted', label: 'Count in money after bills', kind: 'checkbox', hint: account.type === 'credit' ? 'Turn off if someone else pays this card.' : 'Turn off if this is someone else’s money or card.' },
    ]}
    onSubmit=${save}
    remove=${editing && {
      what: 'Account', question: account.use === 'credit' ? `Delete ${account.name}? ${account.owed > 0 ? `The ${money(account.owed)} you owe will no longer be tracked. ` : ''}Its purchases stay in your transactions.` : account.use === 'everyday' ? `Delete ${account.name}? Its money stays in your balance, without an account.`
        : `Delete ${account.name}? ${account.free > 0 ? `${money(account.free)} that isn’t for a goal will no longer be counted.` : 'Money saved for your goals stays with them.'}`,
      run: () => app.act(`${account.name} deleted`, 'DELETE', `accounts/${account.id}`),
    }}>${(v) => html`<${CardFace} holder=${holderName(app)} account=${{ ...account, type: v.type || account.type, name: v.name.trim() || 'Account name', color: v.color, ...(editing ? {} : { balance: parseMoney(v.balance) || 0, owed: parseMoney(v.owed) || 0 }) }} />
      ${!editing && html`<p class="hint">${credit(v) ? 'What you owe is set aside from what you can spend. Do not add this card again under Bills.' : savings(v) ? 'Savings are kept apart from what you can spend.'
        : view.loose > 0 ? `${money(view.loose)} of your balance is not in an account yet, so this comes from that first.` : 'This is used for your bills and what you can spend.'}</p>`}`}<//>
  ${!editing && html`<p class="hint">Montra never needs your account number, PIN or password. You enter the balance yourself.</p>`}`;
}

/** Compares what Montra recorded with the real balance. */
export function CheckBalance({ app, id }) {
  const { view } = app;
  const [chosen, setChosen] = useState(id ?? [...view.accounts].sort((a, b) => (a.checked < b.checked ? -1 : 1))[0].id);
  const account = view.accounts.find((a) => a.id === chosen);
  // Money without an account explains part of a difference, so only the rest can be a missed entry.
  const card = isCredit(account);
  const recorded = card ? account.owed : account.balance;
  const gap = (v) => (String(v.balance ?? '').trim() ? parseMoney(v.balance) - recorded : 0);
  const missed = (v) => {
    const change = gap(v);
    if (card) return Math.max(0, change); // owing more can be a purchase that was missed; owing less is only corrected
    if (!change || account.use !== 'everyday') return 0;
    return change > 0 ? change - Math.min(change, Math.max(0, view.loose)) : change - Math.max(change, Math.min(0, view.loose));
  };
  return html`<div class="field"><label for="which">Account</label><span class="select"><select id="which" value=${chosen} onChange=${(e) => setChosen(Number(e.target.value))}>
      ${view.accounts.map((a) => html`<option key=${a.id} value=${a.id}>${a.name}</option>`)}</select><${Icon} name="down" size="18" /></span></div>
    <${Facts} facts=${[[card ? 'Owed in Montra' : 'Balance in Montra', money(recorded)], ['Last checked', fullDate(account.checked)]]} />
    <${Form} key=${chosen} submit="Save Balance" initial=${{ how: 'record' }}
      fields=${[
        { name: 'balance', label: card ? 'Amount Owed in Your Bank App' : 'Balance in Your App or Wallet', kind: 'money', required: true, zero: true, big: true, first: true,
          check: (value) => (parseMoney(value) < account.for_goals ? `Your goals keep ${money(account.for_goals)} here. Withdraw from the goal first.` : '') },
        { name: 'how', label: 'How should we record it?', kind: 'choice', show: (v) => missed(v) !== 0, options: [['record', 'Something I missed'], ['correct', 'Just correct it']] },
      ]}
      onSubmit=${(v) => app.act(`${account.name} updated`, 'POST', `accounts/${chosen}/check`, v)}>
      ${(v) => { const change = gap(v); return String(v.balance ?? '').trim() && !Number.isNaN(change) && html`<div class=${`verdict ${change ? 'wait' : ''}`} role="status">
        <strong>${change ? `${money(Math.abs(change))} ${change < 0 ? 'less' : 'more'} than Montra` : html`<${Icon} name="check" size="20" />It matches`}</strong>
        <p>${!change ? 'Nothing to fix. This account will be marked as checked today.' : account.use === 'savings' ? 'The balance will be corrected.'
          : card ? (change > 0 ? 'You may have missed a purchase, a fee or interest.' : 'What you owe will be corrected. If you paid the card, record it with Pay Card instead.')
          : missed(v) ? (change < 0 ? 'You may have missed an expense or a fee.' : 'You may have missed income or interest.') : 'This matches entries you recorded without an account.'}</p></div>`; }}<//>`;
}

/** A transfer needs somewhere to take money from and somewhere else to put it. */
export const canTransfer = (view) => {
  const sources = view.accounts.filter((a) => !isCredit(a)).length;
  return sources > 1 || (sources === 1 && view.accounts.some((a) => isCredit(a) && a.owed > 0));
};

export function Transfer({ app, from: chosenFrom, to: chosenTo, amount }) {
  const { state, view } = app;
  const by = (id) => view.accounts.find((a) => a.id === Number(id));
  // Money comes out of an account that holds some; it can go to any other, or pay a credit card.
  const sources = view.accounts.filter((a) => !isCredit(a)).sort((a, b) => (a.use === b.use ? 0 : a.use === 'everyday' ? -1 : 1));
  const places = [...sources, ...view.accounts.filter((a) => isCredit(a) && (a.owed > 0 || a.id === chosenTo))];
  const target = by(chosenTo);
  const paying = isCredit(target) ? target : undefined;
  const from = by(chosenFrom) ?? sources.filter((a) => a.use === 'everyday').sort((a, b) => b.balance - a.balance).find((a) => a.id !== chosenTo) ?? sources[0];
  const to = target ?? places.find((a) => a.id !== from.id && a.use === 'savings') ?? places.find((a) => a.id !== from.id);
  if (!from || !to) {
    return html`<p>${paying ? `Add the account you pay ${paying.name} from first, such as your bank or e-wallet.` : 'Add another account first, so there is somewhere to move money to.'}</p>
      <div class="buttons"><button type="button" class="invert" onClick=${() => app.open('account')}>Add Account</button></div>`;
  }
  const optionsOf = (list) => list.map((a) => [a.id, isCredit(a) ? `${a.name}, ${money(a.owed)} owed` : described(a)]);
  return html`<${Form} submit=${paying ? 'Record Payment' : 'Record Transfer'} initial=${{ from_id: from.id, to_id: to.id, amount: amount ?? paying?.owed, date: state.today }}
    fields=${[
      { name: 'from_id', label: paying ? 'Pay From' : 'From', kind: 'select', numeric: true, quiet: true, options: optionsOf(sources) },
      { name: 'to_id', label: paying ? 'Card' : 'To', kind: 'select', numeric: true, quiet: true, options: optionsOf(places), check: (value, v) => (String(value) === String(v.from_id) ? 'Choose a different account.' : '') },
      { name: 'amount', label: 'Amount', kind: 'money', required: true, big: true, check: (value, v) => {
        const source = by(v.from_id);
        const target = by(v.to_id);
        if (isCredit(target) && parseMoney(value) > target.owed) return `You only owe ${money(target.owed)} on this card.`;
        if (parseMoney(value) + (parseMoney(v.fee) || 0) <= source.free) return '';
        return source.for_goals > 0 ? `Only ${money(Math.max(0, source.free))} here is not saved for a goal.` : `${source.name} has ${money(source.free)}.`;
      } },
      { name: 'fee', label: 'Transfer Fee', kind: 'money', zero: true, hint: 'Recorded as an expense.', show: (v) => [v.from_id, v.to_id].some((id) => by(id).use === 'everyday') },
      { name: 'date', label: 'Date', kind: 'date', required: true, latest: state.today, check: notFuture(state.today) },
    ]}
    onSubmit=${(v) => app.act(isCredit(by(v.to_id)) ? `${by(v.to_id).name} payment recorded` : 'Transfer recorded', 'POST', 'transfers', v)} />
  <p class="hint">${paying ? 'The purchases were already recorded as spending, so paying the card is not a new expense.' : 'Moving your own money is not income or an expense.'} This only records what you have already done in your bank or app.</p>`;
}

export const TransferDone = ({ app, transfer }) => html`<${Facts} facts=${[['From', accountName(app.state, transfer.from_id) ?? 'Deleted account'], ['To', accountName(app.state, transfer.to_id) ?? 'Deleted account'], ['Amount', money(transfer.amount)], ['Date', fullDate(transfer.date)]]} />
  <div class="buttons"><button type="button" class="danger" onClick=${() => app.open('confirm', {
    title: 'Delete Transfer?', yes: 'Delete Transfer', no: 'Keep Transfer', busy: 'Deleting…',
    text: `This moves ${money(transfer.amount)} back to ${accountName(app.state, transfer.from_id) ?? 'the first account'}. A fee stays in your transactions.`,
    run: () => app.act('Transfer deleted', 'DELETE', `transfers/${transfer.id}`),
  })}>Delete Transfer</button><button type="button" class="link" onClick=${app.close}>Close</button></div>`;
