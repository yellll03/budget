// Choose several bills from one dropdown, then give each its own amount and due date.
import { html, useRef, useState } from './react.js';
import { Field, Icon, holdStill, MultiSelect, problemWith, useLiveCheck } from './ui.js';
import { parseMoney } from './format.js';
import { duplicateName, pastDue } from './checks.js';
import { BILL_GROUPS, billKind } from './choices.js';

const fieldsFor = (row, state) => [
  ...(row.custom ? [{ name: 'name', label: 'Bill Name', required: true, max: 60, warn: duplicateName(state.bills, 'a bill') }] : []),
  { name: 'amount', label: 'Amount', kind: 'money', required: true, warn: () => (row.custom ? '' : duplicateName(state.bills, 'a bill')(row.name)) },
  { name: 'due_date', label: 'Due Date', kind: 'date', required: true, warn: pastDue(state.today) },
];

export function BillPicker({ state, rows, setRows, submit, secondary, onSubmit }) {
  const live = useLiveCheck();
  const [failure, setFailure] = useState('');
  const [working, setWorking] = useState(false);
  const form = useRef();
  const add = (row) => setRows((old) => [...old, { key: `${Date.now()}-${old.length}`, amount: '', due_date: '', ...row }]);
  const [removing, setRemoving] = useState(null); // the row being asked about
  const drop = (row) => { setRows((old) => old.filter((r) => r.key !== row.key)); setRemoving(null); };
  const remove = (row) => (row.amount || row.due_date ? setRemoving(row.key) : drop(row));
  const toggle = (name) => (rows.some((r) => !r.custom && r.name === name) ? remove(rows.find((r) => !r.custom && r.name === name)) : add({ name }));
  const update = (key, name, value) => setRows((old) => old.map((r) => (r.key === key ? { ...r, [name]: value } : r)));

  const send = async (event) => {
    event.preventDefault();
    if (working) return;
    live.touch(...rows.flatMap((r) => fieldsFor(r, state).map((f) => `${r.key}.${f.name}`)));
    if (rows.some((r) => fieldsFor(r, state).some((f) => problemWith(f, r)))) {
      requestAnimationFrame(() => form.current?.querySelector('[aria-invalid="true"]')?.focus());
      return;
    }
    setWorking(true);
    setFailure('');
    try {
      await onSubmit(rows.map((r) => ({ name: r.name.trim(), amount: parseMoney(r.amount), due_date: r.due_date, repeats: 'monthly', kind: r.custom ? 'bill' : billKind(r.name) })));
    } catch (error) { setFailure(error.message); }
    if (form.current) setWorking(false);
  };

  return html`<form ref=${form} noValidate onSubmit=${send}>
    <${MultiSelect} label="Monthly Bills" placeholder="Select your bills" groups=${BILL_GROUPS} onToggle=${toggle}
      selected=${rows.map((r) => (r.custom ? r.key : r.name))}
      extra=${(close) => html`<button type="button" class="link" onClick=${() => { add({ name: '', custom: true }); close(); }}>Add another bill</button>`} />
    ${rows.length > 0 && html`<ul class="bill-rows">${rows.map((r) => html`<li key=${r.key}><div role="group" aria-label=${r.name || 'New bill'}>
      <div class="section-head"><strong>${r.custom ? r.name || 'Other Bill' : r.name}</strong>
        <button type="button" class="icon-button quiet danger-text" aria-label=${`Remove ${r.name || 'this bill'}`} onClick=${() => remove(r)}><${Icon} name="trash" size="18" /></button></div>
      ${removing === r.key && html`<div class="confirm" role="alert"><p>Remove ${r.name || 'this bill'}? The details you typed will be lost.</p><div class="buttons">
        <button type="button" class="small danger" onClick=${() => drop(r)}>Remove Bill</button><button type="button" class="small" autoFocus data-keep onClick=${() => setRemoving(null)}>Keep Bill</button></div></div>`}
      <div class="pair">${fieldsFor(r, state).map((f) => html`<${Field} key=${f.name} field=${f} value=${r[f.name]} values=${r}
        error=${live.touched[`${r.key}.${f.name}`] ? problemWith(f, r) : ''} warning=${r[f.name] && live.touched[`${r.key}.${f.name}`] ? f.warn?.(r[f.name], r) : ''}
        onChange=${(value) => { update(r.key, f.name, value); live.typing(`${r.key}.${f.name}`); }}
        onLeave=${() => r[f.name] && live.touch(`${r.key}.${f.name}`)} />`)}</div></div></li>`)}</ul>`}
    ${failure && html`<p class="error block" role="alert"><${Icon} name="alert" size="18" />${failure}</p>`}
    <div class="buttons" onMouseDown=${holdStill}>${rows.length > 0 && html`<button class="primary" disabled=${working}>${working ? 'Saving…' : submit}</button>`}${secondary}</div>
  </form>`;
}
