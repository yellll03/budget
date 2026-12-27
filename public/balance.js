// The balance over this cycle, drawn wide behind the top of Home: what happened, where today is, and the plan until payday.
import { html } from './react.js';
import { Coin } from './brand.js';
import { balanceDays } from './money.js';
import { daysBetween } from './dates.js';
import { money, shortDate } from './format.js';

export function BalanceChart({ state, view }) {
  const { start, end, past, ahead, out } = balanceDays(state, view);
  const span = Math.max(1, daysBetween(start, end));
  const amounts = [...past, ...ahead].map((day) => day.amount);
  const top = Math.max(1, ...amounts);
  const low = Math.min(0, ...amounts);
  const x = (date) => (daysBetween(start, date) / span) * 100;
  const y = (amount) => ((top - amount) / (top - low)) * 100;
  const line = (days) => days.map((day, i) => `${i ? 'L' : 'M'}${x(day.date)} ${y(day.amount)}`).join('');
  const today = { x: x(state.today), y: y(view.cash) };
  const bills = view.due.filter((d) => d.days > 0).map((d) => ({ key: `${d.bill.id} ${d.due}`, x: x(d.due), y: y(ahead[d.days]?.amount ?? 0) }));
  const income = state.income.find((s) => s.next_date === end);
  const days = daysBetween(state.today, end);
  const next = `${income ? income.name : 'New cycle'} ${days === 1 ? 'tomorrow' : `in ${days} days`}`;
  return html`<figure class="balance" aria-label="Your balance until payday">
    <div class="plot" aria-hidden="true"><svg viewBox="0 0 100 100" preserveAspectRatio="none">
        ${past.length > 1 && html`<path class="fill" d=${`${line(past)}L${today.x} ${y(0)}L${x(past[0].date)} ${y(0)}Z`} />`}
        <path class="fill plan" d=${`${line(ahead)}L100 ${y(0)}L${today.x} ${y(0)}Z`} />
        <path class="zero" d=${`M0 ${y(0)}H100`} />
        <path class="ahead" d=${line(ahead)} />${past.length > 1 && html`<path class="past" d=${line(past)} />`}</svg>
      ${bills.map((b) => html`<i class="bill-dot" key=${b.key} style=${{ left: `${b.x}%`, top: `${b.y}%` }} />`)}
      <span class="today-coin" style=${{ left: `clamp(24px, ${today.x}%, 100% - 24px)`, top: `${today.y}%` }}><svg viewBox="-60 -60 120 120" class="coin"><${Coin} /></svg></span></div>
    <figcaption><span>${start === state.today ? 'Today' : shortDate(start)}</span>${bills.length > 0 && html`<span class="bill-key"><i class="bill-dot" />Bill due</span>`}<strong>${next}</strong>
      <span class="sr">. ${money(view.cash)} today. ${out ? `The plan runs out on ${shortDate(out)}.` : `The plan covers every day until ${shortDate(view.until)}.`}</span></figcaption></figure>`;
}
