// The assistant's conversation and what sits beside it.
import { html, useEffect, useRef, useState } from './react.js';
import { Badge, Facts, Icon } from './ui.js';
import { allowed, answer, fromSuggestion, suggestions } from './assistant.js';
import { Mark } from './brand.js';
import { cover, money, moneyInput, parseMoney, shortDate, symbol } from './format.js';
import { purchase } from './money.js';
import { balanceUnknown, transactionWarning } from './checks.js';
import { accountName, usualAccount } from './accounts-page.js';

/** Suggestions lead somewhere the person can review. Nothing here saves on its own. */
export function doAction(app, action) {
  if (action.type === 'plans') return app.open('plans', { action });
  if (action.type === 'category') return app.open('category', { category: app.state.categories.find((c) => c.id === action.id) });
  if (action.type === 'goal') return app.open('goal', { goal: app.state.goals.find((g) => g.id === action.id) });
  if (action.type === 'new-goal') return app.open('goal');
  if (action.type === 'bills') return app.open('bills');
  if (action.type === 'lifestyle') return app.open('lifestyle');
  return app.go(action.to, action.tab);
}

function PurchaseCheck({ app, price, payments }) {
  const [form, setForm] = useState({ price: moneyInput(price), fees: '', payments: String(payments) });
  const set = (name) => (event) => setForm({ ...form, [name]: event.target.value });
  const cost = parseMoney(form.price);
  const count = Math.floor(Number(form.payments));
  const fine = cost > 0 && count >= 1 && count <= 60;
  const result = fine && purchase(app.state, { price: cost, fees: parseMoney(form.fees) || 0, payments: count });
  const id = useRef(`check-${Math.random().toString(36).slice(2)}`).current;
  return html`<div class="check-purchase">
    <div class="trio">
      <div><label for=${`${id}-p`}>Price (${symbol()})</label><input id=${`${id}-p`} inputMode="decimal" value=${form.price} onChange=${set('price')} /></div>
      <div><label for=${`${id}-f`}>Fees (${symbol()})</label><input id=${`${id}-f`} inputMode="decimal" placeholder="Not given" value=${form.fees} onChange=${set('fees')} /></div>
      <div><label for=${`${id}-n`}>Payments</label><input id=${`${id}-n`} inputMode="numeric" value=${form.payments} onChange=${set('payments')} /></div>
    </div>
    ${result ? html`<${Facts} facts=${count === 1 ? [
        ['Total', money(result.total)], ['Safe to spend now', money(result.safe_before)], ['After buying', money(result.safe_after)], ['Left per day', money(result.per_day_after)],
      ] : [
        ['Monthly payment', money(result.first)], ['For', `${count} months`], ['Total payment', money(result.total)],
        ...(result.monthly_before != null ? [['Everyday money each month', `${money(result.monthly_before)} now, ${money(result.monthly_after)} with this`]] : []),
      ]} />
      ${!form.fees && count > 1 && html`<p class="hint">No fees included. Ask the seller, then add them above.</p>`}
      ${count > 1 && html`<button type="button" class="small" onClick=${() => app.open('bill', { bill: { kind: 'installment', price: cost, fees: parseMoney(form.fees) || undefined, payments: count } })}>Add Installment</button>`}`
      : html`<p class="hint">Enter a price and 1 to 60 payments.</p>`}
  </div>`;
}

function Reply({ app, message, update }) {
  const { action } = message;
  const account = usualAccount(app.state, action?.type === 'pay' ? 'bill' : action?.draft?.type);
  const confirm = async () => {
    update({ busy: true, failure: '' });
    try {
      if (action.type === 'pay') await app.act(`${action.name} payment recorded`, 'POST', `bills/${action.id}/pay`, { amount: action.amount, date: action.date, account_id: account });
      else await app.act(action.label === 'Add Income' ? 'Income added' : 'Expense added', 'POST', 'transactions', { ...action.draft, account_id: account });
      update({ busy: false, done: 'Recorded' });
    } catch (error) { update({ busy: false, failure: error.message }); }
  };
  const warning = !message.done && action?.type === 'transaction' && transactionWarning(app.state, app.view, { ...action.draft, account_id: account, amount: moneyInput(action.draft.amount) });
  const saves = action && ['transaction', 'pay'].includes(action.type);
  return html`<li class="reply"><i class="avatar" aria-hidden="true"><${Mark} size="22" /></i><span class="sr">Montra: </span><p>${cover(message.text)}</p>
    <${Facts} facts=${[...(message.facts ?? []).map(([label, value]) => [label, cover(value)]), ...(account && ['transaction', 'pay'].includes(action?.type) ? [[action.draft?.type === 'income' ? 'Received in' : 'Paid with', accountName(app.state, account)]] : [])]} />
    ${message.purchase && html`<${PurchaseCheck} app=${app} ...${message.purchase} />`}
    ${warning && html`<p class="warning"><${Icon} name="alert" size="16" /><span>${warning}</span></p>`}
    ${message.failure && html`<p class="error" role="alert">${message.failure}</p>`}
    ${message.done ? html`<p class="done">${message.done}</p>` : action && html`<div class="buttons">
      ${saves ? html`
        ${!action.unsure && html`<button type="button" class="small primary" disabled=${message.busy} onClick=${confirm}>${action.label}</button>`}
        ${action.type === 'transaction' && html`<button type="button" class="small" onClick=${() => { app.open('transaction', { draft: action.draft }); update({ done: 'Opened for editing' }); }}>${action.unsure ? 'Review and Add' : 'Edit'}</button>`}
        <button type="button" class="link" onClick=${() => update({ done: 'Dismissed' })}>Dismiss</button>`
      : html`<button type="button" class="small" onClick=${() => doAction(app, action)}>${action.label}</button>`}</div>`}
  </li>`;
}

const EXAMPLES = ['I spent ₱250 on food today', 'Can I afford a ₱7,000 purchase?', 'Help me save ₱5,000 this month', 'What bills are coming up?'];

const add = ({ setChat }, question, reply) => setChat((old) => [...old, { from: 'you', text: question }, { from: 'montra', ...reply }].slice(-60));

export function Chat({ app }) {
  const { view, chat, setChat } = app;
  const [text, setText] = useState('');
  const end = useRef();
  useEffect(() => { if (chat.length) end.current?.scrollIntoView({ block: 'nearest' }); }, [chat.length]);
  const send = (value) => {
    if (!value.trim()) return;
    add(app, value.trim(), answer(value, app.state, view));
    setText('');
  };
  return html`<div class="chat">
    <div class="talk">
      ${!chat.length && html`<div class="hello"><h2>What do you want to do?</h2>
        ${view.safe >= 0 && !balanceUnknown(app.state) && html`<p>You can spend ${money(view.safe)} until ${shortDate(view.until)}.</p>`}
        <ul>${EXAMPLES.map((example) => html`<li key=${example}><button type="button" onClick=${() => send(example)}>${example}</button></li>`)}</ul></div>`}
      <ol class="messages" aria-live="polite">${chat.map((m, i) => (m.from === 'you'
        ? html`<li class="you" key=${i}><span class="sr">You: </span>${cover(m.text)}</li>`
        : html`<${Reply} key=${i} app=${app} message=${m} update=${(change) => setChat((old) => old.map((x, n) => (n === i ? { ...x, ...change } : x)))} />`))}</ol>
      <div ref=${end} />
    </div>
    <div class="ask">
      <form onSubmit=${(e) => { e.preventDefault(); send(text); }}>
        <label class="sr" for="ask">Tell or ask Montra</label>
        <input id="ask" value=${text} maxLength="300" autoComplete="off" enterKeyHint="send" placeholder="Tell or ask Montra" onChange=${(e) => setText(e.target.value)} />
        <button class="primary icon-button" aria-label="Send"><${Icon} name="send" /></button>
      </form>
      <p class="hint">Answers come from your own records, not an AI service. Nothing changes until you confirm.</p>
    </div>
  </div>`;
}

export function ForYou({ app }) {
  const ideas = suggestions(app.state, app.view);
  return ideas.length > 0 && html`<section class="for-you"><div class="section-head"><h2>For You</h2></div>
    <ul>${ideas.map((item) => html`<li key=${item.id}><button type="button" onClick=${() => add(app, item.title, fromSuggestion(item))}><${Badge} name=${item.topic} /><span class="grow">${item.title}</span><${Icon} name="next" size="16" /></button></li>`)}</ul></section>`;
}

export function WhatICanUse({ app }) {
  const [failure, setFailure] = useState('');
  const topics = [['history', 'Spending history'], ['bills', 'Bills and due dates'], ['goals', 'Goals'], ['lifestyle', 'Meals and commute']];
  const { preferences } = app.state.settings;
  const set = async (topic, on) => {
    setFailure('');
    try { await app.act('Preferences saved', 'PUT', 'settings', { preferences: { use: { ...preferences.use, [topic]: on } } }); } catch (error) { setFailure(error.message); }
  };
  const on = topics.filter(([topic]) => allowed(app.state, topic)).length;
  return html`<section class="access"><details><summary><span class="grow">Data Access</span><small>${on} of ${topics.length} on</small></summary>
    <p class="hint">What Montra may look at when it answers.</p>
    ${topics.map(([topic, label]) => html`<label class="check" key=${topic}><input type="checkbox" checked=${allowed(app.state, topic)} onChange=${(e) => set(topic, e.target.checked)} /><span>${label}</span></label>`)}
    ${failure && html`<p class="error" role="alert">${failure}</p>`}
    <button type="button" class="link" onClick=${() => app.open('lifestyle')}>Edit lifestyle preferences</button></details></section>`;
}
