// Signing in, creating an account, first-time setup and account changes.
import { html, useEffect, useRef, useState } from './react.js';
import { Badge, Form, Icon, Sheet, api } from './ui.js';
import { BillPicker } from './billpicker.js';
import { INCOME_SOURCES, goalFields, goalName, nameOf, pick } from './choices.js';
import { emailProblem, passwordProblem, passwordRules, usernameProblem } from './rules.js';
import { Mark, Wordmark } from './brand.js';

const email = { name: 'email', label: 'Email Address', kind: 'email', required: true, noSpaces: true, autocomplete: 'email', check: emailProblem, max: 254 };
const current = (label = 'Password') => ({ name: 'password', label, kind: 'password', required: true, autocomplete: 'current-password' });
const fresh = (name, label, person) => ({
  name, label, kind: 'password', required: true, noSpaces: true, autocomplete: 'new-password',
  check: (value, values) => passwordProblem(value, person(values)), rules: passwordRules,
});
const confirm = (of) => ({
  name: 'confirm', label: 'Confirm Password', kind: 'password', required: true, noSpaces: true, autocomplete: 'new-password',
  check: (value, values) => (value === values[of] ? '' : 'Passwords do not match.'),
});

const Frame = ({ title, children }) => html`<div class="entry">
  <div class="entry-brand"><${Wordmark} height="34" /><p>Your money. Your lifestyle.</p><div class="art" aria-hidden="true"><span class="coin-a"><${Mark} size="250" /></span><span class="coin-b"><${Mark} size="120" /></span><span class="coin-c"><${Mark} size="74" /></span>
    <span class="slip slip-a"><i class="badge gold"><${Icon} name="income" size="20" /></i>Payday</span><span class="slip slip-b"><i class="badge wine"><${Icon} name="bill" size="20" /></i>Bills covered</span><span class="slip slip-c"><i class="badge teal"><${Icon} name="plane" size="20" /></i>Next trip</span></div></div>
  <main class="entry-form"><h1>${title}</h1>${children}</main></div>`;

export function Entry({ onEnter, inviteOnly, notice }) {
  const [mode, setMode] = useState('sign-in');
  const [typed, setTyped] = useState('');
  const swap = (next) => { setTyped(document.querySelector('.entry-form form input')?.value.trim() ?? ''); setMode(next); };
  const heading = useRef(true);
  useEffect(() => { if (heading.current) heading.current = false; else document.querySelector('.entry-form input')?.focus(); }, [mode]);

  if (mode === 'recover') {
    return html`<${Frame} title="Forgot Password">
      <p>Montra can’t send password reset emails yet, so there’s no way to reset it from here.</p>
      <ul class="plain-list"><li>Check the passwords saved in your browser or phone.</li><li>If you’re still signed in on another device, change it there under Profile.</li></ul>
      <button type="button" onClick=${() => setMode('sign-in')}>Back to Sign In</button><//>`;
  }
  if (mode === 'sign-in') {
    return html`<${Frame} title="Sign In">
      ${notice && html`<p class="notice" role="status">${notice}</p>`}
      <${Form} key="in" submit="Sign In" busy="Signing in…" initial=${{ login: typed }}
        fields=${[
          { name: 'login', label: 'Username or Email Address', required: true, noSpaces: true, autocomplete: 'username', max: 254 },
          current(), { name: 'remember', label: 'Remember me for 30 days', kind: 'checkbox' },
        ]}
        onSubmit=${async (v) => { await api('POST', 'signin', v); await onEnter(); }} />
      <p><button type="button" class="link" onClick=${() => swap('recover')}>Forgot Password?</button></p>
      <p class="swap">Don’t have an account? <button type="button" class="link" onClick=${() => swap('create')}>Create Account</button></p>
      <p class="hint">Baon is now Montra. If you had a Baon account, sign in the same way and your records will be here.</p><//>`;
  }
  return html`<${Frame} title="Create Account">
    <${Form} key="up" submit="Create Account" busy="Creating account…" initial=${typed.includes('@') ? { email: typed } : { username: typed }}
      fields=${[email,
        { name: 'username', label: 'Username', required: true, noSpaces: true, autocomplete: 'username', check: usernameProblem, max: 30 },
        fresh('password', 'Password', (v) => v),
        confirm('password'),
        ...(inviteOnly ? [{ name: 'code', label: 'Invite Code', required: true }] : [])]}
      onSubmit=${async ({ confirm: again, ...v }) => { await api('POST', 'signup', v); await onEnter(); }} />
    <p class="swap">Already have an account? <button type="button" class="link" onClick=${() => swap('sign-in')}>Sign In</button></p><//>`;
}

// ---------- First-time setup. Every step can be skipped. ----------

const STEPS = ['Profile', 'Income', 'Balance', 'Bills', 'Savings', 'Priorities'];

export function Welcome({ app }) {
  const { state } = app;
  const [step, setStep] = useState(0);
  const [data, setData] = useState({ priorities: [] });
  const [rows, setRows] = useState([]);
  const [failure, setFailure] = useState('');
  const [working, setWorking] = useState(false);
  const heading = useRef();
  useEffect(() => { heading.current?.focus(); window.scrollTo(0, 0); }, [step]);
  const next = (more = {}) => { setData((old) => ({ ...old, ...more })); setStep((n) => n + 1); };
  const skip = (name) => html`<button type="button" class="link" onClick=${() => next({ [name]: undefined })}>Skip</button>`;
  const run = async (work) => {
    setWorking(true); setFailure('');
    try { await work(); } catch (error) { setFailure(error.message); setWorking(false); }
  };
  const finish = () => run(async () => {
    const { income, cash, bills, goal, basics, priorities } = data;
    await api('POST', 'setup', {
      income: income ? [nameOf(income)] : [], bills: bills ?? [], goals: goal ? [goalName(goal)] : [], cash: cash?.cash ?? 0,
      settings: {
        ...basics, cycle_type: income?.repeats ?? 'monthly', preferences: { priorities },
        cycle_day: income?.repeats === 'monthly' ? Math.min(28, Number(income.next_date.slice(8))) : 1,
      },
    });
    app.go('home'); await app.reload();
  });

  const steps = [
    ['Set up your profile', 'This is how Montra will address you and show your money.', html`
      <${Form} submit="Continue" initial=${{ display_name: state.settings.display_name, currency: 'PHP', ...data.basics }} fields=${[
        { name: 'display_name', label: 'Display Name', max: 40, autocomplete: 'given-name' },
        { name: 'currency', label: 'Currency', kind: 'select', quiet: true, options: CURRENCY },
      ]} onSubmit=${(basics) => next({ basics })} />
      ${!state.bills.length && !state.goals.length && !state.transactions.length && html`<p class="hint">Just exploring? <button type="button" class="link" disabled=${working} onClick=${() => run(async () => { await api('POST', 'sample'); app.go('home'); await app.reload(); })}>Use sample data</button></p>`}`],
    ['What is your main source of income?', 'You can add more sources later.', html`<${Form} submit="Continue" initial=${{ repeats: 'monthly', ...data.income }} secondary=${skip('income')} fields=${[
      ...pick('Income Source', 'Source Name', INCOME_SOURCES),
      { name: 'amount', label: 'Amount', kind: 'money', required: true },
      { name: 'repeats', label: 'Frequency', kind: 'select', quiet: true, options: [['monthly', 'Monthly'], ['semimonthly', 'Twice a month'], ['weekly', 'Weekly'], ['irregular', 'Irregular']] },
      { name: 'next_date', label: 'Next Payment Date', kind: 'date', required: true, show: (v) => v.repeats !== 'irregular' },
    ]} onSubmit=${(income) => next({ income })} />`],
    ['What is your current balance?', 'Include cash, bank accounts and e-wallets. Leave out money already set aside as savings.', html`<${Form} submit="Continue" initial=${data.cash} secondary=${skip('cash')} fields=${[
      { name: 'cash', label: 'Current Balance', kind: 'money', zero: true, required: true },
    ]} onSubmit=${(cash) => next({ cash })} />`],
    ['Which bills do you pay every month?', 'Select all that apply, then enter the amount and due date for each one.', html`
      <${BillPicker} rows=${rows} setRows=${setRows} submit="Continue" onSubmit=${async (bills) => next({ bills })}
        secondary=${html`<button type="button" class=${rows.length ? 'link' : ''} onClick=${() => { setRows([]); next({ bills: undefined }); }}>${rows.length ? 'Skip' : 'I have no monthly bills'}</button>`} />`],
    ['What are you saving for?', 'Choose a goal and name it anything you like.', html`<${Form} submit="Continue" initial=${data.goal} secondary=${skip('goal')} fields=${[
      ...goalFields,
      { name: 'target', label: 'Target Amount', kind: 'money', required: true },
      { name: 'plan', label: 'Monthly Contribution', kind: 'money' },
      { name: 'deadline', label: 'Target Date', kind: 'date' },
    ]} onSubmit=${(goal) => next({ goal })} />`],
    ['What are your financial priorities?', 'Select any that apply.', html`
      <div class="priorities">${PRIORITIES.map((p) => html`<label class="check" key=${p}><input type="checkbox" checked=${data.priorities.includes(p)}
        onChange=${(e) => setData((old) => ({ ...old, priorities: e.target.checked ? [...old.priorities, p] : old.priorities.filter((x) => x !== p) }))} /><span>${p}</span></label>`)}</div>
      <div class="buttons"><button type="button" class="primary" disabled=${working} onClick=${finish}>${working ? 'Setting up…' : 'Finish Setup'}</button></div>`],
  ];
  const [title, intro, content] = steps[step];
  return html`<div class="welcome"><header><${Wordmark} height="26" /><button type="button" class="link" onClick=${app.signOut}>Sign Out</button></header>
    <main>
      <div class="steps"><p>Step ${step + 1} of ${steps.length}: ${STEPS[step]}</p><div aria-hidden="true">${steps.map((s, i) => html`<i key=${i} class=${i <= step ? 'done' : ''} />`)}</div></div>
      <${Badge} key=${`b${step}`} icon=${['smile', 'income', 'coin', 'bill', 'goals', 'check'][step]} tone=${['sky', 'gold', 'teal', 'wine', 'teal', 'gold'][step]} />
      <div><h1 ref=${heading} tabIndex="-1">${title}</h1><p class="lead">${intro}</p></div>
      <div key=${step}>${content}</div>
      ${failure && html`<p class="error" role="alert">${failure}</p>`}
      ${step > 0 && html`<button type="button" class="link back" onClick=${() => setStep(step - 1)}>Back</button>`}</main></div>`;
}
const PRIORITIES = ['Pay bills on time', 'Build savings', 'Reduce everyday spending', 'Pay off installments', 'Maintain a comfortable lifestyle', 'Prepare for a major purchase'];
const CURRENCY = [['PHP', 'Philippine peso (₱)'], ['USD', 'US dollar ($)'], ['EUR', 'Euro (€)'], ['GBP', 'British pound (£)'], ['JPY', 'Japanese yen (¥)'], ['SGD', 'Singapore dollar ($)'], ['AUD', 'Australian dollar ($)'], ['CAD', 'Canadian dollar ($)']];

// ---------- Account changes, opened from Profile ----------

export function AccountSheet({ app, name, close }) {
  const { session, state } = app;
  const person = () => ({ username: session.username, email: session.email ?? '' });
  const done = async (message) => { close(); await app.refreshSession(); app.say(message); };
  const forms = {
    name: ['Display Name', { submit: 'Save', initial: { display_name: state.settings.display_name }, fields: [{ name: 'display_name', label: 'Display Name', max: 40 }], onSubmit: async (v) => { await app.act('Name saved', 'PUT', 'settings', v); close(); } }],
    currency: ['Currency', { submit: 'Save', initial: { currency: state.settings.currency }, fields: [{ name: 'currency', label: 'Currency', kind: 'select', quiet: true, options: CURRENCY }], onSubmit: async (v) => { await app.act('Currency changed', 'PUT', 'settings', v); close(); } }],
    email: [session.email ? 'Change Email Address' : 'Add Email Address', { submit: 'Save', initial: { email: session.email }, fields: [email, current('Current Password')], onSubmit: async (v) => { await api('PUT', 'account/email', v); await done('Email saved'); } }],
    password: ['Change Password', {
      submit: 'Change Password', fields: [current('Current Password'), fresh('new_password', 'New Password', person),
        confirm('new_password')],
      onSubmit: async ({ confirm: again, ...v }) => { await api('PUT', 'account/password', v); await done('Password changed. Other devices were signed out.'); },
    }],
    delete: ['Delete Account', { submit: 'Delete Account', busy: 'Deleting…', fields: [current('Password')], children: html`<p>This permanently removes your account and all your records. It can’t be undone.</p>`, onSubmit: async (v) => { await api('DELETE', 'account', v); close(); await app.refreshSession(); } }],
  };
  const [title, props] = forms[name];
  return html`<${Sheet} title=${title} onClose=${close}><${Form} ...${props} /><//>`;
}
