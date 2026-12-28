// The app frame: loads the records, moves between pages, saves changes and offers undo.
import { html, useCallback, useEffect, useMemo, useRef, useState } from './react.js';
import { Guard, Icon, api, openSheet } from './ui.js';
import { Mark, TossedWordmark, Wordmark } from './brand.js';
import { AccountSheet, Entry, Welcome, resetCode } from './account.js';
import { Assistant, Budget, Goals, Home, Profile } from './pages.js';
import { Accounts, canTransfer } from './accounts-page.js';
import { Calendar } from './calendar.js';
import { JarPage } from './jar.js';
import { OpenSheet } from './sheets.js';
import { overview } from './money.js';
import { lookAhead } from './calendar-data.js';
import { keepOn } from './reminders.js';
import { markSeen, noticesFor, seenBy } from './notices.js';
import { hideMoney, longDate, shortDate, useCurrency } from './format.js';

const NAV = [['home', 'Home'], ['budget', 'Budget'], ['accounts', 'Accounts'], ['calendar', 'Calendar'], ['goals', 'Goals'], ['jar', 'Savings Jar'], ['assistant', 'Assistant']];
const DOCK = ['home', 'budget', 'goals']; // the bar on phones; every other page is under More
const PAGES = { home: Home, budget: Budget, accounts: Accounts, calendar: Calendar, goals: Goals, jar: JarPage, assistant: Assistant, profile: Profile };
const pageFromAddress = () => (window.location.hash.slice(1) in PAGES ? window.location.hash.slice(1) : 'home');
// Whether the menu shows icons only. Each browser keeps its own choice.
const MENU = 'montra-menu';
const HIDE = 'montra-hide';
const saved = (key, value) => { try { return localStorage.getItem(key) === value; } catch { return false; } };
const remember = (key, value) => { try { localStorage.setItem(key, value); } catch { /* storage is off: it starts fresh next time */ } };
const menuIsSlim = () => saved(MENU, 'slim');

function Loading() {
  const [slow, setSlow] = useState(false);
  useEffect(() => { const timer = setTimeout(() => setSlow(true), 8000); return () => clearTimeout(timer); }, []);
  return html`<div class="center"><${TossedWordmark} /><p role="status">${slow ? 'Still loading. Your connection may be slow.' : 'Loading your records'}</p></div>`;
}

/** The pages that have no place in the bar at the bottom of a phone. It opens from More and closes once a page is chosen. */
function PhoneMenu({ children, onClose }) {
  const ref = useRef();
  useEffect(() => {
    const dialog = ref.current;
    const opener = document.activeElement;
    dialog.showModal();
    window.addEventListener('hashchange', onClose);
    return () => { window.removeEventListener('hashchange', onClose); dialog.close(); opener?.focus?.({ preventScroll: true }); };
  }, []);
  // Choosing the page that is already open, or the space beside the menu, closes it too.
  return html`<dialog ref=${ref} class="phone-menu" aria-label="More pages" onCancel=${(e) => { e.preventDefault(); onClose(); }} onClick=${(e) => { if (e.target === ref.current || e.target.closest('a')) onClose(); }}>
    <div><div class="phone-menu-head"><h2>More</h2><button type="button" class="icon-button" aria-label="Close menu" onClick=${onClose}><${Icon} name="close" /></button></div>${children}</div></dialog>`;
}

function App() {
  const [session, setSession] = useState(null);
  const [state, setState] = useState(null);
  const [failure, setFailure] = useState('');
  const [notice, setNotice] = useState('');
  const [page, setPage] = useState(pageFromAddress);
  const [tab, setTab] = useState('plan');
  const [day, setDay] = useState(null);
  const [sheet, setSheet] = useState(null);
  const [accountSheet, setAccountSheet] = useState(null);
  const [toast, setToast] = useState(null);
  const [chat, setChat] = useState([]);
  const [menu, setMenu] = useState(false);
  const [slim, setSlim] = useState(menuIsSlim);
  const [covered, setCovered] = useState(() => saved(HIDE, 'yes'));
  const [, setSeen] = useState(0); // redraws the bell once its list was opened
  const [shown, setShown] = useState('cycle'); // which transactions the Budget page lists
  hideMoney(covered);
  const heading = useRef();
  const moved = useRef(false);
  const current = useRef(page);

  const load = useCallback(async () => {
    setFailure('');
    try {
      const next = await api('GET', 'session');
      if (next.username) {
        const { state: records } = await api('GET', 'state');
        useCurrency(records.settings.currency);
        setState(records);
        setToast(null); // an older Undo no longer applies
      } else setState(null);
      setSession(next);
      if (next.username) keepOn(next);
    } catch (error) { setFailure(error.message); }
  }, []);
  useEffect(() => { load(); }, [load]);

  // A tab left open overnight, or changed on another device, catches up when it's looked at again.
  useEffect(() => {
    const wake = () => {
      if (document.hidden || !session?.username || sheet || accountSheet) return;
      api('GET', 'state').then(({ state: records }) => { useCurrency(records.settings.currency); setState(records); }).catch((error) => { if (error.status === 401) leave(true); });
    };
    document.addEventListener('visibilitychange', wake);
    return () => document.removeEventListener('visibilitychange', wake);
  }, [session, sheet, accountSheet]);

  useEffect(() => {
    const change = () => {
      const next = pageFromAddress();
      if (next === current.current) return;
      if (openSheet.close) { window.history.pushState(null, '', `#${current.current}`); openSheet.close(); return; }
      current.current = next;
      setPage(next);
      moved.current = true;
    };
    window.addEventListener('hashchange', change);
    return () => window.removeEventListener('hashchange', change);
  }, []);
  useEffect(() => {
    if (!moved.current) return;
    moved.current = false;
    window.scrollTo(0, 0);
    heading.current?.focus({ preventScroll: true });
  }, [page]);
  useEffect(() => {
    if (!toast) return undefined;
    const timer = setTimeout(() => setToast(null), toast.wait ?? (toast.undo ? 10000 : 4000));
    return () => clearTimeout(timer);
  }, [toast]);

  useEffect(() => { document.title = session?.username ? `${page === 'profile' ? 'Profile' : NAV.find(([id]) => id === page)[1]} | Montra` : 'Montra'; }, [page, session]);

  // After an update, an open tab still runs the old version. Moving to another page or coming back to the
  // tab loads the new one, but never while a form is open.
  const busy = useRef(false);
  busy.current = Boolean(sheet || accountSheet || menu || toast?.undo);
  useEffect(() => {
    if (!session?.version) return undefined;
    const check = () => {
      if (document.hidden) return;
      api('GET', 'session').then(({ version }) => { if (version && version !== session.version && !busy.current) window.location.reload(); }).catch(() => {});
    };
    document.addEventListener('visibilitychange', check);
    window.addEventListener('hashchange', check);
    return () => { document.removeEventListener('visibilitychange', check); window.removeEventListener('hashchange', check); };
  }, [session?.version]);

  const view = useMemo(() => state && overview(state), [state]);

  function leave(ended) {
    setNotice(ended ? 'Your session has expired. Please sign in again.' : '');
    setSession((old) => ({ ...old, username: null }));
    setState(null); setSheet(null); setAccountSheet(null); setMenu(false); setToast(null); setChat([]); setShown('cycle');
  }
  const say = (text, undo, wait) => setToast({ text, undo, wait, id: Date.now() });
  /**
   * Saves a change. `message` can be written from the new numbers. `keep` leaves the form open for the next entry.
   * `then` can name a sheet to go on to; the message and its Undo wait until that sheet is closed.
   */
  const act = async (message, method, path, body, { keep, then } = {}) => {
    try {
      const result = await api(method, path, body);
      useCurrency(result.state.settings.currency);
      setState(result.state);
      const after = overview(result.state);
      const text = typeof message === 'function' ? message(after) : message;
      const tell = () => say(text, result.undo, path === 'erase' ? 30000 : undefined);
      if (path === 'erase') setChat([]); // its answers were about the old records
      if (keep) return text;
      const onward = then?.(after);
      setSheet(onward ? [onward[0], { ...onward[1], after: tell }] : null);
      if (!onward) tell();
      return text;
    } catch (error) {
      if (error.status === 401) leave(true);
      if (error.status === 404) api('GET', 'state').then((fresh) => setState(fresh.state)).catch(() => {}); // it was deleted on another device
      throw error;
    }
  };
  const undo = async () => {
    const token = toast.undo;
    setToast(null); // gone at once, so a double click can't ask twice
    try {
      const result = await api('POST', 'undo', { token });
      useCurrency(result.state.settings.currency);
      setState(result.state);
      say('Undone');
    } catch (error) { say(error.message, error.status ? undefined : token); } // no answer: offer it again
  };
  const go = (to, nextTab) => {
    if (nextTab) setTab(nextTab);
    if (window.location.hash.slice(1) !== to) window.location.hash = to;
  };
  const endSession = async () => {
    try { await api('POST', 'signout'); } catch (error) { if (error.status !== 401) throw error; } // 401: already signed out
    sessionStorage.clear();
    window.location.hash = '';
    leave(false);
  };
  const signOut = () => setSheet(['confirm', {
    title: 'Sign Out?', yes: 'Sign Out', no: 'Stay Signed In', busy: 'Signing out…', run: endSession,
    text: state.settings.onboarded ? 'Your records are saved. You will need to sign in again to see them.' : 'Your setup isn’t finished, so what you entered so far will be lost.',
  }]);
  const newChat = () => setSheet(['confirm', {
    title: 'Start a New Chat?', yes: 'Clear Chat', no: 'Keep This Chat', run: async () => { setChat([]); setSheet(null); },
    text: 'This clears the conversation and can’t be undone. Your records stay as they are.',
  }]);

  if (failure && !state) {
    return html`<div class="center"><${Wordmark} height="30" /><p>${failure}</p><button type="button" class="primary" onClick=${load}>Try Again</button></div>`;
  }
  if (!session) return html`<${Loading} />`;
  if (!session.username || (session.firebase && resetCode())) return html`<${Entry} inviteOnly=${session.invite_only} firebase=${session.firebase} notice=${notice} onEnter=${async () => { setNotice(''); await load(); }} />`;
  if (!state) return html`<${Loading} />`;

  const toggleAmounts = () => { setCovered(!covered); remember(HIDE, covered ? 'no' : 'yes'); };
  const app = {
    covered, toggleAmounts, state, view, session, page, tab, day, setDay, sheet, chat, setChat, shown, setShown,
    act, say, go, signOut, reload: load, refreshSession: load,
    guided: async () => { try { await api('PUT', 'settings', { onboarded: false }); await load(); } catch (error) { say(error.message); } },
    open: (name, props) => setSheet([name, props]), close: () => { setSheet(null); sheet?.[1]?.after?.(); }, account: setAccountSheet,
  };
  const message = html`<div class="toast" role="status">${toast && html`<div key=${toast.id}><span>${toast.text}</span>${toast.undo && html`<button type="button" onClick=${undo}>Undo</button>`}</div>`}</div>`;
  // Clearing the records leads to setup, so the way back has to show there too.
  if (!state.settings.onboarded) return html`<${Welcome} app=${app} /><${OpenSheet} app=${app} />${message}`;

  const name = state.settings.display_name || session.username;
  const Page = PAGES[page];
  const hour = new Date().getHours();
  const greeting = hour < 5 || hour >= 18 ? 'Good evening' : hour < 12 ? 'Good morning' : 'Good afternoon';
  const [next] = lookAhead(state, view);
  const count = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
  const soon = next && `${next.title} ${next.days === 0 ? 'is today' : `in ${count(next.days, 'day')}`}`;
  const openGoals = view.goals.filter((g) => g.left > 0).length;
  const heads = {
    home: { title: `${greeting}, ${name}`, text: longDate(state.today) },
    budget: { title: 'Budget', text: `${shortDate(view.cycle.start)} to ${shortDate(view.cycle.end)}` },
    accounts: { title: 'Accounts' },
    calendar: { title: 'Calendar', text: soon ? `Next: ${soon}` : 'Bills, paydays, goals and notes in one place' },
    goals: { title: 'Goals', text: openGoals ? count(openGoals, 'active goal') : 'Save for what matters to you' },
    jar: { title: 'Savings Jar', text: 'Small amounts, one day at a time' },
    assistant: { title: 'Assistant' },
    profile: { title: 'Profile' },
  };
  const links = NAV.map(([id, label]) => html`<a key=${id} class=${DOCK.includes(id) ? 'docked' : ''} href=${`#${id}`} aria-current=${page === id ? 'page' : undefined}><${Icon} name=${page === id ? id : `${id}-line`} /><span>${label}</span></a>`);
  const dock = DOCK.map((id) => links[NAV.findIndex(([name]) => name === id)]);
  // An empty page already has its own button, so the header doesn't repeat it.
  const extra = { plan: ['Change Cycle', 'cycle'], bills: state.bills.length > 0 && ['Add Bills', 'bills', 'plus'], income: state.income.length > 0 && ['Add Income Source', 'income', 'plus'] }[tab];
  const actions = {
    budget: html`${extra && html`<button type="button" class=${extra[2] ? 'with-icon' : ''} onClick=${() => app.open(extra[1])}>${extra[2] && html`<${Icon} name=${extra[2]} size="18" />`}${extra[0]}</button>`}
      <button type="button" class="add" onClick=${() => app.open('transaction')}><${Icon} name="plus" size="18" />Add Transaction</button>`,
    accounts: view.accounts.length > 0 && html`<button type="button" onClick=${() => app.open('check-balance')}>Update Balances</button>
      ${canTransfer(view) && html`<button type="button" onClick=${() => app.open('transfer')}>Transfer</button>`}
      <button type="button" class="invert with-icon" onClick=${() => app.open('account')}><${Icon} name="plus" size="18" />Add Account</button>`,
    goals: html`<button type="button" class="invert with-icon" onClick=${() => app.open('goal')}><${Icon} name="plus" size="18" />New Goal</button>`,
    assistant: chat.length > 0 && html`<button type="button" onClick=${newChat}>New Chat</button>`,
  }[page];

  const collapse = () => { setSlim(!slim); remember(MENU, slim ? 'open' : 'slim'); };

  const notices = noticesFor(state, view);
  const old = new Set(seenBy(session.username));
  const fresh = notices.filter((n) => !old.has(n.key)).length;
  const showNotices = () => { app.open('notices', { fresh: notices.filter((n) => !old.has(n.key)).map((n) => n.key) }); markSeen(session.username, notices); setSeen((n) => n + 1); };

  return html`<div class=${slim ? 'frame slim' : 'frame'}>
    <a class="skip" href="#main" onClick=${(e) => { e.preventDefault(); heading.current?.focus(); }}>Skip to content</a>
    <header class="side">
      <button type="button" class="icon-button burger" aria-label="Menu" aria-haspopup="dialog" aria-expanded=${menu} onClick=${() => setMenu(true)}><${Icon} name="burger" /></button>
      <a class="brand" href="#home" aria-label="Montra home"><${Wordmark} height="26" /><${Mark} size="34" /></a>
      <nav aria-label="Main">${links}</nav>
      <button type="button" class="collapse" aria-expanded=${!slim} onClick=${collapse}><${Icon} name="menu" /><span>${slim ? 'Expand menu' : 'Collapse menu'}</span></button>
      <a class="me" href="#profile" aria-current=${page === 'profile' ? 'page' : undefined}><i aria-hidden="true">${[...name][0].toUpperCase()}</i><span>${name}</span><b class="sr">Profile</b></a>
    </header>
    <main id="main">
      <div class=${`page-head ${page}`}>
        <div class="head-inner">
          <div class="head-text"><h1 ref=${heading} tabIndex="-1">${heads[page].title}</h1>${heads[page].text && html`<p>${heads[page].text}</p>`}</div>
          ${state.settings.sample === 1 && page === 'home' && html`<p class="sample">You are viewing sample data. <button type="button" class="link" onClick=${() => app.open('erase')}>Use my own data</button></p>`}
          ${actions && html`<div class="buttons">${actions}</div>`}
          <button type="button" class="icon-button bell" aria-haspopup="dialog" aria-label=${fresh ? `Notifications, ${fresh} new` : 'Notifications'} title="Notifications" onClick=${showNotices}><${Icon} name="bell" size="22" />${fresh > 0 && html`<b class="num" aria-hidden="true">${fresh > 9 ? '9+' : fresh}</b>`}</button>
        </div>
      </div>
      <div class="content">
        <${Guard} key=${page}><${Page} app=${app} /><//>
      </div>
    </main>
    ${menu && html`<${PhoneMenu} onClose=${() => setMenu(false)}><nav aria-label="All pages">${links}</nav>
      <a class="me" href="#profile" aria-current=${page === 'profile' ? 'page' : undefined}><i aria-hidden="true">${[...name][0].toUpperCase()}</i><span>${name}</span><b class="sr">Profile</b></a><//>`}
    <nav class="dock" aria-label="Main">${dock.slice(0, 2)}<button type="button" aria-label="Add transaction" onClick=${() => app.open('transaction')}><${Icon} name="plus" /></button>${dock.slice(2)}
      <button type="button" class=${`more-tab ${DOCK.includes(page) ? '' : 'here'}`} aria-haspopup="dialog" aria-expanded=${menu} onClick=${() => setMenu(true)}><${Icon} name="burger" /><span>More</span>${!DOCK.includes(page) && html`<b class="sr">, you are on ${heads[page].title}</b>`}</button></nav>
    <${OpenSheet} app=${app} />
    ${accountSheet && html`<${AccountSheet} app=${app} name=${accountSheet} close=${() => setAccountSheet(null)} />`}
    ${message}
  </div>`;
}

window.ReactDOM.createRoot(document.getElementById('root')).render(html`<${App} />`);
