// The Savings Jar: pick a small amount, drop it in every day or week, and watch the calendar fill up.
import { html, useEffect, useRef, useState } from './react.js';
import { Facts, Form, Icon, Meter, Section } from './ui.js';
import { Coin } from './brand.js';
import { addDays, addMonths, startOfWeek } from './dates.js';
import { fullDate, longDate, money, shortDate, symbol } from './format.js';
import { JAR_AMOUNTS, jarBy } from './money.js';
import { afterDeleting, sourceFor, sourceProblem } from './checks.js';
import { monthGrid } from './calendar-data.js';
import { accountField } from './accounts-page.js';
import { createPile } from './pile.js';

/** The usual choices, and the jar's own amount when a change of currency made it something else. */
const amountsFor = (jar) => (jar && !JAR_AMOUNTS.includes(jar.jar_amount) ? [jar.jar_amount, ...JAR_AMOUNTS] : JAR_AMOUNTS).map((n) => [n, peso(n)]);
const peso = (centavos) => `${symbol()}${(centavos / 100).toLocaleString('en-PH')}`; // the choices are never hidden
const everyDay = (jar) => (jar.jar_every === 'week' ? 'a week' : 'a day');
const biggest = (view) => sourceFor(view, view.jar?.jar_amount); // an account that has enough

/** Drops one coin, from whichever everyday account holds the most unless another is given. */
export const dropCoin = (app, date = app.state.today, account = biggest(app.view)) =>
  app.act(`${money(app.view.jar.jar_amount)} dropped in your jar`, 'POST', 'jar/drop', { date, account_id: account }).catch((error) => app.say(error.message));

const MOST = 27; // the jar looks full from here on
const REACH = 28; // how far the jar can be pulled: never over the buttons beside it
const LEAN = .2; // degrees it leans for each unit it is pulled

const REST = [100, -10]; // where the next coin waits, just above the slot
const LID = 28;
const still = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;

/** Moves something for `ms`, a frame at a time. Resolves when it has arrived. */
const glide = (ms, step) => new Promise((done) => {
  const begin = performance.now();
  const frame = (now) => { const t = Math.min(1, (now - begin) / ms); step(t); if (t < 1) requestAnimationFrame(frame); else done(); };
  requestAnimationFrame(frame);
});

/**
 * The coin to drop in. It follows the finger or mouse. Let go over the jar, or just tapped, it goes through the slot and is
 * saved; let go anywhere else, it returns. The Drop button does the same thing for keyboards and screen readers.
 */
function HandCoin({ onDrop, busy, onOver }) {
  const coin = useRef();
  const clip = useRef();
  const at = useRef(REST);
  const held = useRef(null);
  const moving = useRef(false);
  const put = (x, y, turn = 0) => { at.current = [x, y]; coin.current?.setAttribute('transform', `translate(${x} ${y}) rotate(${turn})`); };
  const point = (event) => { const p = new DOMPoint(event.clientX, event.clientY).matrixTransform(coin.current.ownerSVGElement.getScreenCTM().inverse()); return [p.x, p.y]; };
  const over = ([x, y]) => x > 14 && x < 186 && y > 4 && y < 236;
  const go = async ([x, y], ms, ease = (t) => 1 - (1 - t) ** 3) => {
    const [x0, y0] = at.current;
    if (!still()) await glide(ms, (t) => put(x0 + (x - x0) * ease(t), y0 + (y - y0) * ease(t), (x - x0) * .12 * (1 - t)));
    put(x, y);
  };
  const insert = async () => {
    moving.current = true;
    await go([100, REST[1] - 4], 170);
    clip.current?.setAttribute('clip-path', 'url(#jar-slot)'); // from here on, the lid hides what is already inside
    await go([100, LID + 22], 230, (t) => t * t);
    await onDrop();
    clip.current?.removeAttribute('clip-path');
    put(...REST);
    if (coin.current && !still()) await coin.current.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 250 }).finished;
    moving.current = false;
  };
  const down = (event) => {
    if (busy || moving.current || event.button > 0) return;
    const [x, y] = point(event);
    held.current = { dx: x - at.current[0], dy: y - at.current[1], moved: false, from: [x, y] };
    event.currentTarget.setPointerCapture(event.pointerId);
  };
  const move = (event) => {
    const hold = held.current;
    if (!hold) return;
    const [x, y] = point(event);
    if (Math.hypot(x - hold.from[0], y - hold.from[1]) > 6) hold.moved = true;
    if (!hold.moved) return;
    put(x - hold.dx, y - hold.dy, Math.max(-20, Math.min(20, (x - hold.from[0]) * .15)));
    onOver(over(at.current));
  };
  const up = async (event) => {
    const hold = held.current;
    if (!hold) return;
    held.current = null;
    onOver(false);
    if (event.type === 'pointerup' && (!hold.moved || over(at.current))) await insert();
    else { moving.current = true; await go(REST, 260); moving.current = false; }
  };
  return html`<defs><clipPath id="jar-slot"><rect x="0" y="-60" width="200" height=${60 + LID} /></clipPath></defs>
    <g ref=${clip}><g ref=${coin} class="hand-coin coin" transform=${`translate(${REST.join(' ')})`} aria-hidden="true" onPointerDown=${down} onPointerMove=${move} onPointerUp=${up} onPointerCancel=${up}>
      <circle r="34" fill="transparent" /><g transform="scale(.38)"><circle r="62" fill="#b9780c" /><${Coin} /></g></g></g>`;
}

/**
 * The jar itself. A mouse moved across the coins pushes them, dragging the jar shakes it, a tap knocks on the glass,
 * and one more saved coin falls in on top of the others. It stands still again, and costs nothing, once the coins rest.
 */
function JarPicture({ count, dropped = count, onDrop, busy }) {
  const [ready, setReady] = useState(false);
  const shown = Math.min(count, MOST);
  const pile = useRef(null);
  pile.current ??= createPile(shown);
  const before = useRef(dropped);
  const body = useRef();
  const faces = useRef([]);
  const live = useRef({ x: 0, y: 0, vx: 0, vy: 0, hold: null, pointer: null, frame: 0, last: 0 }); // the jar's own movement
  const spot = (c) => (c ? `translate(${c.x.toFixed(2)} ${c.y.toFixed(2)}) rotate(${c.turn.toFixed(1)}) scale(.25)` : 'translate(100 -200)');

  const draw = () => {
    const { x, y } = live.current;
    body.current?.setAttribute('transform', `translate(${x.toFixed(2)} ${y.toFixed(2)}) rotate(${(x * LEAN).toFixed(2)} 100 228)`);
    faces.current.forEach((face, i) => face?.setAttribute('transform', spot(pile.current.coins[i])));
  };
  const tick = (now) => {
    const jar = live.current;
    const time = Math.min(1 / 30, Math.max(1 / 240, (now - jar.last) / 1000));
    jar.last = now;
    const [vx, vy, px, py] = [jar.vx, jar.vy, jar.x, jar.y];
    if (jar.hold?.moved) {
      jar.x += (jar.hold.x - jar.x) * .55; jar.y += (jar.hold.y - jar.y) * .55;
      jar.vx = (jar.x - px) / time; jar.vy = (jar.y - py) / time;
    } else { // let go: it swings back to its place
      jar.vx += (-320 * jar.x - 15 * jar.vx) * time; jar.vy += (-320 * jar.y - 15 * jar.vy) * time;
      jar.x += jar.vx * time; jar.y += jar.vy * time;
      if (Math.abs(jar.x) + Math.abs(jar.y) < .05 && Math.abs(jar.vx) + Math.abs(jar.vy) < 1) { jar.x = 0; jar.y = 0; jar.vx = 0; jar.vy = 0; }
    }
    pile.current.move(time, { tilt: (-jar.x * LEAN * Math.PI) / 180, jolt: [jar.vx - vx, jar.vy - vy], pointer: jar.hold ? null : jar.pointer });
    draw();
    jar.frame = pile.current.resting && !jar.hold && !jar.x && !jar.y ? 0 : requestAnimationFrame(tick);
  };
  const start = () => {
    if (live.current.frame || still()) return;
    live.current.last = performance.now();
    live.current.frame = requestAnimationFrame(tick);
  };
  useEffect(() => () => cancelAnimationFrame(live.current.frame), []);
  useEffect(() => {
    const { coins } = pile.current;
    if (still()) pile.current.fill(shown);
    else {
      if (dropped > before.current) pile.current.drop();
      while (coins.length > shown) coins.shift();
      while (coins.length < shown) pile.current.drop();
      pile.current.wake();
      start();
    }
    before.current = dropped;
    draw();
  }, [dropped, shown]);

  const point = (event) => { const p = new DOMPoint(event.clientX, event.clientY).matrixTransform(event.currentTarget.ownerSVGElement.getScreenCTM().inverse()); return [p.x, p.y]; };
  const down = (event) => {
    if (event.button > 0) return;
    const [x, y] = point(event);
    live.current.hold = { from: [x, y], x: 0, y: 0, moved: false };
    event.currentTarget.setPointerCapture(event.pointerId);
  };
  const move = (event) => {
    const { hold } = live.current;
    const [x, y] = point(event);
    if (hold) {
      const [dx, dy] = [x - hold.from[0], y - hold.from[1]];
      if (Math.hypot(dx, dy) > 5) hold.moved = true;
      hold.x = Math.max(-REACH, Math.min(REACH, dx)); hold.y = Math.max(-REACH, Math.min(REACH / 4, dy));
    } else if (event.pointerType === 'mouse') { live.current.pointer = [x, y]; pile.current.wake(); }
    start();
  };
  const up = (event) => {
    const { hold } = live.current;
    live.current.hold = null;
    if (hold && !hold.moved && event.type === 'pointerup') pile.current.knock(hold.from[0]);
    start();
  };
  return html`<svg class=${`jar-picture ${onDrop ? 'takes' : ''} ${ready ? 'jar-open' : ''}`} viewBox=${onDrop ? '0 -40 200 280' : '0 0 200 240'} role="img" aria-label=${`A jar with ${count} ${count === 1 ? 'coin' : 'coins'}`}>
    <defs><clipPath id="jar-inside"><rect x="0" y="46" width="200" height="190" /></clipPath></defs>
    <g ref=${body} class="body" onPointerDown=${down} onPointerMove=${move} onPointerUp=${up} onPointerCancel=${up} onPointerLeave=${() => { live.current.pointer = null; }}>
    <path class="glass" d="M44 44H156V52C156 60 178 66 178 86V204a24 24 0 0 1-24 24H46a24 24 0 0 1-24-24V86C22 66 44 60 44 52Z" fill="#fffdf8" stroke="#c9bdb3" stroke-width="3" />
    <g clipPath="url(#jar-inside)">${Array.from({ length: shown }, (_, i) => html`<g key=${i} class="coin" ref=${(face) => { faces.current[i] = face; }} transform=${spot(pile.current.coins[i])}><circle r="62" fill="#b9780c" /><${Coin} /></g>`)}</g>
    <path d="M36 92V196" stroke="#fff" stroke-width="7" stroke-linecap="round" opacity=".75" fill="none" />
    <path d="M38 28H162a6 6 0 0 1 6 6V44a6 6 0 0 1-6 6H38a6 6 0 0 1-6-6V34a6 6 0 0 1 6-6Z" fill="var(--brand)" /><rect x="78" y="28" width="44" height="7" rx="3.500" fill="var(--brand-deep)" /></g>
    ${onDrop && html`<${HandCoin} onDrop=${onDrop} busy=${busy} onOver=${setReady} />`}</svg>`;
}

/** Choosing how much and how often, with what it could become. */
export function JarForm({ app, jar }) {
  const { view, state } = app;
  const [amount, setAmount] = useState(jar?.jar_amount ?? 5000);
  const plan = (v) => ({ jar_amount: amount, jar_every: v.jar_every });
  return html`<${Pick} legend="How much each time?" name="jar-amount" value=${amount} options=${amountsFor(jar)} onPick=${setAmount} />
    <${Form} submit=${jar ? 'Save Changes' : 'Start My Jar'} initial=${{ jar_every: jar?.jar_every ?? 'day', account_id: jar ? jar.account_id : state.accounts.find((a) => a.use === 'savings' && a.counted)?.id }}
      fields=${[{ name: 'jar_every', label: 'How often?', kind: 'choice', options: [['day', 'Every day'], ['week', 'Every week']] }, ...accountField(view, 'savings', 'Keep Money In')]}
      onSubmit=${(v) => app.act(jar ? 'Changes saved' : 'Your jar is ready', 'PUT', 'jar', { amount, every: v.jar_every, account_id: v.account_id ?? null })}
      remove=${jar && { what: 'Jar', question: `Delete your jar?${afterDeleting(view, jar)}`, run: () => app.act('Jar deleted', 'DELETE', `goals/${jar.id}`) }}>
      ${(v) => html`<p class="forecast" role="status">You could save <strong>${peso(jarBy(state, plan(v), addDays(state.today, 29)).more)}</strong> in 30 days and <strong>${peso(jarBy(state, plan(v), addDays(addMonths(state.today, 12), -1)).more)}</strong> in a year.</p>`}<//>`;
}

/** A month of coins: each day that was saved turns into one. */
function JarCalendar({ app, jar }) {
  const { state } = app;
  const { today, settings } = state;
  const [month, setMonth] = useState(today.slice(0, 7));
  const move = (by) => setMonth(addMonths(`${month}-01`, by).slice(0, 7));
  const last = addDays(addMonths(`${month}-01`, 1), -1);
  const names = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  const moves = state.moves.filter((m) => m.goal_id === jar.id);
  const add = (list) => list.reduce((n, m) => n + m.amount, 0);
  const on = (date) => moves.filter((m) => m.date === date);
  const inMonth = moves.filter((m) => m.date.startsWith(month));
  const droppedIn = add(inMonth.filter((m) => m.amount > 0));
  const takenOut = -add(inMonth.filter((m) => m.amount < 0));
  const saved = new Set([...jar.drops.keys()].filter((date) => date.startsWith(month)));
  const planned = (date) => date > today && (jar.jar_every === 'day' || date === startOfWeek(date, settings.week_start));
  const possible = jarBy(state, jar, last).total;
  const grid = monthGrid(month, settings.week_start);
  return html`<section class="jar-calendar" aria-labelledby="jar-month"><div>
    <div class="month-head"><h2 id="jar-month">${shortDate(`${month}-01`, true)}</h2><div class="buttons">
      ${month !== today.slice(0, 7) && html`<button type="button" class="small" onClick=${() => setMonth(today.slice(0, 7))}>Today</button>`}
      <button type="button" class="icon-button" aria-label="Previous month" onClick=${() => move(-1)}><${Icon} name="back" size="18" /></button>
      <button type="button" class="icon-button" aria-label="Next month" onClick=${() => move(1)}><${Icon} name="next" size="18" /></button></div></div>
    <div class="jar-days"><${WeekNames} names=${names} start=${settings.week_start} />${grid.map((date) => {
      if (!date.startsWith(month)) return html`<span key=${date} />`;
      const amount = jar.drops.get(date) ?? 0; // coins that were taken out no longer shade their day
      const out = -add(on(date).filter((m) => m.amount < 0));
      const look = ['jar-day', amount ? (jar.times.get(date) > 1 ? 'jar-two' : 'jar-one') : planned(date) ? 'jar-plan' : '', date === today && 'today'].filter(Boolean).join(' ');
      const inner = html`<b>${Number(date.slice(8))}</b><small class="num">${amount ? money(amount) : date === today ? 'Today' : ''}</small>${out > 0 && html`<small class="num out">${money(-out)}</small>`}`;
      const said = [amount && `${money(amount)} saved`, out && `${money(out)} taken out`].filter(Boolean).join(', ') || 'nothing saved';
      return date > today ? html`<span key=${date} class=${look}>${inner}</span>`
        : html`<button type="button" key=${date} class=${look} aria-label=${`${longDate(date)}: ${said}`} onClick=${() => app.open('jar-day', { date })}>${inner}</button>`;
    })}</div>
    <div class="legend"><span><i class="shade jar-one" />Saved</span><span><i class="shade jar-two" />Saved more than once</span><span><i class="shade jar-plan" />Still to come</span></div></div>
    <div class="jar-month" aria-live="polite">
      ${last >= today && html`<div class="jar-goal"><small>Possible in the jar by ${fullDate(last)}</small><strong class="num">${money(possible)}</strong>
        <${Meter} value=${jar.saved} max=${possible} label="In the jar so far" /><small>${money(jar.saved)} in the jar now</small></div>`}
      <${Facts} facts=${[['Days saved', String(saved.size)], ['In a row now', `${jar.streak} ${jar.jar_every === 'week' ? 'week' : 'day'}${jar.streak === 1 ? '' : 's'}`], ['Dropped in', money(droppedIn)], ['Taken out', money(-takenOut)]]} />
      ${month <= today.slice(0, 7) && html`<p class="hint">Missed a day? Choose it on the calendar to add it.</p>`}</div></section>`;
}
const WeekNames = ({ names, start }) => names.map((_, i) => html`<span class="jar-week" aria-hidden="true" key=${`w${i}`}>${names[(start + i) % 7]}</span>`);

export function JarPage({ app }) {
  const { state, view } = app;
  const { jar } = view;
  const [account, setAccount] = useState(biggest(view));
  const [busy, setBusy] = useState(false);
  if (!jar) {
    return html`<div class="jar-start"><${JarPicture} count=${3} /><section><h2>Start a Savings Jar</h2><p class="lead">Drop in a small amount every day or every week. Each one shades a day on your calendar.</p><${JarForm} app=${app} /></section></div>`;
  }
  const sources = view.accounts.filter((a) => a.use === 'everyday');
  const year = addDays(addMonths(state.today, 12), -1);
  const monthEnd = addDays(addMonths(`${state.today.slice(0, 7)}-01`, 1), -1);
  const run = async (work) => { setBusy(true); await work(); setBusy(false); };
  const drop = () => run(() => dropCoin(app, state.today, sources.some((a) => a.id === account) ? account : biggest(view)));
  const plan = (change) => run(() => app.act('Plan changed', 'PUT', 'jar', { amount: jar.jar_amount, every: jar.jar_every, account_id: jar.account_id, ...change }).catch((error) => app.say(error.message)));
  const weekly = jar.jar_every === 'week';
  return html`<div class="jar-page">
    <div class="jar-top"><section class="jar-now"><div class="jar-stage"><${JarPicture} count=${jar.count} dropped=${jar.dropped} busy=${busy} onDrop=${drop} /><p class="hint" aria-hidden="true">Drag the coin in, or shake the jar</p></div>
        <div class="jar-side"><div class="jar-head"><div><h2>In Your Jar</h2><p class="figure num" aria-live="polite">${money(jar.saved)}</p>
            <p class="lead">${money(jar.jar_amount)} ${everyDay(jar)}, ${jar.done ? 'done for' : 'not yet'} ${weekly ? 'this week' : 'today'}</p></div>
            <button type="button" class="link" onClick=${() => app.open('jar')}>Settings</button></div>
          <${Pick} legend="How much each time?" name="jar-now-amount" value=${jar.jar_amount} busy=${busy} options=${amountsFor(jar)} onPick=${(amount) => plan({ amount })} />
          <${Pick} legend="How often?" name="jar-now-every" two value=${jar.jar_every} busy=${busy} options=${[['day', 'Every day'], ['week', 'Every week']]} onPick=${(every) => plan({ every })} />
          <button type="button" class="add with-icon jar-drop" disabled=${busy} onClick=${drop}><${Icon} name="plus" size="18" />Drop ${money(jar.jar_amount)}${jar.done ? ' More' : ''}</button>
          <div class="jar-foot">${sources.length > 1 && html`<label class="jar-from">Take from <span class="select"><select value=${account ?? ''} onChange=${(e) => setAccount(Number(e.target.value) || null)}>${account === null && html`<option value="">Not in an account, ${money(view.loose)}</option>`}${sources.map((a) => html`<option key=${a.id} value=${a.id}>${a.name}, ${money(a.balance)}</option>`)}</select><${Icon} name="down" size="18" /></span></label>`}
            ${jar.saved > 0 && html`<button type="button" class="link" onClick=${() => app.open('move', { goal: jar, direction: 'out' })}>Take Money Out</button>`}</div></div></section>
      <${Section} title="Your Possible Savings"><dl class="jar-could">${[monthEnd, year].map((date) => html`<div key=${date}><dt>By ${fullDate(date)}</dt><dd class="num">${money(jarBy(state, jar, date).total)}</dd></div>`)}</dl>
        <p class="hint">If you drop ${money(jar.jar_amount)} ${everyDay(jar)} and do not miss one.</p><//></div>
    <${JarCalendar} app=${app} jar=${jar} /></div>`;
}

/** A row of choices where the chosen one is gold. */
const Pick = ({ legend, name, options, value, onPick, busy, two }) => html`<fieldset class="field"><legend>${legend}</legend><div class=${`coins ${two ? 'two' : ''}`}>
  ${options.map(([id, label]) => html`<label key=${id}><input type="radio" name=${name} checked=${value === id} disabled=${busy} onChange=${() => onPick(id)} /><span>${label}</span></label>`)}</div></fieldset>`;

/** One day on the jar's calendar: add what was missed, or take back a mistake. */
export function JarDay({ app, date }) {
  const { jar } = app.view;
  const amount = jar?.drops.get(date) ?? 0;
  if (!jar) return null;
  // Once part of it was taken out, the day can no longer be undone as a whole.
  const whole = amount > 0 && amount === app.state.moves.filter((m) => m.goal_id === jar.id && m.date === date && m.amount > 0).reduce((n, m) => n + m.amount, 0);
  return html`<${Facts} facts=${[['Saved on this day', money(amount)]]} />
    <${Form} submit=${`Drop ${money(jar.jar_amount)}`} initial=${{ account_id: biggest(app.view) ?? '' }} fields=${accountField(app.view, 'everyday', 'Take From', { check: (id) => sourceProblem(app.view, id, jar.jar_amount) })}
      onSubmit=${(v) => app.act(`${money(jar.jar_amount)} dropped in your jar`, 'POST', 'jar/drop', { date, account_id: v.account_id ?? null })}
      secondary=${whole && html`<button type="button" class="link" onClick=${() => app.open('confirm', {
        title: 'Take Back Savings?', yes: `Take Back ${money(amount)}`, no: 'Keep It Saved', text: `${money(amount)} leaves your jar and returns to your balance. This day will show as not saved.`,
        run: () => app.act('Taken back out of your jar', 'POST', 'jar/take-back', { date }),
      })}>Take Back ${money(amount)}</button>`} />`;
}

/** The way in from the Goals page. */
export function JarLink({ app }) {
  const { jar } = app.view;
  return html`<button type="button" class="jar-link" onClick=${() => app.go('jar')}><span class="badge" aria-hidden="true"><${Icon} name="jar" size="20" /></span>
    <span class="grow"><strong>Savings Jar</strong><small>${jar ? `${money(jar.jar_amount)} ${everyDay(jar)}${jar.done ? '' : jar.jar_every === 'week' ? ', not yet this week' : ', not yet today'}` : 'Save a little every day or every week'}</small></span>
    ${jar && html`<span class="num">${money(jar.saved)}</span>`}<${Icon} name="next" size="18" /></button>`;
}
