// The assistant's conversation and what sits beside it.
import { html, useEffect, useRef, useState } from './react.js';
import { Badge, Facts, Icon } from './ui.js';
import { allowed, answer, fromSuggestion, outdated, redraft, suggestions, examples } from './assistant.js';
import { Mark } from './brand.js';
import { cover, money, moneyInput, parseMoney, shortDate, symbol } from './format.js';
import { purchase } from './money.js';
import { balanceUnknown, payingWarning, transactionWarning } from './checks.js';
import { accountName, usualAccount } from './accounts-page.js';

/** Suggestions lead somewhere the person can review. Nothing here saves on its own. */
export function doAction(app, action) {
  if (action.type === 'plans') return app.open('plans', { action });
  if (action.type === 'open') {
    // Looked up when it is pressed, because it may have changed or been deleted since the reply was written.
    const { state, view } = app;
    const list = { bill: state.bills, goal: view.goals, income: state.income, account: view.accounts, transaction: state.transactions }[action.find];
    const item = list?.find((x) => x.id === action.id);
    if (list && !item) return app.say('That was deleted, so it can’t be opened.');
    const props = { bill: { bill: item }, goal: { goal: item }, income: { source: item }, account: { id: action.id }, transaction: { draft: item } }[action.find];
    return app.open(action.sheet, { ...props, ...action.props });
  }
  if (action.type === 'category') {
    const category = app.state.categories.find((c) => c.id === action.id);
    return category ? app.open('category', { category: { ...category, ...(action.plan ? { plan: action.plan, plan_every: action.every } : {}) } }) : app.say('That category was deleted.');
  }
  if (action.type === 'goal') return app.open('goal', { goal: app.state.goals.find((g) => g.id === action.id) });
  if (action.type === 'new-goal') return app.open('goal');
  if (action.type === 'bills') return action.bill && Object.keys(action.bill).length > 1 ? app.open('bill', { bill: action.bill }) : app.open('bills');
  if (action.type === 'lifestyle' || action.type === 'autoplan') return app.open(action.type);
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

const SAVES = ['transaction', 'pay', 'receive'];
const CHANGED = 'Changed below';

/** The account an entry goes with: the one that was named, or the one used last. */
const accountOf = (app, action) => {
  const chosen = action.account_id ?? action.draft?.account_id;
  if (chosen != null && app.state.accounts.some((a) => a.id === chosen)) return chosen;
  return usualAccount(app.state, action.type === 'pay' ? 'bill' : action.type === 'receive' ? 'income' : action.draft?.type);
};
const leftNow = (what) => (view) => `${what}. ${view.safe >= 0 ? `You can spend ${money(view.safe)}` : `You are short by ${money(-view.safe)}`}`;

/** Saves what a reply drafted, once. */
async function record(app, message, update) {
  const { action } = message;
  if (message.busy || message.done) return;
  const problem = outdated(action, app.state);
  if (problem) { update({ failure: problem }); return; }
  update({ busy: true, failure: '' });
  const account_id = accountOf(app, action);
  try {
    const text = action.type === 'pay' ? await app.act(leftNow(`${action.name} payment recorded`), 'POST', `bills/${action.id}/pay`, { amount: action.amount, date: action.date, account_id })
      : action.type === 'receive' ? await app.act(leftNow(`${action.name} added`), 'POST', `income/${action.id}/receive`, { amount: action.amount, date: action.date, account_id })
        : await app.act(leftNow(action.draft.type === 'income' ? 'Income added' : 'Expense added'), 'POST', 'transactions', { ...action.draft, account_id });
    update({ busy: false, done: text });
  } catch (error) { update({ busy: false, failure: error.message }); }
}

function Reply({ app, message, update, ask, latest }) {
  const { action } = message;
  const saves = action && SAVES.includes(action.type);
  const account = saves ? accountOf(app, action) : null;
  const open = saves && !message.done;
  const warning = open && (action.type === 'transaction' ? transactionWarning(app.state, app.view, { ...action.draft, account_id: account, amount: moneyInput(action.draft.amount) }) : action.type === 'pay' ? payingWarning(app.view, account, action.amount) : '');
  // The categories used most come first.
  const uses = (id) => app.state.transactions.filter((t) => t.category_id === id).length;
  const categories = open && action.unsure ? [...app.state.categories].sort((a, b) => uses(b.id) - uses(a.id)).slice(0, 8) : [];
  const edit = () => {
    update({ done: 'Opened for editing' });
    // Closing the form without saving brings the draft back.
    app.open('transaction', { draft: { ...action.draft, account_id: account }, after: () => update({ done: '' }) });
  };
  if (message.done === CHANGED) return html`<li class="reply"><p class="done">${message.facts[0]?.[1]} changed below</p></li>`;
  return html`<li class="reply"><i class="avatar" aria-hidden="true"><${Mark} size="22" /></i><span class="sr">Montra: </span><p>${cover(message.text)}</p>
    ${message.facts?.length > 0 || account ? html`<${Facts} facts=${[...(message.facts ?? []).map(([label, value]) => [label, cover(value)]), ...(account ? [[action.type === 'receive' || action.draft?.type === 'income' ? 'Received in' : 'Paid with', accountName(app.state, account)]] : [])]} />` : ''}
    ${message.purchase && html`<${PurchaseCheck} app=${app} ...${message.purchase} />`}
    ${warning && html`<p class="warning"><${Icon} name="alert" size="16" /><span>${warning}</span></p>`}
    ${message.failure && html`<p class="error" role="alert">${message.failure}</p>`}
    ${categories.length > 0 && html`<div class="picks" role="group" aria-label="Category">${categories.map((c) => html`<button type="button" class="small" key=${c.id} onClick=${() => update(redraft(app.state, { ...action.draft, category_id: c.id }))}>${c.name}</button>`)}</div>`}
    ${message.done ? html`<p class="done">${cover(message.done)}</p>` : action && html`<div class="buttons">
      ${saves ? html`
        ${!action.unsure && html`<button type="button" class="small primary" disabled=${message.busy} onClick=${() => record(app, message, update)}>${message.busy ? 'Saving…' : action.label}</button>`}
        ${action.type === 'transaction' && html`<button type="button" class="small" disabled=${message.busy} onClick=${edit}>Edit</button>`}
        <button type="button" class="link" disabled=${message.busy} onClick=${() => update({ done: 'Not recorded' })}>Dismiss</button>`
      : html`<button type="button" class="small" onClick=${() => doAction(app, action)}>${action.label}</button>`}</div>`}
    ${latest && message.next?.length > 0 && html`<div class="picks" role="group" aria-label="Try asking">${message.next.map((text) => html`<button type="button" class="small" key=${text} onClick=${() => ask(text)}>${text}</button>`)}</div>`}
  </li>`;
}

let made = 0;
const entry = (message) => ({ ...message, id: ++made }); // a number of its own, so a late answer can't land on another message
const add = ({ setChat }, question, { more = [], ...reply }) => setChat((old) => [...old, entry({ from: 'you', text: question, quick: Boolean(reply.quick || (reply.dismiss && !reply.action)) }), ...[reply, ...more].map((m) => entry({ from: 'montra', ...m }))].slice(-60));

export function Chat({ app }) {
  const { view, chat, setChat } = app;
  const [text, setText] = useState('');
  const end = useRef();
  // The newest reply is shown whole. When it is taller than the screen, it starts at the question instead.
  useEffect(() => {
    if (!chat.length) return;
    end.current?.scrollIntoView({ block: 'end' });
    const question = [...document.querySelectorAll('.messages .you')].at(-1);
    if (question && question.getBoundingClientRect().top < parseFloat(getComputedStyle(question).scrollMarginTop)) question.scrollIntoView({ block: 'start' });
  }, [chat.length]);
  const update = (id) => (change) => setChat((old) => old.map((m) => (m.id === id ? { ...m, ...change } : m)));
  const send = (value) => {
    const typed = value.trim();
    if (!typed) return;
    setText('');
    // The newest reply, or the oldest draft still open when one message held several things. A "yes" or "no" doesn't start over.
    const start = chat.findLastIndex((m) => m.from === 'you' && !m.quick) + 1;
    const replies = chat.slice(start);
    const last = replies.find((m) => m.action && SAVES.includes(m.action.type) && !m.done) ?? replies.at(-1);
    if (last?.busy) return;
    const reply = answer(typed, app.state, view, last ?? null);
    if (reply.confirm) {
      setChat((old) => [...old, entry({ from: 'you', text: typed, quick: true })].slice(-60));
      record(app, last, update(last.id));
      return;
    }
    if (reply.dismiss) update(last.id)({ done: reply.action ? CHANGED : 'Not recorded' });
    add(app, typed, reply);
  };
  const latest = chat.at(-1)?.id;
  return html`<div class="chat">
    <div class="talk">
      ${!chat.length && html`<div class="hello"><h2>What do you want to do?</h2>
        ${view.safe >= 0 && !balanceUnknown(app.state) && html`<p>You can spend ${money(view.safe)} until ${shortDate(view.until)}.</p>`}
        <ul>${examples(app.state.settings.currency).map((example) => html`<li key=${example}><button type="button" onClick=${() => send(example)}>${example}</button></li>`)}</ul></div>`}
      <ol class="messages" aria-live="polite">${chat.map((m) => (m.from === 'you'
        ? html`<li class="you" key=${m.id}><span class="sr">You: </span>${cover(m.text)}</li>`
        : html`<${Reply} key=${m.id} app=${app} message=${m} update=${update(m.id)} ask=${send} latest=${m.id === latest} />`))}</ol>
      <div class="talk-end" ref=${end} />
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
