// The Accounts page: every e-wallet, bank and cash balance, what adds up to net savings, and its forms.
import { html, useState } from './react.js';
import { Badge, Facts, Form, Icon, Section } from './ui.js';
import { fullDate, money, parseMoney, shortDate } from './format.js';
import { daysBetween } from './dates.js';
import { duplicateName, notFuture } from './checks.js';

const TYPES = { ewallet: ['phone', 'E-wallet'], bank: ['accounts', 'Bank'], cash: ['cash', 'Cash'] };
const STALE = 25; // days before a balance is worth checking again

export const accountName = (state, id) => state.accounts.find((a) => a.id === id)?.name;

/** The account used last for this kind of entry (expense, income or bill), or the first everyday one. */
export function usualAccount(state, kind = 'expense') {
  const everyday = state.accounts.filter((a) => a.use === 'everyday');
  const last = state.transactions.find((t) => (t.bill_due ? 'bill' : t.type) === kind && everyday.some((a) => a.id === t.account_id));
  return last?.account_id ?? everyday[0]?.id ?? null;
}

/** A dropdown of accounts for a form. Empty when there are none, so nobody is asked about something they don't use. */
export function accountField(view, use, label, name = 'account_id') {
  const list = view.accounts.filter((a) => a.use === use);
  return list.length ? [{ name, label, kind: 'select', numeric: true, quiet: true,
    options: [...list.map((a) => [a.id, `${a.name}, ${money(a.balance)}`]), ['', 'Not in an account']] }] : [];
}

const Switch = ({ on, label, onChange }) => html`<button type="button" class="switch" role="switch" aria-checked=${on} aria-label=${label} onClick=${onChange}><i>${on && html`<${Icon} name="tick" size="14" />`}</i></button>`;

function Account({ app, a }) {
  const goals = app.state.goals.filter((g) => g.account_id === a.id).map((g) => g.name);
  const age = daysBetween(a.checked, app.state.today);
  const toggle = () => app.act(`${a.name} ${a.counted ? 'left out of' : 'counted in'} net savings`, 'PUT', `accounts/${a.id}`, { counted: !a.counted }).catch((error) => app.say(error.message));
  return html`<li class=${`row ${a.counted ? '' : 'off'}`}><${Badge} icon=${TYPES[a.type][0]} />
    <button type="button" class="plain grow" onClick=${() => app.open('account', { account: a })}><strong>${a.name}</strong><b class="sr">Edit</b>
      <small class=${age > STALE ? 'soon' : ''}>${age > STALE ? `Last checked ${shortDate(a.checked)}` : goals.length ? `For ${goals.join(', ')}` : TYPES[a.type][1]}</small></button>
    <span class="num">${money(a.balance)}</span>
    <${Switch} on=${Boolean(a.counted)} label=${`Count ${a.name} in net savings`} onChange=${toggle} /></li>`;
}

export function Accounts({ app }) {
  const { state, view } = app;
  if (!view.accounts.length) {
    return html`<div class="blank"><${Badge} icon="accounts" /><h2>See all your money in one place</h2>
      <p>Add your e-wallets, banks and cash. Choose which ones count toward your net savings.</p>
      <button type="button" class="primary" onClick=${() => app.open('account')}>Add Your First Account</button></div>`;
  }
  const group = (use, title, loose, looseText) => {
    const list = view.accounts.filter((a) => a.use === use);
    if (!list.length && !loose) return null;
    const total = list.reduce((n, a) => n + a.balance, 0) + loose;
    return html`<${Section} title=${html`${title} <span class="num">${money(total)}</span>`} action=${html`<span class="hint">Count in net</span>`}>
      <ul class="rows accounts">${list.map((a) => html`<${Account} key=${a.id} app=${app} a=${a} />`)}
        ${loose !== 0 && html`<li class="row"><${Badge} icon="coin" /><span class="grow"><strong>Not in an account</strong><small>${looseText}</small></span><span class="num">${money(loose)}</span><span class="switch-gap" /></li>`}</ul><//>`;
  };
  return html`<div class="split accounts-page"><div>
      ${group('savings', 'Savings', view.loose_goals, 'Goal money. Edit the goal to choose where it is kept.')}
      ${group('everyday', 'Everyday', view.loose, view.loose < 0 ? 'Spending recorded without an account' : 'Part of your balance with no account yet')}
      ${state.transfers.length > 0 && html`<${Section} title="Recent Transfers"><ul class="rows">${state.transfers.slice(0, 4).map((t) => html`<li key=${t.id}><button type="button" class="row" onClick=${() => app.open('transfer-done', { transfer: t })}>
        <span class="grow"><strong>${accountName(state, t.from_id) ?? 'Deleted account'} to ${accountName(state, t.to_id) ?? 'deleted account'}</strong><small>${shortDate(t.date)}</small></span><span class="num">${money(t.amount)}</span></button></li>`)}</ul><//>`}
    </div>
    <aside><section class="net" aria-labelledby="net"><h2 id="net">Net Savings</h2>
      <p class="figure num" aria-live="polite">${money(view.net)}</p>
      <p class="lead">${view.accounts.filter((a) => a.counted).length} of ${view.accounts.length} accounts counted</p>
      <${Facts} facts=${[['All your money', money(view.all_money)], ['Not counted', money(-view.not_counted)], [`Bills due by ${shortDate(view.until)}`, money(-view.reserved)]]} />
      <p class="hint">Turn off money you are holding for someone else. It stays on your list, and what you can spend does not change.</p></section></aside></div>`;
}

/** The short version on Home. */
export function NetSavings({ app }) {
  const { view } = app;
  const { net_savings_part: savings, net_everyday_part: everyday } = view;
  return html`<${Section} title="Net Savings" class="net" action=${html`<button type="button" class="link" onClick=${() => app.go('accounts')}>Accounts</button>`}>
    <p class="figure num">${money(view.net)}</p><p class="lead">After bills due by ${shortDate(view.until)}</p>
    ${savings > 0 && everyday > 0 && html`<div class="stack-bar" aria-hidden="true"><i class="gold" style=${{ flexGrow: savings }} /><i class="brand" style=${{ flexGrow: everyday }} /></div>`}
    <ul class="key"><li><i class="gold" /><span class="grow">Savings</span><span class="num">${money(savings)}</span></li>
      <li><i class="brand" /><span class="grow">Everyday money</span><span class="num">${money(everyday)}</span></li></ul><//>`;
}

// ---------- Forms ----------

export function AccountForm({ app, account = {} }) {
  const { state, view } = app;
  const editing = Boolean(account.id);
  const unplaced = view.goals.filter((g) => g.account_id == null);
  const savings = (v) => (editing ? account.use : v.use) === 'savings';
  const save = ({ balance, use, ...v }) => {
    const goal_ids = unplaced.filter((g) => v[`goal_${g.id}`]).map((g) => g.id);
    const body = { name: v.name, type: v.type, counted: v.counted, goal_ids };
    return app.act(editing ? 'Changes saved' : `${v.name.trim()} added`, editing ? 'PUT' : 'POST', `accounts${editing ? `/${account.id}` : ''}`, editing ? body : { ...body, use, balance });
  };
  return html`<${Form} submit=${editing ? 'Save Changes' : 'Add Account'}
    initial=${{ type: 'ewallet', use: 'savings', ...account, counted: account.counted !== 0 }}
    fields=${[
      { name: 'type', label: 'Account Type', kind: 'choice', options: Object.entries(TYPES).map(([id, [, label]]) => [id, label]) },
      { name: 'name', label: 'Account Name', required: true, max: 40, hint: 'For example, GCash or BPI Payroll.', check: duplicateName(state.accounts, 'an account', account.id) },
      ...(editing ? [] : [
        { name: 'balance', label: 'Current Balance', kind: 'money', required: true, zero: true },
        { name: 'use', label: 'What is it for?', kind: 'choice', options: [['savings', 'Savings'], ['everyday', 'Everyday']] },
      ]),
      ...unplaced.map((g) => ({ name: `goal_${g.id}`, label: `Keeps my ${g.name} money (${money(g.saved)})`, kind: 'checkbox', show: savings })),
      { name: 'counted', label: 'Count in net savings', kind: 'checkbox', hint: 'Turn off if you are holding this money for someone else.' },
    ]}
    onSubmit=${save}
    remove=${editing && {
      what: 'Account', question: account.use === 'everyday' ? `Delete ${account.name}? Its money stays in your balance, without an account.`
        : `Delete ${account.name}? ${account.free > 0 ? `${money(account.free)} that isn’t for a goal will no longer be counted.` : 'Money saved for your goals stays with them.'}`,
      run: () => app.act(`${account.name} deleted`, 'DELETE', `accounts/${account.id}`),
    }}>${(v) => (editing ? html`<p class="hint">Balance: ${money(account.balance)}. <button type="button" class="link" onClick=${() => app.open('check-balance', { id: account.id })}>Update balance</button></p>`
      : html`<p class="hint">${savings(v) ? 'Savings are kept apart from what you can spend.'
        : view.loose > 0 ? `${money(view.loose)} of your balance is not in an account yet, so this comes from that first.` : 'This is used for your bills and what you can spend.'}</p>`)}<//>
  ${!editing && html`<p class="hint">Montra never needs your account number, PIN or password. You enter the balance yourself.</p>`}`;
}

/** Compares what Montra recorded with the real balance. */
export function CheckBalance({ app, id }) {
  const { view } = app;
  const [chosen, setChosen] = useState(id ?? [...view.accounts].sort((a, b) => (a.checked < b.checked ? -1 : 1))[0].id);
  const account = view.accounts.find((a) => a.id === chosen);
  // Money without an account explains part of a difference, so only the rest can be a missed entry.
  const gap = (v) => (String(v.balance ?? '').trim() ? parseMoney(v.balance) - account.balance : 0);
  const missed = (v) => {
    const change = gap(v);
    if (!change || account.use !== 'everyday') return 0;
    return change > 0 ? change - Math.min(change, Math.max(0, view.loose)) : change - Math.max(change, Math.min(0, view.loose));
  };
  return html`<div class="field"><label for="which">Account</label><span class="select"><select id="which" value=${chosen} onChange=${(e) => setChosen(Number(e.target.value))}>
      ${view.accounts.map((a) => html`<option key=${a.id} value=${a.id}>${a.name}</option>`)}</select><${Icon} name="down" size="18" /></span></div>
    <${Facts} facts=${[['Balance in Montra', money(account.balance)], ['Last checked', fullDate(account.checked)]]} />
    <${Form} key=${chosen} submit="Save Balance" initial=${{ how: 'record' }}
      fields=${[
        { name: 'balance', label: 'Balance in Your App or Wallet', kind: 'money', required: true, zero: true, big: true, first: true,
          check: (value) => (parseMoney(value) < account.for_goals ? `Your goals keep ${money(account.for_goals)} here. Withdraw from the goal first.` : '') },
        { name: 'how', label: 'How should we record it?', kind: 'choice', show: (v) => missed(v) !== 0, options: [['record', 'Something I missed'], ['correct', 'Just correct it']] },
      ]}
      onSubmit=${(v) => app.act(`${account.name} updated`, 'POST', `accounts/${chosen}/check`, v)}>
      ${(v) => { const change = gap(v); return String(v.balance ?? '').trim() && !Number.isNaN(change) && html`<div class=${`verdict ${change ? 'wait' : ''}`} role="status">
        <strong>${change ? `${money(Math.abs(change))} ${change < 0 ? 'less' : 'more'} than Montra` : html`<${Icon} name="check" size="20" />It matches`}</strong>
        <p>${!change ? 'Nothing to fix. This account will be marked as checked today.' : account.use === 'savings' ? 'The balance will be corrected.'
          : missed(v) ? (change < 0 ? 'You may have missed an expense or a fee.' : 'You may have missed income or interest.') : 'This matches entries you recorded without an account.'}</p></div>`; }}<//>`;
}

export function Transfer({ app }) {
  const { state, view } = app;
  const all = [...view.accounts].sort((a, b) => (a.use === b.use ? 0 : a.use === 'everyday' ? -1 : 1));
  const from = all[0];
  const to = view.accounts.find((a) => a.id !== from.id && a.use === 'savings') ?? all.find((a) => a.id !== from.id);
  const options = all.map((a) => [a.id, `${a.name}, ${money(a.balance)}`]);
  const by = (id) => view.accounts.find((a) => a.id === Number(id));
  return html`<${Form} submit="Record Transfer" initial=${{ from_id: from.id, to_id: to.id, date: state.today }}
    fields=${[
      { name: 'from_id', label: 'From', kind: 'select', numeric: true, quiet: true, options },
      { name: 'to_id', label: 'To', kind: 'select', numeric: true, quiet: true, options, check: (value, v) => (String(value) === String(v.from_id) ? 'Choose a different account.' : '') },
      { name: 'amount', label: 'Amount', kind: 'money', required: true, big: true, check: (value, v) => {
        const source = by(v.from_id);
        if (parseMoney(value) + (parseMoney(v.fee) || 0) <= source.free) return '';
        return source.for_goals > 0 ? `Only ${money(Math.max(0, source.free))} here is not saved for a goal.` : `${source.name} has ${money(source.free)}.`;
      } },
      { name: 'fee', label: 'Transfer Fee', kind: 'money', zero: true, hint: 'Recorded as an expense.', show: (v) => [v.from_id, v.to_id].some((id) => by(id).use === 'everyday') },
      { name: 'date', label: 'Date', kind: 'date', required: true, latest: state.today, check: notFuture(state.today) },
    ]}
    onSubmit=${(v) => app.act('Transfer recorded', 'POST', 'transfers', v)} />
  <p class="hint">Moving your own money is not income or an expense. This only records a transfer you have made.</p>`;
}

export const TransferDone = ({ app, transfer }) => html`<${Facts} facts=${[['From', accountName(app.state, transfer.from_id) ?? 'Deleted account'], ['To', accountName(app.state, transfer.to_id) ?? 'Deleted account'], ['Amount', money(transfer.amount)], ['Date', fullDate(transfer.date)]]} />
  <${Form} danger fields=${[]} submit="Delete Transfer" secondary=${html`<button type="button" class="link" onClick=${app.close}>Keep Transfer</button>`}
    onSubmit=${() => app.act('Transfer deleted', 'DELETE', `transfers/${transfer.id}`)} />
  <p class="hint">Deleting it puts the money back in the first account. A fee stays in your transactions.</p>`;
