// The automatic budget's form: a few questions, with the split shown while they are answered.
import { html } from './react.js';
import { Form, Icon, ShareBar } from './ui.js';
import { money, parseMoney, shortDate } from './format.js';
import { ANSWERS, USUAL, autoPlan, familyBill, familyIn, mainIncome } from './autoplan.js';

/** [name, what it means] */
export const EAGER = { chill: ['Chill', 'Save a little and keep room for treats.'], balanced: ['Balanced', 'Save steadily and still enjoy payday.'], all_in: ['All In', 'Save as much as you comfortably can.'] };
const PER = { weekly: 'week', semimonthly: 'payday', monthly: 'month' };

function Split({ plan, several, owed }) {
  if (plan.problem) return html`<p class="warning" role="status"><${Icon} name="alert" size="16" /><span>${plan.problem}</span></p>`;
  const each = (amount) => Math.round(amount / plan.pays / 100) * 100;
  const total = each(plan.income);
  const [bills, save] = [each(plan.bills + plan.family), each(plan.save)];
  const parts = [['brand', plan.family ? 'Bills and family' : 'Bills', bills], ['savings', plan.jar ? 'Savings, jar included' : 'Savings', save], ['gold', 'Everyday money', total - bills - save]]; // the last takes the rounding, so it adds up
  return html`<div class="split-up auto-split"><p class="lead">${several ? `On average every ${PER[plan.main.repeats]}` : `Every ${PER[plan.main.repeats]}`}, <strong class="num">${money(total)}</strong> goes to:</p>
    <${ShareBar} parts=${parts.map(([tone, , amount]) => [tone, amount])} />
    <ul class="shares plain-shares">${parts.map(([tone, name, amount]) => html`<li key=${tone}><i class=${tone} aria-hidden="true" /><span class="grow">${name}</span><strong class="num">${money(amount)}</strong></li>`)}</ul>
    <p class="hint" role="status">About ${money(plan.per_day)} a day for everyday spending. ${plan.days ? `Based on your answers and ${plan.days} days of your own spending.` : 'Based on your answers. It will learn from your spending once you have about three weeks of records.'}</p>
    ${plan.usually > plan.everyday && html`<p class="warning" role="status"><${Icon} name="alert" size="16" /><span>You usually spend about ${money(plan.usually)} a month. This gives you ${money(plan.everyday)}, so it asks you to cut back.</span></p>`}
    ${owed > 0 && html`<p class="hint">The ${money(owed)} you owe on cards is not in this split. It is taken out of what you can spend until you pay it.</p>`}
    <details><summary>See every amount</summary><table class="changes"><thead><tr><th>Each month</th><th>Now</th><th>New</th></tr></thead><tbody>
      ${[...plan.goals, ...plan.categories].map((c) => html`<tr key=${`${c.id} ${c.name}`}><td>${c.name}</td><td class="num">${c.id == null ? 'None' : money(c.from ?? 0)}</td><td class="num"><strong>${money(c.plan)}</strong></td></tr>`)}
    </tbody></table></details></div>`;
}

export function AutoPlan({ app, first }) {
  const { state, view } = app;
  const { autoplan } = state.settings.preferences;
  const main = mainIncome(state);
  if (!main) return html`<p>Add an income that comes every week or every month first, so Montra knows what to split.</p><div class="buttons"><button type="button" class="primary" onClick=${() => app.open('income')}>Add Income</button></div>`;
  const place = familyIn(state);
  const answersIn = (v) => ({ ...v, family: familyBill(state) ? 0 : Math.max(0, parseMoney(v.family ?? '') || 0) });
  return html`${first && html`<p class="lead">Your records are in. Answer four quick questions and Montra will plan every payday for you.</p>`}
  <${Form} submit=${autoplan?.on ? 'Update Budget' : 'Use This Budget'} initial=${{ ...USUAL, ...autoplan, family: place?.plan }}
    secondary=${autoplan?.on ? html`<button type="button" class="link" onClick=${() => app.act('Automatic budget is off. Your amounts stay as they are', 'PUT', 'autoplan', { on: false }).catch((error) => app.say(error.message))}>Turn Off</button>` : html`<button type="button" class="link" onClick=${app.close}>Not Now</button>`}
    fields=${[
      { name: 'eager', label: 'How much do you want to save?', kind: 'choice', options: Object.entries(EAGER).map(([id, [name]]) => [id, name]),
        note: (v) => `${EAGER[v.eager][1]} ${Math.round(ANSWERS.eager[v.eager] * 100)}% of what is left after bills.` },
      { name: 'meals', label: 'How do you usually eat?', kind: 'choice', options: [['home', 'At home'], ['mix', 'A mix'], ['out', 'Out or delivery']] },
      { name: 'travel', label: 'How do you get around?', kind: 'select', quiet: true, options: [['commute', 'Jeepney, bus or train'], ['ride', 'Mostly booked rides'], ['own', 'My own vehicle'], ['little', 'I walk or stay home']] },
      { name: 'outings', label: 'How often do you go out or treat yourself?', kind: 'choice', options: [['rarely', 'Rarely'], ['sometimes', 'Sometimes'], ['often', 'Often']] },
      ...(familyBill(state) ? [] : [{ name: 'family', label: 'Money for Family Each Month', kind: 'money' }]),
    ]}
    onSubmit=${(v) => app.act((after) => `Automatic budget is on. ${after.safe < 0 ? 'You are short by' : 'You can spend'} ${money(Math.abs(after.safe))} until ${shortDate(after.until)}`, 'PUT', 'autoplan', { ...v, on: true })}>
    ${(v) => html`<${Split} plan=${autoPlan(state, view, answersIn(v))} several=${state.income.filter((s) => s.repeats !== 'irregular').length > 1} owed=${view.owed} />`}<//>
  <p class="hint">This only plans your money. Nothing is transferred, and you can change any amount later.</p>`;
}
