// The Calendar page: a month of bills, paydays and goals, with notes that can be pinned to a day.
import { html, useMemo, useRef, useState } from './react.js';
import { Badge, Icon, Section } from './ui.js';
import { fullDate, longDate, money, shortDate } from './format.js';
import { addDays, addMonths, dayOf, daysBetween } from './dates.js';
import { calendarDays, monthGrid } from './calendar-data.js';

const NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
export const inDays = (days) => (days === 0 ? 'Today' : days === 1 ? 'Tomorrow' : days > 0 ? `In ${days} days` : days === -1 ? 'Yesterday' : `${-days} days ago`);

/** Everything on a day as short labels, most important first. */
export function chipsFor(day) {
  if (!day) return [];
  return [
    ...day.income.map((x) => ['income', x.source.name]),
    ...day.bills.map((x) => ['bill', x.bill.name]),
    ...day.goals.map((x) => ['goal', x.name]),
    ...day.notes.map((x) => [`note ${x.color} ${x.done ? 'done' : ''}`, x.title]),
    ...day.received.map((x) => ['income done', x.note || 'Income']),
    ...day.paid.map((x) => ['bill done', x.note || 'Bill']),
  ];
}

const saveNote = (app, note, change, message) => app.act(message, 'PUT', `notes/${note.id}`, { ...note, done: Boolean(note.done), ...change }).catch((error) => app.say(error.message));

export function Note({ app, note, dated }) {
  return html`<li class=${`paper ${note.color} ${note.done ? 'done' : ''}`} draggable="true"
    onDragStart=${(event) => { event.dataTransfer.setData('text/plain', String(note.id)); event.dataTransfer.effectAllowed = 'move'; }}>
    <label class="paper-check"><input type="checkbox" checked=${Boolean(note.done)} onChange=${(e) => saveNote(app, note, { done: e.target.checked }, e.target.checked ? 'Note completed' : 'Note reopened')} /><span class="sr">Mark ${note.title} as done</span></label>
    <div class="grow"><strong>${note.title}</strong>${note.body && html`<p>${note.body}</p>`}
      ${dated && note.date && html`<small>${shortDate(note.date)}</small>`}</div>
    <button type="button" class="icon-button" aria-label=${`Edit ${note.title}`} onClick=${() => app.open('note', { note })}><${Icon} name="edit" size="18" /></button>
  </li>`;
}

function Agenda({ app, date, day }) {
  const { state } = app;
  const away = daysBetween(state.today, date);
  const nothing = !day || (!chipsFor(day).length && !day.spent);
  const line = (tone, icon, title, text, action) => html`<li class="row"><${Badge} icon=${icon} tone=${tone} /><div class="grow"><strong>${title}</strong><small>${text}</small></div>${action}</li>`;
  return html`<section class="agenda" aria-live="polite">
    <div class="agenda-head"><div><p>${inDays(away)}</p><h2>${longDate(date)}</h2></div>
      <button type="button" class="small gold" onClick=${() => app.open('note', { note: { date } })}><${Icon} name="pin" size="16" />Pin a Note</button></div>
    ${nothing && html`<p class="agenda-empty">Nothing scheduled. Pin a note to plan something for this day.</p>`}
    ${day?.notes.length > 0 && html`<ul class="papers">${day.notes.map((note) => html`<${Note} key=${note.id} app=${app} note=${note} />`)}</ul>`}
    ${day && html`<ul class="rows">
      ${day.income.map((x, i) => line('gold', 'income', x.source.name, `Expected ${money(x.source.amount)}`, x.current && html`<button type="button" class="small" key=${i} onClick=${() => app.open('receive', { source: x.source })}>Record</button>`))}
      ${day.bills.map((x) => line('wine', 'bill', x.bill.name, `${money(x.left)} due`, x.current && html`<button type="button" class="small" aria-label=${`Pay ${x.bill.name}`} onClick=${() => app.open('pay', { bill: x.bill })}>Pay</button>`))}
      ${day.goals.map((g) => line('teal', 'goals', g.name, 'Target date'))}
      ${day.received.map((t) => line('teal', 'check', t.note || 'Income', `Received ${money(t.amount)}`))}
      ${day.paid.map((t) => line('teal', 'check', t.note || 'Bill', `Paid ${money(t.amount)}`))}
    </ul>`}
    ${day?.spent > 0 && html`<p class="agenda-total"><span>Total spent</span><strong class="num">${money(day.spent)}</strong></p>`}
  </section>`;
}

export function Calendar({ app }) {
  const { state } = app;
  const selected = app.day ?? state.today;
  const [month, setMonth] = useState(selected.slice(0, 7));
  const [over, setOver] = useState(null);
  const grid = useRef();
  const dates = useMemo(() => monthGrid(month, state.settings.week_start), [month, state.settings.week_start]);
  const days = useMemo(() => calendarDays(state, dates[0], dates.at(-1)), [state, dates]);
  const loose = state.notes.filter((n) => !n.date);
  const title = new Intl.DateTimeFormat('en-PH', { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${month}-01T00:00:00Z`));

  const choose = (date, focus) => {
    app.setDay(date);
    if (date.slice(0, 7) !== month) setMonth(date.slice(0, 7));
    if (focus) setTimeout(() => grid.current?.querySelector(`[data-date="${date}"]`)?.focus(), 0);
  };
  const turn = (step) => {
    const next = addMonths(`${month}-01`, step);
    setMonth(next.slice(0, 7));
    app.setDay(state.today.slice(0, 7) === next.slice(0, 7) ? state.today : next);
  };
  const keys = (event) => {
    const step = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 }[event.key];
    if (step) { event.preventDefault(); choose(addDays(selected, step), true); }
    if (event.key === 'PageUp' || event.key === 'PageDown') { event.preventDefault(); choose(addMonths(selected, event.key === 'PageUp' ? -1 : 1), true); }
  };
  const drop = (date) => (event) => {
    event.preventDefault();
    setOver(null);
    const note = state.notes.find((n) => String(n.id) === event.dataTransfer.getData('text/plain'));
    if (!note || note.date === date) return;
    if (date) choose(date);
    saveNote(app, note, { date }, date ? `Pinned to ${shortDate(date)}` : 'Note unpinned');
  };

  return html`<div class="calendar-page">
    <section class="month" aria-label="Month">
      <div class="month-head"><h2 aria-live="polite">${title}</h2>
        <div class="buttons"><button type="button" class="small" onClick=${() => choose(state.today)}>Today</button>
          <button type="button" class="icon-button" aria-label="Previous month" onClick=${() => turn(-1)}><${Icon} name="back" size="20" /></button>
          <button type="button" class="icon-button" aria-label="Next month" onClick=${() => turn(1)}><${Icon} name="next" size="20" /></button></div></div>
      <div class="weekdays" aria-hidden="true">${dates.slice(0, 7).map((d) => html`<span key=${d}>${NAMES[new Date(`${d}T00:00:00Z`).getUTCDay()]}</span>`)}</div>
      <div class="grid" key=${month} ref=${grid} onKeyDown=${keys}>${dates.map((date) => {
        const chips = chipsFor(days.get(date));
        return html`<button type="button" key=${date} data-date=${date} tabIndex=${date === selected || (!dates.includes(selected) && date === dates[0]) ? 0 : -1}
          class=${['day', date.slice(0, 7) !== month && 'other', date === state.today && 'today', over === date && 'over'].filter(Boolean).join(' ')}
          aria-pressed=${date === selected} onClick=${() => choose(date)}
          onDragOver=${(event) => { event.preventDefault(); if (over !== date) setOver(date); }} onDragLeave=${() => setOver(null)} onDrop=${drop(date)}>
          <span class="date"><span class="sr">${fullDate(date)}${date === state.today ? ', today' : ''}</span><span aria-hidden="true">${dayOf(date)}</span></span>
          <span class="chips">${chips.slice(0, 3).map(([tone, label], i) => html`<span class=${`chip ${tone}`} key=${i}>${label}</span>`)}
            ${chips.length > 3 && html`<span class="more">${chips.length - 3} more</span>`}</span></button>`;
      })}</div>
      <ul class="legend"><li><i class="chip income" />Income</li><li><i class="chip bill" />Bill</li><li><i class="chip goal" />Goal</li><li><i class="chip note gold" />Note</li></ul>
    </section>
    <div class="side-stack">
      <${Agenda} app=${app} date=${selected} day=${days.get(selected)} />
      <section class="board" aria-label="Unpinned notes" onDragOver=${(event) => event.preventDefault()} onDrop=${drop(null)}>
        <div class="section-head"><h2>Notes</h2><button type="button" class="link" onClick=${() => app.open('note')}>New Note</button></div>
        ${loose.length ? html`<p class="hint drag-hint">Drag a note onto a day to pin it, or edit it to choose a date.</p><ul class="papers">${loose.map((note) => html`<${Note} key=${note.id} app=${app} note=${note} />`)}</ul>`
          : html`<p class="hint">Write anything you want to remember. Notes without a date stay here.</p>`}
      </section>
    </div></div>`;
}

/** Seven days at a glance on Home. */
export function WeekStrip({ app }) {
  const { state } = app;
  const dates = Array.from({ length: 7 }, (_, i) => addDays(state.today, i));
  const days = calendarDays(state, dates[0], dates[6]);
  return html`<${Section} title="Next 7 Days" class="week" action=${html`<button type="button" class="link" onClick=${() => { app.setDay(null); app.go('calendar'); }}>Open calendar</button>`}>
    <div class="strip">${dates.map((date, i) => {
      const chips = chipsFor(days.get(date)).filter(([tone]) => !tone.includes('done'));
      return html`<button type="button" key=${date} class=${i === 0 ? 'today' : ''} onClick=${() => { app.setDay(date); app.go('calendar'); }}>
        <small>${i === 0 ? 'Today' : NAMES[new Date(`${date}T00:00:00Z`).getUTCDay()]}</small><strong><span class="sr">${shortDate(date)}</span><span aria-hidden="true">${dayOf(date)}</span></strong>
        <span class="chips">${chips.slice(0, 2).map(([tone, label], n) => html`<span class=${`chip ${tone}`} key=${n}>${label}</span>`)}${chips.length > 2 && html`<span class="more">${chips.length - 2} more</span>`}</span></button>`;
    })}</div><//>`;
}
