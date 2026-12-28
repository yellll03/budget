// Signing in, creating an account, first-time setup and account changes.
import { html, useEffect, useRef, useState } from './react.js';
import { Form, GoesStays, Icon, Sheet, Statement, api } from './ui.js';
import { mustBeFuture } from './checks.js';
import { EXAMPLE } from './pages.js';
import { overview } from './money.js';
import { carried } from './checks.js';
import { dayOf } from './dates.js';
import { fullDate, money, shortDate } from './format.js';
import { BillPicker } from './billpicker.js';
import { INCOME_SOURCES, cycleFor, goalFields, goalName, nameOf, payAmount, payFields, payReady, payStart, pick } from './choices.js';
import { emailProblem, passwordProblem, passwordRules, usernameProblem } from './rules.js';
import { Wordmark, TossedWordmark } from './brand.js';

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

/**
 * On iPhone and iPad, in every browser, Google opens in this tab and then returns to Montra: a second window there
 * often can't hand its answer back. That needs Firebase's sign-in pages on Montra's own address, so the server passes them on.
 */
const sameTab = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const AWAY = 'montra-google'; // set while this tab is away at Google
const wentAway = () => { try { return sessionStorage.getItem(AWAY) === '1'; } catch { return false; } };
const setAway = (on) => { try { if (on) sessionStorage.setItem(AWAY, '1'); else sessionStorage.removeItem(AWAY); } catch { /* storage is off */ } };

/** Google's sign-in. Loaded ahead of time, because browsers only allow a window right after a click. Gives { start, finish }. */
let google = null;
function loadGoogle({ apiKey, projectId }) {
  google ??= Promise.all([import('./vendor/firebase-app.js'), import('./vendor/firebase-auth.js')]).then(([{ initializeApp }, sdk]) => {
    const auth = sdk.initializeAuth(initializeApp({ apiKey, projectId, authDomain: sameTab ? window.location.host : `${projectId}.firebaseapp.com` }),
      { persistence: sdk.inMemoryPersistence, popupRedirectResolver: sdk.browserPopupRedirectResolver });
    const provider = new sdk.GoogleAuthProvider();
    provider.setCustomParameters({ prompt: 'select_account' });
    const tokenOf = async (result) => {
      if (!result) return null; // came back without choosing an account
      const token = await result.user.getIdToken();
      sdk.signOut(auth); // Montra keeps its own session
      return token;
    };
    return {
      start: async () => {
        if (!sameTab) return tokenOf(await sdk.signInWithPopup(auth, provider));
        setAway(true);
        try { return await sdk.signInWithRedirect(auth, provider); } catch (error) { setAway(false); throw error; } // leaves the page
      },
      finish: async () => tokenOf(await sdk.getRedirectResult(auth)),
    };
  }).catch((error) => { google = null; throw error; });
  return google;
}
const googleProblem = (error) => ({
  'auth/popup-closed-by-user': '', 'auth/cancelled-popup-request': '',
  'auth/popup-blocked': 'Your browser blocked the Google window. Allow pop-ups for this site, then try again.',
  'auth/network-request-failed': 'Google can’t be reached. Check your connection, then try again.',
  'auth/unauthorized-domain': 'Google sign-in is not set up for this address yet.',
  'auth/operation-not-allowed': 'Google sign-in is not turned on yet.',
}[error.code] ?? (error.code ? 'Google sign-in did not finish. Try again.' : error.message));

// Google's own icon, from Google's own address: the one its sign-in kit uses. Without a connection the button is text only.
const GOOGLE_ICON = 'https://www.gstatic.com/firebasejs/ui/2.0.0/images/auth/google.svg';

const ASKING = 'Waiting for Google…'; // its window is open beside Montra, so the page stays as it is

/** Shown even before Firebase is set up; until then, pressing it says so. */
function GoogleButton({ firebase, label, onEnter, onConnect }) {
  const [wait, setWait] = useState(() => (firebase && wentAway() ? 'Signing you in' : '')); // what is going on, if anything
  const [failure, setFailure] = useState('');
  const [soon, setSoon] = useState(false);
  const [icon, setIcon] = useState(true);
  useEffect(() => {
    if (!firebase) return undefined;
    if (wentAway()) { setAway(false); enter('finish'); } else loadGoogle(firebase).catch(() => {});
    const back = (event) => { if (event.persisted) { setAway(false); setWait(''); } }; // the Back button brought this page back as it was
    window.addEventListener('pageshow', back);
    return () => window.removeEventListener('pageshow', back);
  }, []);
  const enter = async (step) => {
    setWait(step === 'finish' ? 'Signing you in' : sameTab ? 'Opening Google' : ASKING); setFailure('');
    let token;
    try {
      token = await (await loadGoogle(firebase))[step]();
      if (!token) { setWait(''); return; }
      setWait('Signing you in');
      await api('POST', 'google', { token });
      await onEnter();
    } catch (error) {
      if (error.status === 409 && error.fields?.password) { onConnect({ token, message: error.fields.password }); return; }
      setFailure(googleProblem(error)); setWait('');
    }
  };
  const start = () => { if (firebase) enter('start'); else setSoon(true); };
  return html`<div class="google"><p class="or" aria-hidden="true"><span>${label}</span></p><button type="button" disabled=${Boolean(wait)} onClick=${start}>${icon && html`<img src=${GOOGLE_ICON} alt="" width="20" height="20" referrerPolicy="no-referrer" onError=${() => setIcon(false)} />`}${wait ? ASKING : 'Continue With Google'}</button>
    ${wait && wait !== ASKING && html`<div class="center entering"><${TossedWordmark} /><p role="status">${wait}</p></div>`}
    ${soon && html`<p class="hint" role="status">Google sign-in is coming soon. For now, use the form above.</p>`}
    ${failure && html`<p class="error" role="alert"><${Icon} name="alert" size="16" /><span>${failure}</span></p>`}</div>`;
}

/** The code in a password reset link, such as /?mode=resetPassword&oobCode=abc */
export const resetCode = () => { const query = new URLSearchParams(window.location.search); return query.get('mode') === 'resetPassword' ? query.get('oobCode') : null; };

function Reset({ code, onDone, onAgain }) {
  const [link, setLink] = useState({});
  useEffect(() => { api('POST', 'reset/check', { code }).then(({ email: address }) => setLink({ email: address }), (error) => setLink({ failure: error.message })); }, []);
  if (link.failure) return html`<p class="notice" role="alert">${link.failure}</p><button type="button" class="primary" onClick=${onAgain}>Send a New Link</button>`;
  if (!link.email) return html`<p role="status">Checking your link…</p>`;
  return html`<p class="lead">For ${link.email}</p><${Form} submit="Save Password" busy="Saving…"
    fields=${[fresh('password', 'New Password', () => ({ email: link.email })), confirm('password')]}
    onSubmit=${async (v) => { await api('POST', 'reset', { code, password: v.password }); onDone(); }} />`;
}

const usernameFree = async (value) => ((await api('POST', 'username', { username: value })).taken ? 'This username is already taken.' : '');

const Frame = ({ title, lead, children }) => html`<div class="entry">
  <aside class="entry-brand"><${Wordmark} height="34" /><p>Your money. Your lifestyle.</p>
    <div class="entry-example"><h2>No choosing between living today and saving for tomorrow.</h2><p class="entry-line">Pay the bills, buy the treat, keep the savings. That’s our Montra.</p><${Statement} rows=${EXAMPLE} /><p>Example amounts</p></div></aside>
  <main class="entry-form"><header><h1>${title}</h1>${lead && html`<p class="swap">${lead}</p>`}</header>${children}</main></div>`;

/** Back from Firebase's page, where the new password was set. */
const cameBack = () => new URLSearchParams(window.location.search).get('reset') === 'done';

export function Entry({ onEnter, inviteOnly, notice: message, firebase }) {
  const [code] = useState(resetCode);
  const [mode, setMode] = useState(code && firebase ? 'reset' : 'sign-in');
  const [notice, setNotice] = useState(cameBack() ? 'Sign in with the password you just set.' : message);
  const [proof, setProof] = useState(null); // a sign-in whose new password is too weak for Montra
  useEffect(() => { if (cameBack()) window.history.replaceState(null, '', window.location.pathname); }, []);
  const [sent, setSent] = useState('');
  const [connect, setConnect] = useState(null);
  const [typed, setTyped] = useState('');
  const swap = (next) => { setTyped(document.querySelector('.entry-form :is([name=login], [name=email])')?.value.trim() ?? ''); setMode(next); };
  const heading = useRef(true);
  useEffect(() => { if (heading.current) heading.current = false; else document.querySelector('.entry-form input')?.focus(); }, [mode]);

  const leaveLink = (next) => { window.history.replaceState(null, '', window.location.pathname); setMode(next); };
  const withGoogle = (label) => html`<${GoogleButton} label=${label} firebase=${firebase} onEnter=${onEnter} onConnect=${(details) => { setConnect(details); setMode('connect'); }} />`;

  if (mode === 'reset') {
    return html`<${Frame} title="New Password"><${Reset} code=${code} onAgain=${() => leaveLink('recover')}
      onDone=${() => { setNotice('Your password was changed. Sign in with the new one.'); leaveLink('sign-in'); }} /><//>`;
  }
  if (mode === 'choose') {
    return html`<${Frame} title="Choose a Stronger Password"><p>Your reset worked, but that password isn’t strong enough for Montra. Choose another one to finish.</p>
      <${Form} submit="Save and Sign In" busy="Saving…" fields=${[fresh('new_password', 'New Password', () => ({ email: proof.login.includes('@') ? proof.login : '', username: proof.login.includes('@') ? '' : proof.login })), confirm('new_password')]}
        onSubmit=${async (v) => { await api('POST', 'signin', { ...proof, new_password: v.new_password }); await onEnter(); }} />
      <p class="swap"><button type="button" class="link" onClick=${() => setMode('sign-in')}>Back to Sign In</button></p><//>`;
  }
  if (mode === 'connect') {
    return html`<${Frame} title="Connect Google"><p>${connect.message}</p>
      <${Form} submit="Connect and Sign In" busy="Connecting…" fields=${[current('Montra Password')]} onSubmit=${async (v) => { await api('POST', 'google', { token: connect.token, password: v.password }); await onEnter(); }} />
      <p><button type="button" class="link" onClick=${() => setMode('recover')}>Forgot Password?</button></p>
      <p class="swap"><button type="button" class="link" onClick=${() => setMode('sign-in')}>Back to Sign In</button></p><//>`;
  }
  if (mode === 'recover' && firebase) {
    return html`<${Frame} title="Forgot Password">
      ${sent ? html`<p class="notice" role="status">If ${sent} has a Montra account, a link to set a new password is on its way. Check your spam folder too. After setting it, come back here and sign in with it.</p>`
        : html`<p>Enter the email address of your account and we will send you a link to set a new password.</p>
          <${Form} submit="Send Link" busy="Sending…" initial=${{ email: typed.includes('@') ? typed : '' }} fields=${[email]} onSubmit=${async (v) => { await api('POST', 'forgot', v); setSent(v.email); }} />`}
      <p class="swap"><button type="button" class="link" onClick=${() => { setSent(''); setMode('sign-in'); }}>Back to Sign In</button></p><//>`;
  }
  if (mode === 'recover') {
    return html`<${Frame} title="Forgot Password">
      <p>Montra can’t send password reset emails yet, so there’s no way to reset it from here.</p>
      <ul class="plain-list"><li>Check the passwords saved in your browser or phone.</li><li>If you’re still signed in on another device, change it there under Profile.</li></ul>
      <button type="button" onClick=${() => setMode('sign-in')}>Back to Sign In</button><//>`;
  }
  if (mode === 'sign-in') {
    return html`<${Frame} title="Welcome Back" lead=${html`Don’t have an account? <button type="button" class="link" onClick=${() => swap('create')}>Create Account</button>`}>
      ${notice && html`<p class="notice" role="status">${notice}</p>`}
      <${Form} key="in" submit="Sign In" busy="Signing in…" initial=${{ login: typed }}
        fields=${[
          { name: 'login', label: 'Username or Email Address', required: true, noSpaces: true, autocomplete: 'username', max: 254 },
          current(), { name: 'remember', label: 'Remember me', kind: 'checkbox', beside: html`<button type="button" class="link" onClick=${() => swap('recover')}>Forgot Password?</button>` },
        ]}
        onSubmit=${async (v) => {
          try { await api('POST', 'signin', v); } catch (error) {
            if (error.status !== 409 || !error.fields?.new_password) throw error;
            setProof(v); setMode('choose'); return;
          }
          await onEnter();
        }} />
      ${withGoogle('Or continue with')}<//>`;
  }
  return html`<${Frame} title="Create Account" lead=${html`Already have an account? <button type="button" class="link" onClick=${() => swap('sign-in')}>Sign In</button>`}>
    <${Form} key="up" submit="Create Account" busy="Creating account…" initial=${typed.includes('@') ? { email: typed } : { username: typed }}
      fields=${[
        { name: 'first_name', label: 'First Name', required: true, half: true, autocomplete: 'given-name', max: 40 },
        { name: 'last_name', label: 'Last Name', quiet: true, half: true, autocomplete: 'family-name', max: 40 },
        email,
        { name: 'username', label: 'Username', required: true, noSpaces: true, autocomplete: 'username', check: usernameProblem, ask: usernameFree, max: 30 },
        fresh('password', 'Password', (v) => v),
        confirm('password'),
        ...(inviteOnly ? [{ name: 'code', label: 'Invite Code', required: true }] : [])]}
      onSubmit=${async ({ confirm: again, ...v }) => { await api('POST', 'signup', v); await onEnter(); }} />
    ${!inviteOnly && withGoogle('Or register with')}<//>`;
}

// ---------- First-time setup. Every step can be skipped. ----------

const STEPS = ['Profile', 'Income', 'Balance', 'Bills', 'Savings', 'Review'];

const DRAFT = 'montra-setup';
function readDraft(who) {
  try {
    const draft = JSON.parse(sessionStorage.getItem(DRAFT));
    return draft?.who === who ? draft : {};
  } catch { return {}; }
}
const entries = ({ income, bills, goal }) => ({ income: income ? [nameOf(income)] : [], bills: bills ?? [], goals: goal ? [goalName(goal)] : [] });

/** The last step: everything typed so far, and what it adds up to, before anything is saved. */
function Review({ state, data, edit }) {
  const { income, bills, goals } = entries(data);
  const cash = data.cash?.cash ?? overview(state).cash;
  const goal = goals[0];
  const settings = { ...state.settings, ...cycleFor(entries(data).income[0]), cycle_start: state.settings.cycle_start ?? state.today, cycle_end: state.settings.cycle_end ?? state.today };
  const planned = { ...state, settings, transactions: state.transactions,
    income: [...state.income, ...income],
    bills: [...state.bills, ...bills.map((b, i) => ({ ...b, id: -1 - i, due_day: dayOf(b.due_date), paid: 0, payments_made: 0 }))],
    goals: [...state.goals, ...goals.map((g) => ({ ...g, id: -1 }))] };
  const drift = cash - overview(planned).cash;
  const view = overview({ ...planned, settings: { ...settings, opening_cash: settings.opening_cash + drift } });
  const lines = [
    ['Income', income.length ? `${income[0].name}, ${money(income[0].amount)}${income[0].next_date ? ` on ${fullDate(income[0].next_date)}` : ''}` : 'Not added', 1],
    ['Balance', data.cash ? money(data.cash.cash) : 'Not added', 2],
    ['Bills', bills.length ? `${bills.map((b) => b.name).join(', ')}, ${money(bills.reduce((t, b) => t + b.amount, 0))} a month` : 'Not added', 3],
    ['Savings goal', goal ? `${goal.name}, ${money(goal.target)}${goal.plan ? ` at ${money(goal.plan)} a month` : ''}` : 'Not added', 4],
  ];
  return html`<ul class="rows review">${lines.map(([label, value, step]) => html`<li class="row" key=${label}><span class="grow"><strong>${label}</strong><small>${value}</small></span>
      <button type="button" class="link" aria-label=${`Edit ${label.toLowerCase()}`} onClick=${() => edit(step)}>${value === 'Not added' ? 'Add' : 'Edit'}</button></li>`)}</ul>
    ${data.cash && html`<section class="how"><h2>${view.safe < 0 ? `Your plan is short until ${shortDate(view.until)}` : `Until ${shortDate(view.until)}`}</h2><${Statement} rows=${[
      ['cash', 'Current balance', view.cash], ['bills', 'Upcoming bills', -view.reserved], ...carried(view), ['savings', 'Planned savings', -view.to_save], ['safe', view.safe < 0 ? 'Short by' : 'You can spend', Math.abs(view.safe)]]} />
      ${view.safe < 0 && html`<p>You can still finish. Lower the savings contribution or check the bill amounts to close the gap.</p>`}</section>`}`;
}

export function Welcome({ app }) {
  const { state } = app;
  const [kept] = useState(() => readDraft(app.session.username));
  const [step, setStep] = useState(kept.step ?? 0);
  const [data, setData] = useState(kept.data ?? {});
  const [rows, setRows] = useState(kept.rows ?? []);
  // Kept in this tab only, so a refresh halfway through doesn't lose the answers.
  useEffect(() => { try { sessionStorage.setItem(DRAFT, JSON.stringify({ who: app.session.username, step, data, rows })); } catch { /* storage is off: setup still works */ } }, [step, data, rows]);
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
    const { basics } = data;
    await api('POST', 'setup', {
      ...entries(data), ...(data.cash ? { cash: data.cash.cash } : {}),
      settings: { ...basics, ...cycleFor(entries(data).income[0]) },
    });
    sessionStorage.removeItem(DRAFT);
    app.go('home'); await app.reload();
    const income = entries(data).income[0];
    if (income && income.repeats !== 'irregular') app.open('autoplan', { first: true }); // the numbers are in, so the budget can be too
  });

  const steps = [
    ['Set up your profile', 'This is how Montra will address you and show your money.', html`
      <${Form} submit="Continue" initial=${{ display_name: state.settings.display_name, currency: state.settings.currency, ...data.basics }} fields=${[
        { name: 'display_name', label: 'Display Name', max: 40, autocomplete: 'given-name' },
        ...(hasRecords(state) ? [] : [{ name: 'currency', label: 'Currency', kind: 'select', quiet: true, options: CURRENCY }]), // later on, Profile converts it
      ]} onSubmit=${(basics) => next({ basics })} />
      ${!state.bills.length && !state.goals.length && !state.transactions.length && html`<p class="hint">Just exploring? <button type="button" class="link" disabled=${working} onClick=${() => run(async () => { await api('POST', 'sample'); sessionStorage.removeItem(DRAFT); app.go('home'); await app.reload(); })}>Use sample data</button></p>`}`],
    ['What is your main source of income?', 'You can add more sources later.', html`<${Form} submit="Continue" initial=${data.typed ?? payStart()} secondary=${skip('income')} fields=${[
      ...pick('Income Source', 'Source Name', INCOME_SOURCES),
      payAmount,
      ...payFields(state.today),
    ]} onSubmit=${(typed) => next({ typed: { ...payStart(), ...typed }, income: payReady(typed, state.today) })} />`],
    ['What is your current balance?', 'Include cash, bank accounts and e-wallets. Leave out money already set aside as savings.', html`<${Form} submit="Continue" initial=${data.cash} secondary=${skip('cash')} fields=${[
      { name: 'cash', label: 'Current Balance', kind: 'money', zero: true, required: true },
    ]} onSubmit=${(cash) => next({ cash })} />`],
    ['Which bills do you pay every month?', 'Select all that apply, then enter the amount and due date for each one.', html`
      <${BillPicker} state=${state} rows=${rows} setRows=${setRows} submit="Continue" onSubmit=${async (bills) => next({ bills })}
        secondary=${html`<button type="button" class=${rows.length ? 'link' : ''} onClick=${() => { setRows([]); next({ bills: undefined }); }}>${rows.length ? 'Skip' : 'I have no monthly bills'}</button>`} />`],
    ['What are you saving for?', 'Choose a goal and name it anything you like.', html`<${Form} submit="Continue" initial=${data.goal} secondary=${skip('goal')} fields=${[
      ...goalFields,
      { name: 'target', label: 'Target Amount', kind: 'money', required: true },
      { name: 'plan', label: 'Monthly Contribution', kind: 'money' },
      { name: 'deadline', label: 'Target Date', kind: 'date', check: mustBeFuture(state.today) },
    ]} onSubmit=${(goal) => next({ goal })} />`],
    ['Review your plan', 'Nothing is saved until you finish.', html`<${Review} state=${state} data=${data} edit=${setStep} />
      <div class="buttons"><button type="button" class="primary" disabled=${working} onClick=${finish}>${working ? 'Setting up…' : 'Finish Setup'}</button></div>`],
  ];
  const [title, intro, content] = steps[step];
  const { basics, income, cash, bills, goal } = data;
  const entered = [basics?.display_name, income && `${nameOf(income).name}, ${money(income.amount)}`, cash && money(cash.cash), bills?.length && `${bills.length} added`, goal && goalName(goal).name];
  return html`<div class="welcome"><header><${Wordmark} height="26" /><button type="button" class="link" onClick=${app.signOut}>Sign Out</button></header>
    <div class="setup"><aside class="setup-side"><h2>Set up in ${steps.length} short steps</h2>
      <ol>${STEPS.map((label, i) => html`<li key=${label} class=${i === step ? 'now' : i < step ? (entered[i] || i === 0 ? 'done' : 'skipped') : ''} aria-current=${i === step ? 'step' : undefined}><b aria-hidden="true">${i < step && (entered[i] || i === 0) ? html`<${Icon} name="check" size="16" />` : i + 1}</b>
        ${i < step ? html`<button type="button" class="link" onClick=${() => setStep(i)}>${label}</button>` : html`<span>${label}</span>`}<small>${i <= step && entered[i] ? entered[i] : i < step && i > 0 ? 'Skipped' : ''}</small></li>`)}</ol>
      <p>You can change any of this later.</p></aside><main>
      <div class="steps"><p>Step ${step + 1} of ${steps.length}: ${STEPS[step]}</p><div aria-hidden="true">${steps.map((s, i) => html`<i key=${i} class=${i <= step ? 'done' : ''} />`)}</div></div>
      <div><h1 ref=${heading} tabIndex="-1">${title}</h1><p class="lead">${intro}</p></div>
      <div key=${step}>${content}</div>
      ${failure && html`<p class="error" role="alert">${failure}</p>`}
      ${step > 0 && html`<button type="button" class="link back" onClick=${() => setStep(step - 1)}>Back</button>`}</main></div></div>`;
}
const hasRecords = (state) => [state.transactions, state.bills, state.income, state.goals, state.accounts].some((list) => list.length) || state.settings.opening_cash !== 0;
export const CURRENCY = [['PHP', 'Philippine peso (₱)'], ['USD', 'US dollar ($)'], ['EUR', 'Euro (€)'], ['GBP', 'British pound (£)'], ['JPY', 'Japanese yen (¥)'], ['SGD', 'Singapore dollar ($)'], ['AUD', 'Australian dollar ($)'], ['CAD', 'Canadian dollar ($)']];

// ---------- Account changes, opened from Profile ----------

const inCurrency = (centavos, code) => new Intl.NumberFormat('en-PH', { style: 'currency', currency: code, currencyDisplay: 'narrowSymbol' }).format(centavos / 100);

/** Every amount is converted, with today's rate on show before anything changes. */
function CurrencySheet({ app, close }) {
  const { settings } = app.state;
  const [rates, setRates] = useState(null);
  useEffect(() => { api('GET', 'rates').then(setRates, () => setRates({ per: null })); }, []);
  const from = settings.currency;
  const some = hasRecords(app.state);
  const example = from === 'JPY' ? 100000 : from === 'PHP' ? 10000 : 100;
  const worth = (to) => inCurrency(Math.round((example * rates.per[to]) / rates.per[from]), to);
  return html`<${Sheet} title="Currency" onClose=${close}><${Form} submit="Save" initial=${{ currency: from }} fields=${[
    { name: 'currency', label: 'Currency', kind: 'select', quiet: true, options: CURRENCY },
    ...(some ? [{ name: 'keep_amounts', label: 'My amounts are already in this currency. Only change the symbol.', kind: 'checkbox', show: (v) => v.currency !== from }] : []),
  ]} onSubmit=${async (v) => {
    if (v.currency === from) { close(); return; }
    await app.act(some && !v.keep_amounts ? 'Amounts converted' : 'Currency changed', 'PUT', 'settings', { currency: v.currency, keep_amounts: Boolean(v.keep_amounts) });
    close();
  }}>${(v) => some && v.currency !== from && !v.keep_amounts && html`<p class="forecast" role="status">${!rates ? 'Checking today’s rate…'
    : !rates.per ? 'Today’s rate can’t be reached. Try again in a moment.'
      : html`All your amounts will be converted. <strong>${inCurrency(example, from)}</strong> is about <strong>${worth(v.currency)}</strong>, using the rate from ${fullDate(rates.date)}.`}</p>`}<//><//>`;
}

export function AccountSheet({ app, name, close }) {
  if (name === 'currency') return html`<${CurrencySheet} app=${app} close=${close} />`;
  const { session, state } = app;
  const person = () => ({ username: session.username, email: session.email ?? '' });
  const done = async (message) => { close(); await app.refreshSession(); app.say(message); };
  const forms = {
    name: ['Display Name', { submit: 'Save', initial: { display_name: state.settings.display_name }, fields: [{ name: 'display_name', label: 'Display Name', max: 40 }], onSubmit: async (v) => { await app.act('Name saved', 'PUT', 'settings', v); close(); } }],
    email: [session.email ? 'Change Email Address' : 'Add Email Address', { submit: 'Save', initial: { email: session.email }, fields: [email, current('Current Password')], onSubmit: async (v) => { await api('PUT', 'account/email', v); await done('Email saved'); } }],
    password: ['Change Password', {
      submit: 'Change Password', fields: [current('Current Password'), fresh('new_password', 'New Password', person),
        confirm('new_password')],
      onSubmit: async ({ confirm: again, ...v }) => { await api('PUT', 'account/password', v); await done('Password changed. Other devices were signed out.'); },
    }],
    delete: ['Delete your account?', { submit: 'Delete Account', danger: true, busy: 'Deleting…', secondary: html`<button type="button" onClick=${close}>Keep Account</button>`, fields: [current('Password')], onSubmit: async (v) => { await api('DELETE', 'account', v); close(); await app.refreshSession(); } }],
  };
  const [title, props] = forms[name];
  if (name === 'delete') {
    return html`<${Sheet} small title=${title} onClose=${close}><div class="erase" onInput=${(event) => event.stopPropagation()}>
      <p><strong>This can’t be undone.</strong> You won’t be able to sign in as ${session.username} again.</p>
      <${GoesStays} state=${state} also="Your sign-in" />
      <${Form} ...${props} />
      <p class="hint">${session.google ? 'Never set a password? Sign out, then use Forgot Password on the sign-in page to make one.' : `Only want a fresh start? Use ${state.settings.sample ? 'Clear sample data' : 'Delete records'} and keep your account.`}</p></div><//>`;
  }
  return html`<${Sheet} title=${title} onClose=${close}><${Form} ...${props} />
    ${session.google && ['email', 'password'].includes(name) && html`<p class="hint">Never set a password? Sign out, then use Forgot Password on the sign-in page to make one.</p>`}<//>`;
}
