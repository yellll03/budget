// The app frame: loads the records, moves between pages, saves changes and offers undo.
import { html, useCallback, useEffect, useMemo, useRef, useState } from './react.js';
import { Icon, api } from './ui.js';
import { Coin as CoinArt, Wordmark } from './brand.js';
import { AccountSheet, Entry, Welcome } from './account.js';
import { Assistant, Budget, Goals, Home, Profile } from './pages.js';
import { Chat } from './chat.js';
import { Calendar } from './calendar.js';
import { OpenSheet } from './sheets.js';
import { overview } from './money.js';
import { lookAhead } from './calendar-data.js';
import { longDate, shortDate, useCurrency } from './format.js';

const NAV = [['home', 'Home'], ['budget', 'Budget'], ['calendar', 'Calendar'], ['goals', 'Goals'], ['assistant', 'Assistant']];
const PAGES = { home: Home, budget: Budget, calendar: Calendar, goals: Goals, assistant: Assistant, profile: Profile };
const pageFromAddress = () => (window.location.hash.slice(1) in PAGES ? window.location.hash.slice(1) : 'home');

const Loading = () => html`<div class="loading" role="status"><span class="sr">Loading your records</span><i /><i /><i /><i /></div>`;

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
  const [panel, setPanel] = useState(false);
  const heading = useRef();
  const moved = useRef(false);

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
    const change = () => { setPage(pageFromAddress()); moved.current = true; };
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
    const timer = setTimeout(() => setToast(null), toast.undo ? 8000 : 4000);
    return () => clearTimeout(timer);
  }, [toast]);

  const view = useMemo(() => state && overview(state), [state]);

  function leave(ended) {
    setNotice(ended ? 'Your session has expired. Please sign in again.' : '');
    setSession((old) => ({ ...old, username: null }));
    setState(null); setSheet(null); setAccountSheet(null); setToast(null); setChat([]); setPanel(false);
  }
  const say = (text, undo) => setToast({ text, undo, id: Date.now() });
  const act = async (message, method, path, body) => {
    try {
      const result = await api(method, path, body);
      useCurrency(result.state.settings.currency);
      setState(result.state);
      setSheet(null);
      say(message, result.undo);
    } catch (error) {
      if (error.status === 401) leave(true);
      throw error;
    }
  };
  const undo = async () => {
    try {
      const result = await api('POST', 'undo', { token: toast.undo });
      useCurrency(result.state.settings.currency);
      setState(result.state);
      say('Undone');
    } catch (error) { say(error.message); }
  };
  const go = (to, nextTab) => {
    if (nextTab) setTab(nextTab);
    if (window.location.hash.slice(1) !== to) window.location.hash = to;
  };
  const signOut = async () => { try { await api('POST', 'signout'); window.location.hash = ''; leave(false); } catch (error) { say(error.message); } };

  if (failure && !state) {
    return html`<div class="center"><${Wordmark} height="30" /><p>${failure}</p><button type="button" class="primary" onClick=${load}>Try Again</button></div>`;
  }
  if (!session) return html`<div class="center"><${Wordmark} height="30" /><${Loading} /></div>`;
  if (!session.username) return html`<${Entry} inviteOnly=${session.invite_only} notice=${notice} onEnter=${async () => { setNotice(''); await load(); }} />`;
  if (!state) return html`<div class="center"><${Wordmark} height="30" /><${Loading} /></div>`;

  const app = {
    state, view, session, page, tab, day, setDay, sheet, chat, setChat, panel,
    act, say, go, signOut, reload: load, refreshSession: load,
    guided: async () => { try { await api('PUT', 'settings', { onboarded: false }); await load(); } catch (error) { say(error.message); } },
    open: (name, props) => setSheet([name, props]), close: () => setSheet(null), account: setAccountSheet,
  };
  if (!state.settings.onboarded) return html`<${Welcome} app=${app} />`;

  const name = state.settings.display_name || session.username;
  const Page = PAGES[page];
  const empty = !(state.transactions.length + state.bills.length + state.income.length + state.goals.length + state.notes.length) && !view.cash;
  const hour = new Date().getHours();
  const [greeting, sky] = hour < 5 || hour >= 18 ? ['Good evening', 'moon'] : hour < 12 ? ['Good morning', 'sun'] : ['Good afternoon', hour < 16 ? 'sun' : 'dusk'];
  const [next] = lookAhead(state, view);
  const count = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
  const soon = next && `${next.title} ${next.days === 0 ? 'is today' : `in ${count(next.days, 'day')}`}`;
  const openGoals = view.goals.filter((g) => g.left > 0).length;
  const heads = {
    home: { icon: sky, title: `${greeting}, ${name}`, text: [longDate(state.today), soon].filter(Boolean).join('. ') },
    budget: { icon: 'budget', title: 'Budget', text: `${shortDate(view.cycle.start)} to ${shortDate(view.cycle.end)}` },
    calendar: { icon: 'calendar', title: 'Calendar', text: soon ? `Next: ${soon}` : 'Bills, paydays, goals and notes in one place' },
    goals: { icon: 'goals', title: 'Goals', text: openGoals ? count(openGoals, 'active goal') : 'Save for what matters to you' },
    assistant: { icon: 'assistant', title: 'Assistant', text: 'Record spending, check a purchase or plan your savings' },
    profile: { icon: 'user', title: 'Profile', text: session.email || session.username },
  };
  const links = NAV.map(([id, label]) => html`<a key=${id} href=${`#${id}`} aria-current=${page === id ? 'page' : undefined}><${Icon} name=${page === id ? id : `${id}-line`} /><span>${label}</span></a>`);
  const roomy = page !== 'assistant' && page !== 'calendar'; // the calendar needs the full width
  const showPanel = panel && roomy;

  return html`<div class=${`frame ${showPanel ? 'with-panel' : ''}`}>
    <a class="skip" href="#main" onClick=${(e) => { e.preventDefault(); heading.current?.focus(); }}>Skip to content</a>
    <header class="side">
      <a class="brand" href="#home" aria-label="Montra home"><${Wordmark} height="26" turn=${toast?.undo ? toast.id : undefined} /></a>
      <nav aria-label="Main">${links}</nav>
      <a class="talk-link" href="#assistant" aria-label="Assistant" aria-current=${page === 'assistant' ? 'page' : undefined}><${Icon} name="assistant" /></a>
      <a class="me" href="#profile" aria-current=${page === 'profile' ? 'page' : undefined}><i aria-hidden="true">${name[0].toUpperCase()}</i><span>${name}</span><b class="sr">Profile</b></a>
    </header>
    <main id="main">
      <div class=${`page-head ${page}`}>
        <svg class="head-art" viewBox="0 0 520 200" aria-hidden="true" preserveAspectRatio="xMaxYMid slice"><circle cx="410" cy="120" r="150" /><circle cx="410" cy="120" r="108" /><circle cx="410" cy="120" r="66" /><g transform="translate(86 74) scale(.42)"><${CoinArt} /></g><g transform="translate(24 112) scale(.26)"><${CoinArt} /></g><g transform="translate(138 122) scale(.18)"><${CoinArt} /></g></svg>
        <div class="head-inner">
          <span class="head-icon" aria-hidden="true"><${Icon} name=${heads[page].icon} size="28" /></span>
          <div class="head-text"><h1 ref=${heading} tabIndex="-1">${heads[page].title}</h1><p>${heads[page].text}</p></div>
          <div class="buttons">
            ${roomy && html`<button type="button" class="panel-toggle" aria-pressed=${panel} onClick=${() => setPanel(!panel)}><${Icon} name="assistant" size="20" />Assistant</button>`}
            ${(page === 'budget' || (page === 'home' && !empty)) && html`<button type="button" class="gold add" onClick=${() => app.open('transaction')}><${Icon} name="plus" size="18" />Add Transaction</button>`}</div>
        </div>
        ${state.settings.sample === 1 && page !== 'profile' && html`<p class="sample">You are viewing sample data. <button type="button" class="link" onClick=${() => app.open('erase')}>Use my own data</button></p>`}
      </div>
      <div class="content">
        <${Page} app=${app} />
      </div>
    </main>
    ${showPanel && html`<aside class="panel" aria-label="Assistant"><${Chat} app=${app} /></aside>`}
    <nav class="dock" aria-label="Main">${links.slice(0, 2)}<button type="button" aria-label="Add transaction" onClick=${() => app.open('transaction')}><${Icon} name="plus" /></button>${links.slice(2, 4)}</nav>
    <${OpenSheet} app=${app} />
    ${accountSheet && html`<${AccountSheet} app=${app} name=${accountSheet} close=${() => setAccountSheet(null)} />`}
    <div class="toast" role="status">${toast && html`<div key=${toast.id}><span>${toast.text}</span>${toast.undo && html`<button type="button" onClick=${undo}>Undo</button>`}</div>`}</div>
  </div>`;
}

window.ReactDOM.createRoot(document.getElementById('root')).render(html`<${App} />`);
