// The page people see before they sign in. Its one big idea: every coin is ₱250 of a ₱10,000 payday.
// The coins pay the bills, fill the jar, and what is left is safe to spend.
import { html, useEffect, useLayoutEffect, useRef, useState } from './react.js';
import { Mark, Wordmark } from './brand.js';
import { JAR_AMOUNTS } from './money.js';

const COIN = 250;
const BILLS = [['Rent', 10], ['Electricity', 4], ['Mobile load', 2]];
const JAR = 6;
const PURSE = 18;
const ALL = 40;
const HEAP = [7, 6, 5]; // coins in each layer, the lowest first
const TREATS = [['Milk tea', 1, 'cup'], ['Lipstick', 2, 'lipstick'], ['New game', 4, 'game'], ['Sneakers', 14, 'shoe']];
const peso = (amount) => `₱${amount.toLocaleString('en-PH')}`;
const still = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;

const PICTURES = {
  cup: html`<path d="M15 20h34l-4 36H19z" fill="#d9a066" /><path d="M16 29h32l-.8 7H16.800z" fill="#fff4dc" /><g fill="#430a19"><circle cx="25" cy="50" r="3" /><circle cx="33" cy="51" r="3" /><circle cx="40" cy="49" r="3" /><circle cx="29" cy="44" r="3" /><circle cx="37" cy="44" r="3" /></g><path d="M12 20h40" stroke="#5e1226" stroke-width="5" stroke-linecap="round" /><path d="M35 19 40 5" stroke="#f2b632" stroke-width="5" stroke-linecap="round" />`,
  lipstick: html`<path d="M24 28V16l14-9v21z" fill="#c2334f" /><path d="M22 27h18v11H22z" fill="#f2b632" /><path d="M18 37h26v21H18z" fill="#5e1226" /><path d="M18 43h26" stroke="#a4566b" stroke-width="2" />`,
  game: html`<path d="M18 20h28c10 0 13 10 14 21 1 9-8 11-13 4l-4-5H21l-4 5c-5 7-14 5-13-4 1-11 4-21 14-21z" fill="#5e1226" /><path d="M20 25v10M15 30h10" stroke="#fff" stroke-width="4" stroke-linecap="round" /><circle cx="42" cy="33" r="3" fill="#f2b632" /><circle cx="48" cy="27" r="3" fill="#f2b632" />`,
  shoe: html`<path d="M5 22c5 4 11 3 15-2l5 3c5 10 14 13 27 15 6 1 8 4 8 9H5z" fill="#fff" stroke="#5e1226" stroke-width="3" stroke-linejoin="round" /><path d="M4 47h57v3a5 5 0 0 1-5 5H9a5 5 0 0 1-5-5z" fill="#f2b632" /><path d="m27 31 6-5M33 35l6-5M39 38l5-5" stroke="#5e1226" stroke-width="3" stroke-linecap="round" />`,
};
const Picture = ({ name }) => html`<svg viewBox="0 0 64 64" aria-hidden="true">${PICTURES[name]}</svg>`;

/** Moves a coin the way a thrown one moves: steady sideways, faster and faster down, then one small bounce. */
function toss(coin, from, { delay = 0, time = 620, back = false } = {}) {
  const to = coin.getBoundingClientRect();
  const x = from.x - (to.x + to.width / 2);
  const y = from.y - (to.y + to.height / 2);
  const timing = { duration: time, delay, fill: back ? 'forwards' : 'backwards' };
  const inside = coin.firstElementChild;
  const [start, end] = back ? ['translate(0)', `translateX(${x}px)`] : [`translateX(${x}px)`, 'translate(0)'];
  coin.animate([{ transform: start, opacity: back ? 1 : 0 }, { opacity: 1, offset: 0.01 }, { transform: end, opacity: 1 }], { ...timing, easing: 'linear' });
  if (back) {
    return inside.animate([{ transform: 'none', easing: 'cubic-bezier(.2,.7,.5,1)' }, { transform: `translateY(${Math.min(0, y) - 70}px)`, offset: 0.45, easing: 'cubic-bezier(.5,0,.8,.4)' }, { transform: `translateY(${y}px) scale(.7)` }], timing).finished;
  }
  return inside.animate([{ transform: `translateY(${y}px)`, easing: 'cubic-bezier(.45,0,.85,.55)' }, { transform: 'none', offset: 0.74, easing: 'ease-out' }, { transform: 'translateY(-9px)', offset: 0.87, easing: 'ease-in' }, { transform: 'none' }], timing).finished;
}

const Coin = ({ style }) => html`<i class="l-coin" style=${style}><b><${Mark} size="100%" /></b></i>`;
const middle = (element) => { const box = element.getBoundingClientRect(); return { x: box.x + box.width / 2, y: box.y + box.height / 2 }; };

function Payday() {
  const stage = useRef();
  const slip = useRef();
  const [landed, setLanded] = useState(() => (still() ? ALL : 0));
  const [round, setRound] = useState(0);
  const [bought, setBought] = useState([]);
  const [short, setShort] = useState(null);
  const [busy, setBusy] = useState(false);
  const returning = useRef(null);
  const done = landed === ALL;

  // One coin after another, in the order the money should go: bills, savings, then the rest.
  useLayoutEffect(() => {
    if (still()) { setLanded(ALL); return undefined; }
    const timers = [];
    const coins = [...stage.current.querySelectorAll('.l-coin')];
    const from = middle(slip.current);
    let at = round ? 100 : 500;
    coins.forEach((coin, i) => {
      toss(coin, from, { delay: at });
      timers.push(setTimeout(() => setLanded(i + 1), at + 460));
      at += i === 15 || i === 21 ? 420 : i < 16 ? 85 : i < 22 ? 130 : 50; // a breath between the three
    });
    return () => { timers.forEach(clearTimeout); coins.forEach((coin) => coin.getAnimations({ subtree: true }).forEach((a) => a.cancel())); };
  }, [round]);

  // Something put back: its coins come from the shelf again.
  useLayoutEffect(() => {
    if (!returning.current) return;
    const { from, count } = returning.current;
    returning.current = null;
    if (!still()) [...stage.current.querySelectorAll('.l-heap .l-coin')].slice(-count).forEach((coin, i) => toss(coin, from, { delay: i * 35, time: 480 }));
  }, [bought]);

  const spent = TREATS.filter(([name]) => bought.includes(name)).reduce((total, [, coins]) => total + coins, 0);
  const inBills = Math.min(landed, 16);
  const inJar = Math.min(Math.max(landed - 16, 0), JAR);
  const inPurse = Math.max(landed - 22, 0) - spent;

  const pick = async ([name, cost], button) => {
    if (!done || busy) return;
    setShort(null);
    if (bought.includes(name)) {
      returning.current = { from: middle(button), count: cost };
      setBought(bought.filter((other) => other !== name));
      return;
    }
    if (cost > PURSE - spent) { setShort([name, (cost - (PURSE - spent)) * COIN]); return; }
    if (!still()) {
      setBusy(true);
      const to = middle(button);
      await Promise.all([...stage.current.querySelectorAll('.l-heap .l-coin')].slice(-cost).reverse().map((coin, i) => toss(coin, to, { delay: i * 35, time: 520, back: true }))).catch(() => {});
      setBusy(false);
    }
    setBought((old) => [...old, name]);
  };
  const again = () => { setBought([]); setShort(null); setLanded(0); setRound(round + 1); };

  let left = PURSE - spent;
  const heap = HEAP.map((size) => { const here = Math.min(size, left); left -= here; return here; });
  const say = !done ? 'Payday first pays the bills, then your savings.'
    : short ? `${short[0]} is ${peso(short[1])} more than you can spend. Your bills and savings stay safe, so it waits for next payday.`
      : bought.length ? `You still have ${peso(inPurse * COIN)} to spend. The bills are paid and your savings didn’t move.`
        : `The bills are paid, ${peso(JAR * COIN)} is saved, and ${peso(PURSE * COIN)} is yours. Pick a treat.`;
  let row = 0;
  return html`<div class="l-stage" ref=${stage}>
    <div class="l-slip" ref=${slip}><span>Payday</span><strong class="num">${peso((ALL - landed) * COIN)}</strong></div>
    <div class="l-places" key=${round}>
      <section class="l-bills" aria-label=${`Bills, ${peso(4000)}`}>
        <h2>Bills <span class="num">${peso(inBills * COIN)}</span></h2>
        ${BILLS.map(([name, count]) => { row += count; const paid = landed >= row; return html`<div key=${name} class="l-bill"><span>${name}</span><em class=${paid ? 'paid' : ''}>${paid ? 'Paid' : peso(count * COIN)}</em>
          <div class="l-line" aria-hidden="true">${Array.from({ length: count }, (_, i) => html`<${Coin} key=${i} />`)}</div></div>`; })}
      </section>
      <section class="l-jar" aria-label=${`Savings, ${peso(1500)}`}>
        <div class="l-glass" aria-hidden="true"><div class="l-inside">${Array.from({ length: JAR }, (_, i) => html`<${Coin} key=${i} style=${{ rotate: `${[-8, 6, 14, -12, 9, -5][i]}deg` }} />`)}</div>
          <svg viewBox="0 0 160 190" preserveAspectRatio="none"><path d="M34 26h92c0 16 22 20 22 46v92c0 13-8 20-20 20H32c-12 0-20-7-20-20V72c0-26 22-30 22-46z" fill="rgb(255 255 255 / .3)" stroke="#c9b9ae" stroke-width="4" /><rect x="27" y="6" width="106" height="20" rx="6" fill="#5e1226" /><path d="M26 84v62" stroke="#fff" stroke-width="7" stroke-linecap="round" /></svg></div>
        <h2>Savings <span class="num">${peso(inJar * COIN)}</span></h2>
      </section>
      <section class="l-purse" aria-label="Yours to spend">
        <div class="l-heap" aria-hidden="true">${heap.map((count, layer) => html`<div key=${layer}>${Array.from({ length: count }, (_, i) => html`<${Coin} key=${i} />`)}</div>`)}
          <svg viewBox="0 0 260 104" preserveAspectRatio="none"><path d="M26 20C2 44-6 100 46 100h168c52 0 44-56 20-80z" fill="#5e1226" /><path d="M66 24c-8 14-10 26-8 40M130 24v44M194 24c8 14 10 26 8 40" fill="none" stroke="#430a19" stroke-width="4" stroke-linecap="round" /><path d="M24 20h212" stroke="#c98f16" stroke-width="13" stroke-linecap="round" /><path d="M24 18h212" stroke="#f2b632" stroke-width="9" stroke-linecap="round" /><circle cx="121" cy="13" r="10" fill="#f2b632" stroke="#c98f16" stroke-width="2.500" /><circle cx="140" cy="13" r="10" fill="#f2b632" stroke="#c98f16" stroke-width="2.500" /></svg></div>
        <h2>You can spend <span class="num">${peso(inPurse * COIN)}</span></h2>
      </section>
    </div>
    <div class="l-shelf"><div class="l-treats" role="group" aria-label="Pick a treat">${TREATS.map((treat) => { const [name, cost, picture] = treat; const has = bought.includes(name); return html`<button key=${name} type="button" aria-pressed=${has} disabled=${!done} onClick=${(event) => pick(treat, event.currentTarget)}>
        <${Picture} name=${picture} /><span>${name}<small class="num">${has ? 'Bought' : peso(cost * COIN)}</small></span></button>`; })}</div>
      <p class="l-say" role="status">${say} ${done && html`<button type="button" class="link" onClick=${again}>Play again</button>`}</p></div>
  </div>`;
}

/** Runs once, the first time the element is well inside the window. */
function useSeen() {
  const ref = useRef();
  const [seen, setSeen] = useState(false);
  useEffect(() => {
    const watcher = new IntersectionObserver(([entry]) => { if (entry.isIntersecting) { setSeen(true); watcher.disconnect(); } }, { threshold: 0.45 });
    watcher.observe(ref.current);
    return () => watcher.disconnect();
  }, []);
  return [ref, seen];
}

const SAVED = 24; // today, in this example
function JarMonth() {
  const [ref, seen] = useSeen();
  const [amount, setAmount] = useState(20);
  const [days, setDays] = useState(0);
  useEffect(() => {
    if (!seen) return undefined;
    if (still()) { setDays(SAVED); return undefined; }
    const timer = setInterval(() => setDays((n) => { if (n >= SAVED) { clearInterval(timer); return n; } return n + 1; }), 70);
    return () => clearInterval(timer);
  }, [seen]);
  return html`<section class="l-month"><div class="l-words"><h2>Save a coin a day and watch the month fill up</h2>
      <p>Choose a small amount for your Savings Jar. Every day you drop it in turns into a coin on your calendar.</p>
      <div class="l-amounts" role="group" aria-label="Amount a day">${JAR_AMOUNTS.slice(0, 4).map((centavos) => centavos / 100).map((value) => html`<button key=${value} type="button" aria-pressed=${value === amount} onClick=${() => setAmount(value)}>${peso(value)}</button>`)}</div>
      <p class="l-year"><strong class="num">${peso(amount * 365)}</strong> after a year of ${peso(amount)} a day</p></div>
    <ol class="l-days" ref=${ref} aria-label="A month with 24 days saved">${Array.from({ length: 30 }, (_, i) => html`<li key=${i} class=${i < days ? 'saved' : ''}><span>${i + 1}</span>${i < days && html`<${Mark} size="100%" />`}</li>`)}</ol></section>`;
}

const WALLETS = [['Maya Savings', 'E-wallet', 4500], ['BDO Savings', 'Bank', 18000], ['SeaBank', 'For family', 5000]];
function Wallets() {
  const [off, setOff] = useState(['SeaBank']);
  const total = WALLETS.filter(([name]) => !off.includes(name)).reduce((sum, [, , amount]) => sum + amount, 0);
  return html`<section class="l-wallets"><h2>Every e-wallet and bank in one place</h2><p>Holding money for someone else? Switch that account off and it leaves your total.</p>
    <ul>${WALLETS.map(([name, kind, amount]) => { const on = !off.includes(name); return html`<li key=${name} class=${on ? '' : 'off'}><span><strong>${name}</strong><small>${kind}</small></span><b class="num">${peso(amount)}</b>
      <button type="button" class="l-switch" role="switch" aria-checked=${on} aria-label=${`Count ${name}`} onClick=${() => setOff(on ? [...off, name] : off.filter((other) => other !== name))}><i /></button></li>`; })}</ul>
    <p class="l-total"><span>Net savings</span><strong class="num" aria-live="polite">${peso(total)}</strong></p></section>`;
}

const Alerts = () => html`<section class="l-alerts"><h2>Know about a bill before it’s late</h2><p>Turn on reminders and Montra tells you the day before, on the day, and if one slips.</p>
  <ul>${[['Electricity is due tomorrow', '8:00 AM'], ['Rent is due today', '8:00 AM'], ['Salary is expected today', '8:00 AM']].map(([title, time]) => html`<li key=${title}><${Mark} size="36" /><span><strong>${title}</strong><small>Open Montra to see the details.</small></span><time>${time}</time></li>`)}</ul></section>`;

/** start('create') and start('sign-in') open the matching form. */
export function Landing({ start }) {
  return html`<div class="landing">
    <header class="l-top"><${Wordmark} height="30" /><div class="buttons"><button type="button" class="link" onClick=${() => start('sign-in')}>Sign In</button><button type="button" class="primary" onClick=${() => start('create')}>Create Account</button></div></header>
    <main>
      <div class="l-hero"><div class="l-words"><h1>No choosing between living today and saving for tomorrow.</h1><p>Pay the bills, buy the treat, keep the savings. That’s our Montra.</p>
        <div class="buttons"><button type="button" class="add" onClick=${() => start('create')}>Create Account</button><span>Free, and made for pesos</span></div></div>
        <${Payday} /></div>
      <${JarMonth} />
      <div class="l-pair"><${Wallets} /><${Alerts} /></div>
      <section class="l-end"><h2>Your next payday could go like this.</h2><button type="button" class="primary" onClick=${() => start('create')}>Create Account</button></section>
    </main>
    <footer class="l-foot"><${Wordmark} height="20" /><p>Your money. Your lifestyle.</p></footer></div>`;
}
