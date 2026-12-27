// Signing in, creating an account, first-time setup and account changes.
import { html, useEffect, useRef, useState } from './react.js';
import { Facts, Form, Sheet, api } from './ui.js';
import { emailProblem, passwordProblem, passwordRules, usernameProblem } from './rules.js';
import { Mark, Wordmark } from './brand.js';
import { fullDate, money } from './format.js';

const email = { name: 'email', label: 'Email', kind: 'email', required: true, missing: 'Enter your email address.', autocomplete: 'email', check: emailProblem, max: 254 };
const current = (label = 'Password') => ({ name: 'password', label, kind: 'password', required: true, missing: 'Enter your password.', autocomplete: 'current-password' });
const fresh = (name, label, person) => ({
  name, label, kind: 'password', required: true, missing: 'Enter a password.', autocomplete: 'new-password',
  check: (value, values) => passwordProblem(value, person(values)), rules: (value, values) => passwordRules(value, person(values)),
});

const Frame = ({ title, children }) => html`<div class="entry">
  <div class="entry-brand"><${Wordmark} height="34" /><p>Your money. Your lifestyle.</p><span class="big-coin"><${Mark} size="420" /></span></div>
  <main class="entry-form"><h1>${title}</h1>${children}</main></div>`;

export function Entry({ onEnter, inviteOnly, notice }) {
  const [mode, setMode] = useState('sign-in');
  const [typed, setTyped] = useState('');
  const swap = (next) => { setTyped(document.querySelector('.entry-form form input')?.value.trim() ?? ''); setMode(next); };
  const heading = useRef(true);
  useEffect(() => { if (heading.current) heading.current = false; else document.querySelector('.entry-form input')?.focus(); }, [mode]);

  if (mode === 'recover') {
    return html`<${Frame} title="Forgot your password?">
      <p>Montra can’t send password reset emails yet, so there’s no way to reset it from here.</p>
      <ul class="plain-list"><li>Check the passwords saved in your browser or phone.</li><li>If you’re still signed in on another device, change it there under Profile.</li></ul>
      <button type="button" onClick=${() => setMode('sign-in')}>Back to sign in</button><//>`;
  }
  if (mode === 'sign-in') {
    return html`<${Frame} title="Sign in">
      ${notice && html`<p class="notice" role="status">${notice}</p>`}
      <${Form} key="in" submit="Sign in" busy="Signing in…" initial=${{ login: typed }}
        fields=${[
          { name: 'login', label: 'Username or email', required: true, missing: 'Enter your username or email.', autocomplete: 'username', max: 254 },
          current(), { name: 'remember', label: 'Keep me signed in for 30 days', kind: 'checkbox' },
        ]}
        onSubmit=${async (v) => { await api('POST', 'signin', v); await onEnter(); }} />
      <p><button type="button" class="link" onClick=${() => swap('recover')}>Forgot your password?</button></p>
      <p class="swap">New to Montra? <button type="button" class="link" onClick=${() => swap('create')}>Create an account</button></p>
      <p class="hint">Baon is now Montra. If you had a Baon account, sign in the same way and your records will be here.</p><//>`;
  }
  return html`<${Frame} title="Create an account">
    <${Form} key="up" submit="Create account" busy="Creating account…" initial=${typed.includes('@') ? { email: typed } : { username: typed }}
      fields=${[email,
        { name: 'username', label: 'Username', required: true, missing: 'Choose a username.', autocomplete: 'username', check: usernameProblem, max: 30 },
        fresh('password', 'Password', (v) => v),
        { name: 'confirm', label: 'Type it again', kind: 'password', required: true, missing: 'Type your password again.', autocomplete: 'new-password', check: (v, all) => (v === all.password ? '' : 'The two passwords don’t match.') },
        ...(inviteOnly ? [{ name: 'code', label: 'Invite code', required: true }] : [])]}
      onSubmit=${async ({ confirm, ...v }) => { await api('POST', 'signup', v); await onEnter(); }} />
    <p class="swap">Already have an account? <button type="button" class="link" onClick=${() => swap('sign-in')}>Sign in</button></p><//>`;
}

// ---------- First-time setup. Every step can be skipped. ----------

export function Welcome({ app }) {
  const { state } = app;
  const [step, setStep] = useState(0);
  const [data, setData] = useState({ bills: [], priorities: [] });
  const [failure, setFailure] = useState('');
  const [working, setWorking] = useState(false);
  const heading = useRef();
  useEffect(() => { heading.current?.focus(); window.scrollTo(0, 0); }, [step]);
  const next = (more = {}) => { setData((old) => ({ ...old, ...more })); setStep((n) => n + 1); };
  const skip = html`<button type="button" class="link" onClick=${() => next()}>Skip for now</button>`;
  const run = async (work) => {
    setWorking(true); setFailure('');
    try { await work(); } catch (error) { setFailure(error.message); setWorking(false); }
  };
  const finish = () => run(async () => {
    const { income, cash, bills, goal, basics, priorities } = data;
    const type = income ? (income.repeats === 'irregular' ? 'irregular' : income.repeats) : 'monthly';
    if (income) await api('POST', 'income', income);
    for (const bill of bills) await api('POST', 'bills', { ...bill, repeats: 'monthly', kind: 'bill' });
    if (goal) await api('POST', 'goals', goal);
    const day = income?.repeats === 'monthly' ? Math.min(28, Number(income.next_date.slice(8))) : 1;
    await api('PUT', 'settings', { ...basics, cycle_type: type, cycle_day: day, opening_cash: (cash ?? 0) + (goal?.saved ?? 0), preferences: { priorities }, onboarded: true });
    await app.reload();
  });

  const steps = [
    ['What should we call you?', html`
      <${Form} submit="Continue" initial=${{ currency: 'PHP', ...data.basics }} fields=${[
        { name: 'display_name', label: 'Name', max: 40, autocomplete: 'given-name' },
        { name: 'currency', label: 'Currency', kind: 'select', quiet: true, options: CURRENCY },
      ]} onSubmit=${(basics) => next({ basics })} />
      <div class="notice stacked"><p><strong>Just looking around?</strong> Open Montra with a sample month: ₱35,000 income, bills and two goals. You can clear it any time.</p>
        <button type="button" class="small" disabled=${working} onClick=${() => run(async () => { await api('POST', 'sample'); await app.reload(); })}>Use the sample month</button></div>`],
    ['When does money come in?', html`<${Form} submit="Continue" initial=${{ name: 'Salary', repeats: 'monthly' }} secondary=${skip} fields=${[
      { name: 'name', label: 'Source', required: true, missing: 'Enter a name.', hint: 'Salary, allowance, freelance work or something else.', max: 60 },
      { name: 'amount', label: 'Usual amount', kind: 'money', required: true, missing: 'Enter an amount. A rough one is fine.' },
      { name: 'repeats', label: 'How often', kind: 'select', quiet: true, options: [['monthly', 'Every month'], ['semimonthly', 'Twice a month'], ['weekly', 'Every week'], ['irregular', 'It varies']] },
      { name: 'next_date', label: 'Next expected', kind: 'date', required: true, missing: 'Choose a date.', show: (v) => v.repeats !== 'irregular' },
    ]} onSubmit=${(income) => next({ income })} />`],
    ['How much do you have right now?', html`<${Form} submit="Continue" secondary=${skip} fields=${[
      { name: 'cash', label: 'Cash, bank and e-wallets together', kind: 'money', zero: true, required: true, missing: 'Enter an amount, or skip this.', hint: 'Leave out money you’re saving for something.' },
    ]} onSubmit=${({ cash }) => next({ cash })} />`],
    ['Any monthly bills?', html`
      ${data.bills.length > 0 && html`<${Facts} facts=${data.bills.map((b) => [`${b.name}, ${fullDate(b.due_date)}`, money(b.amount)])} />`}
      <${Form} key=${data.bills.length} submit="Add bill" secondary=${html`<button type="button" class=${data.bills.length ? '' : 'link'} onClick=${() => next()}>${data.bills.length ? 'Continue' : 'Skip for now'}</button>`} fields=${[
        { name: 'name', label: 'Bill', required: true, missing: 'Enter a name.', hint: 'Rent, electricity, load or similar.', max: 60 },
        { name: 'amount', label: 'Amount', kind: 'money', required: true, missing: 'Enter an amount.' },
        { name: 'due_date', label: 'Next due', kind: 'date', required: true, missing: 'Choose a date.' },
      ]} onSubmit=${(bill) => setData((old) => ({ ...old, bills: [...old.bills, bill] }))} />`],
    ['Saving for something?', html`<${Form} submit="Continue" secondary=${skip} fields=${[
      { name: 'name', label: 'Goal', required: true, missing: 'Enter a name.', max: 60 },
      { name: 'target', label: 'Target amount', kind: 'money', required: true, missing: 'Enter a target.' },
      { name: 'saved', label: 'Already saved', kind: 'money' },
      { name: 'plan', label: 'Planned each month', kind: 'money' },
      { name: 'deadline', label: 'Target date', kind: 'date' },
    ]} onSubmit=${(goal) => next({ goal })} />`],
    ['What matters most to you?', html`
      <div class="priorities">${PRIORITIES.map((p) => html`<label class="check" key=${p}><input type="checkbox" checked=${data.priorities.includes(p)}
        onChange=${(e) => setData((old) => ({ ...old, priorities: e.target.checked ? [...old.priorities, p] : old.priorities.filter((x) => x !== p) }))} /><span>${p}</span></label>`)}</div>
      <div class="buttons"><button type="button" class="primary" disabled=${working} onClick=${finish}>${working ? 'Setting up…' : 'Open Montra'}</button></div>
      <p class="hint">You can change all of this later.</p>`],
  ];
  const [title, content] = steps[step];
  return html`<div class="welcome"><header><${Wordmark} height="26" /><button type="button" class="link" onClick=${app.signOut}>Sign out</button></header>
    <main><p class="hint">Step ${step + 1} of ${steps.length}</p><h1 ref=${heading} tabIndex="-1">${title}</h1>${content}
      ${failure && html`<p class="error" role="alert">${failure}</p>`}
      ${step > 0 && html`<button type="button" class="link back" onClick=${() => setStep(step - 1)}>Back</button>`}</main></div>`;
}
const PRIORITIES = ['Paying bills on time', 'Building savings', 'Spending less on small things', 'Clearing installments', 'Keeping some comfort', 'Planning for something big'];
const CURRENCY = [['PHP', 'Philippine peso (₱)'], ['USD', 'US dollar ($)'], ['EUR', 'Euro (€)'], ['GBP', 'British pound (£)'], ['JPY', 'Japanese yen (¥)'], ['SGD', 'Singapore dollar ($)'], ['AUD', 'Australian dollar ($)'], ['CAD', 'Canadian dollar ($)']];

// ---------- Account changes, opened from Profile ----------

export function AccountSheet({ app, name, close }) {
  const { session, state } = app;
  const person = () => ({ username: session.username, email: session.email ?? '' });
  const done = async (message) => { close(); await app.refreshSession(); app.say(message); };
  const forms = {
    name: ['Your name', { submit: 'Save', initial: { display_name: state.settings.display_name }, fields: [{ name: 'display_name', label: 'Name', max: 40 }], onSubmit: async (v) => { await app.act('Name saved', 'PUT', 'settings', v); close(); } }],
    currency: ['Currency', { submit: 'Save', initial: { currency: state.settings.currency }, fields: [{ name: 'currency', label: 'Currency', kind: 'select', quiet: true, options: CURRENCY }], onSubmit: async (v) => { await app.act('Currency changed', 'PUT', 'settings', v); close(); } }],
    email: [session.email ? 'Change email' : 'Add email', { submit: 'Save email', initial: { email: session.email }, fields: [email, current('Your password')], onSubmit: async (v) => { await api('PUT', 'account/email', v); await done('Email saved'); } }],
    password: ['Change password', {
      submit: 'Change password', fields: [current('Current password'), fresh('new_password', 'New password', person),
        { name: 'confirm', label: 'Type it again', kind: 'password', required: true, missing: 'Type your new password again.', autocomplete: 'new-password', check: (v, all) => (v === all.new_password ? '' : 'The two passwords don’t match.') }],
      onSubmit: async ({ confirm, ...v }) => { await api('PUT', 'account/password', v); await done('Password changed. Other devices were signed out.'); },
    }],
    delete: ['Delete your account', { submit: 'Delete my account', busy: 'Deleting…', fields: [current('Your password')], children: html`<p>This permanently removes your account and all your records. It can’t be undone.</p>`, onSubmit: async (v) => { await api('DELETE', 'account', v); close(); await app.refreshSession(); } }],
  };
  const [title, props] = forms[name];
  return html`<${Sheet} title=${title} onClose=${close}><${Form} ...${props} /><//>`;
}
