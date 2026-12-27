// Building blocks used on every page.
import { html, useEffect, useId, useRef, useState } from './react.js';
import { ICONS } from './icons.js';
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

export const Icon = ({ name, size = 22 }) => html`
  <svg class="icon" viewBox="0 0 256 256" width=${size} height=${size} fill="currentColor" aria-hidden="true"><path d=${ICONS[name]} /></svg>`;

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

// ---------- Icons that match what something is called ----------

const LOOKS = [
  [/transport|\bride|commut|vehicle|car\b|fare/i, 'car', 'sky'],
  [/rent|house|home|mortgage/i, 'house', 'wine'], [/electric|power|kuryente/i, 'bolt', 'gold'], [/water|tubig/i, 'drop', 'sky'],
  [/internet|wifi|fiber/i, 'wifi', 'sky'], [/load|mobile|phone|gadget|laptop|data/i, 'phone', 'teal'],
  [/food|meal|grocer|dinner|lunch|order|ramen|coffee/i, 'food', 'gold'], 
  [/health|vitamin|medic|insurance/i, 'heart', 'wine'], [/school|tuition|education|book|scholar/i, 'book', 'teal'],
  [/netflix|spotify|youtube|stream|cloud/i, 'screen', 'wine'], [/trip|travel|vacation|siargao/i, 'plane', 'sky'],
  [/emergency|fund/i, 'shield', 'teal'], [/gift|occasion|birthday|wedding/i, 'gift', 'wine'], [/fun|personal|activit|gym/i, 'play', 'gold'],
  [/loan|credit|installment/i, 'card', 'wine'], [/necessit|shopping|laundry/i, 'bag', 'teal'],
];
export const Badge = ({ name = '', icon, tone }) => {
  const look = LOOKS.find(([words]) => words.test(name));
  return html`<span class=${`badge ${tone ?? look?.[2] ?? 'teal'}`} aria-hidden="true"><${Icon} name=${icon ?? look?.[1] ?? 'coin'} size="22" /></span>`;
};

/** A ring chart. Hovering or choosing a row beside it lights up the matching part. */
export function Donut({ parts, active, children }) {
  const total = Math.max(1, parts.reduce((sum, part) => sum + part.value, 0));
  let from = 0;
  return html`<div class="donut"><svg viewBox="0 0 120 120" aria-hidden="true"><circle class="track" cx="60" cy="60" r="48" />
    ${parts.map((part) => {
      const share = (part.value / total) * 100;
      const start = from;
      from += share;
      return share > 0 && html`<circle key=${part.id} class=${`${part.id} ${active === part.id ? 'active' : active ? 'dim' : ''}`} cx="60" cy="60" r="48" pathLength="100"
        strokeDasharray=${`${Math.max(0.1, share - 1.2)} ${100 - Math.max(0.1, share - 1.2)}`} strokeDashoffset=${-start} />`;
    })}</svg><div>${children}</div></div>`;
}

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
// A field is { name, label, kind, hint, required, missing, check, show, options, rules, max, noSpaces }.
// kind: text (default), money, number, date, select, choice, checkbox, email, password.
// check(value, values) says what is wrong, or '' when valid. show(values) hides fields that don't apply.

/** What is wrong with one field right now, or ''. */
export function problemWith(field, values) {
  const value = values[field.name];
  const text = String(value ?? '').trim();
  if (field.required && !text) return field.missing ?? `${field.label[0]}${field.label.slice(1).toLowerCase()} is required.`;
  if (field.kind === 'money' && text && !(parseMoney(text) >= (field.zero ? 0 : 1))) return field.zero ? 'Enter a valid amount.' : 'Amount must be greater than 0.';
  return (text && field.check?.(value, values)) || '';
}

const clean = (field, value) => {
  if (field.kind === 'money') return value.replace(/[^\d.,]/g, '');
  if (field.kind === 'number') return value.replace(/\D/g, '');
  return field.noSpaces ? value.replace(/\s/g, '') : value;
};

export function Field({ field, value, values, error, onChange, onLeave }) {
  const id = useId();
  const [visible, setVisible] = useState(false);
  const { kind = 'text' } = field;
  const common = {
    id, name: field.name, 'aria-invalid': error ? 'true' : undefined,
    'aria-describedby': `${id}-note`, 'aria-required': field.required || undefined,
    onBlur: onLeave,
  };
  const type = (event) => onChange(clean(field, event.target.value));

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
  if (kind === 'swatch') {
    return html`<fieldset class="field"><legend>${field.label}</legend><div class="swatches">
      ${field.options.map(([option, label]) => html`<label key=${option}><input type="radio" name=${`${id}-swatch`} checked=${value === option} onChange=${() => onChange(option)} /><span class=${option}><span class="sr">${label}</span></span></label>`)}
    </div></fieldset>`;
  }
  let input;
  if (kind === 'textarea') {
    input = html`<textarea ...${common} rows="4" maxLength=${field.max} value=${value ?? ''} onChange=${type} />`;
  } else if (kind === 'select') {
    input = html`<span class="select"><select ...${common} value=${value ?? ''} onChange=${type}>
      ${field.placeholder && html`<option value="" disabled>${field.placeholder}</option>`}
      ${field.options.map(([option, label]) => html`<option key=${option} value=${option}>${label}</option>`)}</select><${Icon} name="down" size="18" /></span>`;
  } else if (kind === 'money') {
    input = html`<span class="with-symbol"><span aria-hidden="true">${symbol()}</span><input ...${common} inputMode="decimal" autoComplete="off" placeholder="0.00" value=${value ?? ''} onChange=${type} /></span>`;
  } else if (kind === 'password') {
    input = html`<span class="with-button"><input ...${common} type=${visible ? 'text' : 'password'} maxLength="200" autoComplete=${field.autocomplete} value=${value ?? ''} onChange=${type} />
      <button type="button" class="icon-button" aria-label=${`${visible ? 'Hide' : 'Show'} ${field.label.toLowerCase()}`} onClick=${() => setVisible(!visible)}><${Icon} name=${visible ? 'eye-off' : 'eye'} size="20" /></button></span>`;
  } else {
    // Email boxes are plain text boxes to the browser, so that typed spaces can be removed reliably.
    input = html`<input ...${common} type=${['email', 'number'].includes(kind) ? 'text' : kind} maxLength=${field.max} inputMode=${{ number: 'numeric', email: 'email' }[kind]}
      autoComplete=${field.autocomplete ?? 'off'} autoCapitalize=${field.autocomplete ? 'none' : undefined} spellCheck=${field.autocomplete ? 'false' : undefined} value=${value ?? ''} onChange=${type} />`;
  }
  return html`<div class=${`field ${error ? 'wrong' : ''}`}>
    <label for=${id}>${field.label}${!field.required && !field.quiet && html`<small> (Optional)</small>`}</label>
    ${input}
    <p id=${`${id}-note`} class=${error ? 'error' : 'hint'} aria-live="polite">${error ? html`<${Icon} name="alert" size="16" />${error}` : field.hint}</p>
    ${field.rules && html`<ul class="rules">${field.rules(value ?? '').map(([text, met]) => html`<li key=${text} class=${met ? 'met' : ''}>${text}<span class="sr">${met ? ', met' : ', not met'}</span></li>`)}</ul>`}
  </div>`;
}

/**
 * Checks fields while the person types. A field is first judged half a second after they
 * pause, or when they leave it. From then on, its message updates with every key.
 */
export function useLiveCheck() {
  const [touched, setTouched] = useState({});
  const timers = useRef({});
  useEffect(() => () => Object.values(timers.current).forEach(clearTimeout), []);
  const touch = (...names) => setTouched((old) => (names.every((name) => old[name]) ? old : { ...old, ...Object.fromEntries(names.map((name) => [name, true])) }));
  return {
    touched, touch,
    typing: (name) => { clearTimeout(timers.current[name]); timers.current[name] = setTimeout(() => touch(name), 500); },
  };
}

export function Form({ fields, initial = {}, submit, busy, onSubmit, remove, children, secondary }) {
  const [values, setValues] = useState(() => Object.fromEntries(fields.map((field) => {
    const start = initial[field.name] ?? field.value;
    return [field.name, field.kind === 'money' ? moneyInput(start) : start ?? (field.kind === 'checkbox' ? false : '')];
  })));
  const live = useLiveCheck();
  const [refused, setRefused] = useState({}); // messages from the server
  const [failure, setFailure] = useState('');
  const [working, setWorking] = useState(false);
  const [asking, setAsking] = useState(false);
  const form = useRef();
  const shown = fields.filter((field) => !field.show || field.show(values));
  const errorFor = (field) => refused[field.name] || (live.touched[field.name] ? problemWith(field, values) : '');

  const focusFirst = () => requestAnimationFrame(() => form.current?.querySelector('[aria-invalid="true"]')?.focus());
  const attempt = async (work) => {
    setWorking(true);
    setFailure('');
    try {
      await work();
    } catch (error) {
      const known = Object.fromEntries(Object.entries(error.fields ?? {}).filter(([name]) => shown.some((field) => field.name === name)));
      if (Object.keys(known).length) { setRefused(known); focusFirst(); } else setFailure(error.message);
    }
    if (form.current) setWorking(false);
  };
  const send = (event) => {
    event.preventDefault();
    if (working) return;
    live.touch(...shown.map((field) => field.name));
    if (shown.some((field) => problemWith(field, values))) { focusFirst(); return; }
    const ready = Object.fromEntries(shown.map((field) => {
      const value = values[field.name];
      if (field.kind === 'money') return [field.name, String(value).trim() ? parseMoney(value) : null];
      if (field.kind === 'number' || field.numeric) return [field.name, value === '' ? null : Number(value)];
      return [field.name, value];
    }));
    attempt(() => onSubmit(ready));
  };
  const change = (field) => (value) => {
    setValues((old) => ({ ...old, [field.name]: value }));
    setRefused((old) => ({ ...old, [field.name]: '' }));
    setFailure('');
    live.typing(field.name);
  };

  return html`<form ref=${form} method="post" noValidate onSubmit=${send}>
    ${shown.map((field) => html`<${Field} key=${field.name} field=${field} value=${values[field.name]} values=${values} error=${errorFor(field)}
      onChange=${change(field)} onLeave=${() => { if (String(values[field.name] ?? '').trim()) live.touch(field.name); }} />`)}
    ${typeof children === 'function' ? children(values) : children}
    ${failure && html`<p class="error block" role="alert"><${Icon} name="alert" size="18" />${failure}</p>`}
    ${asking ? html`<div class="confirm" role="alert"><p>${remove.question}</p>
        <div class="buttons"><button type="button" class="primary" disabled=${working} onClick=${() => attempt(remove.run)}>Delete ${remove.what}</button>
        <button type="button" onClick=${() => setAsking(false)}>Keep ${remove.what}</button></div></div>`
      : html`<div class="buttons"><button class="primary" disabled=${working}>${working ? busy ?? 'Saving…' : submit}</button>${secondary}
        ${remove && html`<button type="button" class="link end" onClick=${() => setAsking(true)}>Delete</button>`}</div>`}
  </form>`;
}

// ---------- A dropdown where several choices can be ticked ----------

export function MultiSelect({ label, placeholder, groups, selected, onToggle, extra }) {
  const [open, setOpen] = useState(false);
  const box = useRef();
  const id = useId();
  useEffect(() => {
    if (!open) return undefined;
    const outside = (event) => { if (!box.current?.contains(event.target) && !event.target.contains?.(box.current)) setOpen(false); };
    document.addEventListener('pointerdown', outside);
    document.addEventListener('focusin', outside);
    return () => { document.removeEventListener('pointerdown', outside); document.removeEventListener('focusin', outside); };
  }, [open]);
  const escape = (event) => {
    if (event.key === 'Escape' && open) { event.stopPropagation(); setOpen(false); box.current.querySelector('button').focus(); }
  };
  return html`<div class="field multi" ref=${box} onKeyDown=${escape}>
    <span class="label" id=${`${id}-l`}>${label}</span>
    <button type="button" class="multi-button" aria-expanded=${open} aria-controls=${`${id}-p`} aria-labelledby=${`${id}-l ${id}-v`} onClick=${() => setOpen(!open)}>
      <span id=${`${id}-v`}>${selected.length ? `${selected.length} selected` : placeholder}</span><${Icon} name="down" size="18" /></button>
    ${open && html`<div class="multi-panel" id=${`${id}-p`} role="group" aria-labelledby=${`${id}-l`}>
      ${groups.map(([title, options]) => html`<div key=${title}><p>${title}</p>${options.map((option) => html`<label class="check" key=${option}>
        <input type="checkbox" checked=${selected.includes(option)} onChange=${() => onToggle(option)} /><span>${option}</span></label>`)}</div>`)}
      <div class="multi-end">${extra?.(() => setOpen(false))}<button type="button" class="small primary" onClick=${() => { setOpen(false); box.current.querySelector('button').focus(); }}>Done</button></div>
    </div>`}
  </div>`;
}
