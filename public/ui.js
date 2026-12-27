// Building blocks used on every page.
import { html, useEffect, useId, useRef, useState } from './react.js';
import { money, moneyInput, parseMoney, symbol } from './format.js';

// ---------- Server ----------

export async function api(method, path, body) {
  let response;
  try {
    response = await fetch(`/api/${path}`, {
      method,
      headers: method === 'GET' ? {} : { 'Content-Type': 'application/json' },
      body: method === 'GET' ? undefined : JSON.stringify(body ?? {}),
    });
  } catch {
    throw new Error('Can’t reach Montra. Check your connection, then try again.');
  }
  const data = await response.json().catch(() => ({ error: 'Something went wrong. Try again in a moment.' }));
  if (!response.ok) throw Object.assign(new Error(data.error), { status: response.status, fields: data.fields });
  return data;
}

// ---------- Small pieces ----------

const ICONS = {
  home: 'M4 11 12 4l8 7v8a1 1 0 0 1-1 1h-4v-6H9v6H5a1 1 0 0 1-1-1z',
  budget: 'M4 7h16v12H4zM4 7l2-3h12l2 3M15 13h2',
  goals: 'M6 21V4M6 5h11l-2.500 4 2.500 4H6',
  assistant: 'M4 5h16v11H10l-5 4v-4H4zM8.500 9.500h7M8.500 12.500h4',
  plus: 'M12 5v14M5 12h14',
  close: 'M6 6l12 12M18 6 6 18',
  search: 'M11 18a7 7 0 1 0 0-14 7 7 0 0 0 0 14zM16 16l4 4',
  send: 'M5 12h13M12.500 6.500 18 12l-5.500 5.500',
  next: 'M9 5l7 7-7 7',
};
export const Icon = ({ name, size = 22 }) => html`
  <svg class="icon" viewBox="0 0 24 24" width=${size} height=${size} fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d=${ICONS[name]} /></svg>`;

const still = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;

/** A figure that counts to its new value when it changes. */
export function Amount({ value, sign, ...rest }) {
  const [shown, setShown] = useState(value);
  const from = useRef(value);
  useEffect(() => {
    const start = from.current;
    if (start === value || still() || document.hidden) { from.current = value; setShown(value); return undefined; }
    const began = performance.now();
    let frame;
    const step = (now) => {
      const t = Math.min(1, (now - began) / 380);
      const next = t === 1 ? value : Math.round((start + (value - start) * (1 - (1 - t) ** 3)) / 100) * 100;
      from.current = next;
      setShown(next);
      if (t < 1) frame = requestAnimationFrame(step);
    };
    frame = requestAnimationFrame(step);
    return () => { cancelAnimationFrame(frame); from.current = value; };
  }, [value]);
  return html`<span class="num" ...${rest}>${sign ?? ''}${money(shown)}</span>`;
}

export const Meter = ({ value, max, label, tone }) => {
  const percent = max > 0 ? Math.min(100, Math.max(0, (value / max) * 100)) : 0;
  return html`<div class=${`meter ${tone ?? ''}`} role="progressbar" aria-label=${label} aria-valuenow=${Math.round(percent)} aria-valuemin="0" aria-valuemax="100"><i style=${{ width: `${percent}%` }} /></div>`;
};

export const Section = ({ title, action, children, class: name = '' }) => html`
  <section class=${name}>
    <div class="section-head"><h2>${title}</h2>${action}</div>
    ${children}
  </section>`;

export const Empty = ({ title, children, action }) => html`
  <div class="empty"><strong>${title}</strong>${children && html`<p>${children}</p>`}${action}</div>`;

export const Facts = ({ facts }) => facts.length > 0 && html`
  <dl class="facts">${facts.map(([label, value]) => html`<div key=${label}><dt>${label}</dt><dd class="num">${value}</dd></div>`)}</dl>`;

export const Tabs = ({ label, tabs, value, onChange }) => html`
  <div class="tabs" role="group" aria-label=${label}>
    ${tabs.map(([id, name]) => html`<button key=${id} type="button" aria-pressed=${value === id} onClick=${() => onChange(id)}>${name}</button>`)}
  </div>`;

// ---------- Sheets: a side drawer on wide screens, a bottom sheet on phones ----------

export function Sheet({ title, onClose, children }) {
  const ref = useRef();
  const heading = useId();
  useEffect(() => {
    const dialog = ref.current;
    const opener = document.activeElement;
    dialog.showModal();
    return () => { dialog.close(); opener?.focus?.(); };
  }, []);
  return html`
    <dialog ref=${ref} class="sheet" aria-labelledby=${heading}
      onCancel=${(event) => { if (event.target === ref.current) { event.preventDefault(); onClose(); } }}
      onMouseDown=${(event) => event.target === ref.current && onClose()}>
      <div class="sheet-body">
        <div class="sheet-head"><h2 id=${heading}>${title}</h2>
          <button type="button" class="icon-button" aria-label="Close" onClick=${onClose}><${Icon} name="close" /></button></div>
        ${children}
      </div>
    </dialog>`;
}

// ---------- Forms ----------
// A field is { name, label, kind, hint, required, missing, check, show, options, rules, max }.
// kind: text (default), money, number, date, select, choice, checkbox, email, password.
// check(value, values) says what is wrong, or '' when fine. show(values) hides fields that don't apply.

function Field({ field, value, values, error, onChange, onLeave }) {
  const id = useId();
  const [visible, setVisible] = useState(false);
  const { kind = 'text' } = field;
  const common = {
    id, name: field.name, 'aria-invalid': error ? 'true' : undefined,
    'aria-describedby': `${id}-note`, 'aria-required': field.required || undefined,
    onBlur: onLeave,
  };
  const type = (event) => onChange(event.target.value);

  if (kind === 'choice') {
    return html`<fieldset class="field"><legend>${field.label}</legend><div class="choice">
      ${field.options.map(([option, label]) => html`<label key=${option}>
        <input type="radio" name=${`${id}-choice`} checked=${value === option} onChange=${() => onChange(option)} /><span>${label}</span></label>`)}
    </div></fieldset>`;
  }
  if (kind === 'checkbox') {
    return html`<label class="check"><input type="checkbox" name=${field.name} checked=${Boolean(value)} onChange=${(event) => onChange(event.target.checked)} />
      <span>${field.label}${field.hint && html`<small>${field.hint}</small>`}</span></label>`;
  }
  let input;
  if (kind === 'select') {
    input = html`<select ...${common} value=${value ?? ''} onChange=${type}>${field.options.map(([option, label]) => html`<option key=${option} value=${option}>${label}</option>`)}</select>`;
  } else if (kind === 'money') {
    input = html`<span class="with-symbol"><span aria-hidden="true">${symbol()}</span><input ...${common} inputMode="decimal" autoComplete="off" placeholder="0" value=${value ?? ''} onChange=${type} /></span>`;
  } else if (kind === 'password') {
    input = html`<span class="with-button"><input ...${common} type=${visible ? 'text' : 'password'} maxLength="200" autoComplete=${field.autocomplete} value=${value ?? ''} onChange=${type} />
      <button type="button" class="link" aria-label=${`${visible ? 'Hide' : 'Show'} ${field.label.toLowerCase()}`} onClick=${() => setVisible(!visible)}>${visible ? 'Hide' : 'Show'}</button></span>`;
  } else {
    input = html`<input ...${common} type=${kind} maxLength=${field.max} inputMode=${kind === 'number' ? 'numeric' : undefined}
      autoComplete=${field.autocomplete ?? 'off'} autoCapitalize=${field.autocomplete ? 'none' : undefined} value=${value ?? ''} onChange=${type} />`;
  }
  return html`<div class="field">
    <label for=${id}>${field.label}${!field.required && !field.quiet && html`<small> optional</small>`}</label>
    ${input}
    ${field.rules && html`<ul class="rules">${field.rules(value ?? '', values).map(([text, met]) => html`<li key=${text} class=${met ? 'met' : ''}>${text}<span class="sr">${met ? ', done' : ', not yet'}</span></li>`)}</ul>`}
    <p id=${`${id}-note`} class=${error ? 'error' : 'hint'}>${error || field.hint}</p>
  </div>`;
}

export function Form({ fields, initial = {}, submit, busy, onSubmit, remove, children, secondary }) {
  const [values, setValues] = useState(() => Object.fromEntries(fields.map((field) => {
    const start = initial[field.name] ?? field.value;
    return [field.name, field.kind === 'money' ? moneyInput(start) : start ?? (field.kind === 'checkbox' ? false : '')];
  })));
  const [errors, setErrors] = useState({});
  const [failure, setFailure] = useState('');
  const [working, setWorking] = useState(false);
  const [asking, setAsking] = useState(false);
  const form = useRef();
  const shown = fields.filter((field) => !field.show || field.show(values));

  const problem = (field, all = values) => {
    const value = all[field.name];
    const text = String(value ?? '').trim();
    if (field.required && !text) return field.missing ?? `Enter ${field.label.toLowerCase()}.`;
    if (field.kind === 'money' && text && !(parseMoney(text) >= (field.zero ? 0 : 1))) return 'Enter an amount such as 150 or 150.50.';
    return (text && field.check?.(value, all)) || '';
  };
  const show = (found) => {
    setErrors(found);
    requestAnimationFrame(() => form.current?.querySelector('[aria-invalid="true"]')?.focus());
  };
  const attempt = async (work) => {
    setWorking(true);
    setFailure('');
    try {
      await work();
    } catch (error) {
      const known = Object.fromEntries(Object.entries(error.fields ?? {}).filter(([name]) => shown.some((field) => field.name === name)));
      if (Object.keys(known).length) show(known);
      else setFailure(error.message);
    }
    if (form.current) setWorking(false);
  };
  const send = (event) => {
    event.preventDefault();
    if (working) return;
    const found = Object.fromEntries(shown.map((field) => [field.name, problem(field)]).filter(([, message]) => message));
    if (Object.keys(found).length) { show(found); return; }
    const ready = Object.fromEntries(shown.map((field) => {
      const value = values[field.name];
      if (field.kind === 'money') return [field.name, String(value).trim() ? parseMoney(value) : null];
      if (field.kind === 'number' || field.numeric) return [field.name, value === '' ? null : Number(value)];
      return [field.name, value];
    }));
    attempt(() => onSubmit(ready));
  };

  return html`<form ref=${form} method="post" noValidate onSubmit=${send}>
    ${shown.map((field) => html`<${Field} key=${field.name} field=${field} value=${values[field.name]} values=${values} error=${errors[field.name]}
      onChange=${(value) => { setValues((old) => ({ ...old, [field.name]: value, ...field.also?.(value, old) })); setErrors((old) => ({ ...old, [field.name]: '' })); }}
      onLeave=${() => { if (String(values[field.name] ?? '').trim()) setErrors((old) => ({ ...old, [field.name]: problem(field) })); }} />`)}
    ${typeof children === 'function' ? children(values) : children}
    ${failure && html`<p class="error" role="alert">${failure}</p>`}
    ${asking ? html`<div class="confirm" role="alert"><p>${remove.question}</p>
        <div class="buttons"><button type="button" class="primary" disabled=${working} onClick=${() => attempt(remove.run)}>${remove.label}</button>
        <button type="button" onClick=${() => setAsking(false)}>Keep it</button></div></div>`
      : html`<div class="buttons"><button class="primary" disabled=${working}>${working ? busy ?? 'Saving…' : submit}</button>${secondary}
        ${remove && html`<button type="button" class="link end" onClick=${() => setAsking(true)}>${remove.label}</button>`}</div>`}
  </form>`;
}
