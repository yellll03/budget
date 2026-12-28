// Building blocks used on every page.
import { Component, html, useEffect, useId, useRef, useState } from './react.js';
import { ICONS } from './icons.js';
import { amountProblem, money, moneyInput, parseMoney, symbol } from './format.js';

// ---------- Screen ----------

const small = window.matchMedia('(max-width: 699px)');

/** Whether this is a phone-sized screen, for the few things that work differently there and not only look different. */
export function usePhone() {
  const [phone, setPhone] = useState(small.matches);
  useEffect(() => { const change = () => setPhone(small.matches); small.addEventListener('change', change); return () => small.removeEventListener('change', change); }, []);
  return phone;
}

// ---------- Server ----------

let unsure = null; // the change whose answer never arrived

export async function api(method, path, body) {
  const text = method === 'GET' ? undefined : JSON.stringify(body ?? {});
  const headers = {};
  if (text !== undefined) {
    // Sending the same change again after a lost connection reuses its id, so it can't be saved twice.
    const what = `${method} ${path} ${text}`;
    if (unsure?.what !== what) unsure = { what, id: crypto.randomUUID() };
    Object.assign(headers, { 'Content-Type': 'application/json', 'X-Request-Id': unsure.id });
  }
  let response;
  try {
    response = await fetch(`/api/${path}`, { method, headers, body: text });
  } catch {
    throw new Error('Can’t reach Montra. What you typed is still here. Check your connection, then try again.');
  }
  // Answered, so the next one is a new change. A 503 means the server can't tell if it was saved.
  if (text !== undefined && response.status !== 503) unsure = null;
  const data = await response.json().catch(() => ({ error: 'Something went wrong. Try again in a moment.' }));
  if (!response.ok) throw Object.assign(new Error(data.error), { status: response.status, fields: data.fields });
  return data;
}

// ---------- Small pieces ----------

/** If one page or form fails to draw, the rest of Montra stays usable. */
export class Guard extends Component {
  constructor(props) { super(props); this.state = { failed: false }; }
  static getDerivedStateFromError() { return { failed: true }; }
  render() {
    if (!this.state.failed) return this.props.children;
    return html`<div class="blank" role="alert"><h2>This part could not open</h2><p>Your records are safe. Reload the page, then try again.</p>
      <button type="button" class="primary" onClick=${() => window.location.reload()}>Reload</button></div>`;
  }
}

export const Icon = ({ name, size = 22 }) => html`
  <svg class="icon" viewBox="0 0 256 256" width=${size} height=${size} fill="currentColor" aria-hidden="true"><path d=${ICONS[name]} /></svg>`;

export const Meter = ({ value, max, label, tone }) => {
  const percent = max > 0 ? Math.min(100, Math.max(0, (value / max) * 100)) : 0;
  return html`<div class=${`meter ${tone ?? ''}`} role="progressbar" aria-label=${label} aria-valuenow=${Math.round(percent)} aria-valuemin="0" aria-valuemax="100"><i style=${{ width: `${percent}%` }} /></div>`;
};

// ---------- Icons that match what something is called ----------

const LOOKS = [
  [/transport|\bride|commut|vehicle|car\b|fare/i, 'car'],
  [/rent|house|home|mortgage/i, 'house'], [/electric|power|kuryente/i, 'bolt'], [/water|tubig/i, 'drop'],
  [/internet|wifi|fiber/i, 'wifi'], [/load|mobile|phone|gadget|laptop|data/i, 'phone'],
  [/food|meal|grocer|dinner|lunch|order|ramen|coffee/i, 'food'], 
  [/health|vitamin|medic|insurance/i, 'heart'], [/school|tuition|education|book|scholar/i, 'book'],
  [/netflix|spotify|youtube|stream|cloud/i, 'screen'], [/trip|travel|vacation|siargao/i, 'plane'],
  [/emergency|fund/i, 'shield'], [/gift|occasion|birthday|wedding/i, 'gift'], [/fun|personal|activit|gym/i, 'play'],
  [/loan|credit|installment/i, 'card'], [/necessit|shopping|laundry/i, 'bag'],
];
export const Badge = ({ name = '', icon }) => {
  const look = LOOKS.find(([words]) => words.test(name));
  return html`<span class="badge" aria-hidden="true"><${Icon} name=${icon ?? look?.[1] ?? 'coin'} size="20" /></span>`;
};

/**
 * How safe-to-spend is reached, written like a bank statement.
 * rows: [key, label, amount, onClick, what the button does]. The last one is the answer, under a double line.
 */
export const Statement = ({ rows }) => html`<table class="statement"><tbody>${rows.map(([key, label, amount, open, hint], i) => html`
  <tr key=${label} class=${i === rows.length - 1 ? 'total' : ''}><th scope="row"><i class=${key} aria-hidden="true" />${open ? html`<button type="button" class="line-link" onClick=${open}>${label}<span class="sr">. ${hint}</span></button>` : label}</th><td class="num">${money(amount)}</td></tr>`)}</tbody></table>`;

/** The one big amount on a card. The more digits it has, the smaller it is set, so it stays on one line. */
export const Figure = ({ children, hero, live }) => html`<p class=${`${hero ? 'hero-figure' : 'figure'} num`} style=${{ '--digits': Math.max(8, String(children).length) }} aria-live=${live ? 'polite' : undefined}>${children}</p>`;

export const Section = ({ title, action, children, class: name = '' }) => html`
  <section class=${name}>
    <div class="section-head"><h2>${title}</h2>${action}</div>
    ${children}
  </section>`;

const count = (list, word) => `${list.length} ${word}${list.length === 1 ? '' : 's'}`;
/** What a deletion takes, counted from the records, and what it leaves alone. */
export function GoesStays({ state, also, stays }) {
  const goes = [also, count(state.transactions, 'transaction'), count(state.bills, 'bill'), count(state.goals, 'goal'), count(state.accounts, 'account'), count(state.income, 'income source'), count(state.notes, 'note')].filter((x) => x && !x.startsWith('0 '));
  return html`<dl class="goes-stays">
    <div class="gone"><dt><${Icon} name="trash" size="18" />Will be deleted</dt><dd>${goes.length > 0 && html`<ul>${goes.map((x) => html`<li key=${x}>${x}</li>`)}</ul>`}<p>${goes.length ? 'Your budgets and savings history go too.' : 'Your budgets.'}</p></dd></div>
    ${stays && html`<div class="stays"><dt><${Icon} name="check" size="18" />Will stay</dt><dd><p>${stays}</p></dd></div>`}</dl>`;
}

export const Tag = ({ tone, text }) => html`<span class=${`mood ${tone}`}><${Icon} name=${tone === 'track' ? 'check' : 'alert'} size="16" />${text}</span>`;

/** Amounts side by side in a glass card. parts: [name, colour or null, amount, note, onClick] */
export const Pockets = ({ parts }) => html`<div class="pockets">${parts.map(([name, tone, amount, note, open]) => {
  const inside = html`<small>${tone && html`<i class=${tone} aria-hidden="true" />`}${name}</small><strong class="num">${amount}</strong>${note && html`<small class="note">${note}</small>`}`;
  return open ? html`<button type="button" key=${name} onClick=${open}>${inside}</button>` : html`<div key=${name}>${inside}</div>`;
})}</div>`;

/** One bar shared out by colour. The amounts beside it say the same in words. */
export const ShareBar = ({ parts }) => html`<div class="stack-bar" aria-hidden="true">${parts.filter(([, amount]) => amount > 0).map(([tone, amount]) => html`<i key=${tone} class=${tone} style=${{ flexGrow: amount }} />`)}</div>`;

export const Empty = ({ title, children, action }) => html`
  <div class="empty"><strong>${title}</strong>${children && html`<p>${children}</p>`}${action}</div>`;

export const Facts = ({ facts }) => facts.length > 0 && html`
  <dl class="facts">${facts.map(([label, value]) => html`<div key=${label}><dt>${label}</dt><dd class="num">${value}</dd></div>`)}</dl>`;

export const Tabs = ({ label, tabs, value, onChange }) => html`
  <div class="tabs" role="group" aria-label=${label}>
    ${tabs.map(([id, name]) => html`<button key=${id} type="button" aria-pressed=${value === id} onClick=${() => onChange(id)}>${name}</button>`)}
  </div>`;

// ---------- Sheets: a side drawer on wide screens, a bottom sheet on phones ----------

/** The open sheet's close function. The Back button uses it, so Back never leaves a form over another page. */
export const openSheet = { close: null, clean: () => {} };

/** `fly(dialog, back)` moves something from the page into a see-through window, and back again before it closes. */
export function Sheet({ title, onClose, children, small, fly }) {
  const ref = useRef();
  const heading = useId();
  const dirty = useRef(false);
  const [leaving, setLeaving] = useState(false);
  const landing = useRef(false);
  const shut = () => {
    if (!fly) return onClose();
    if (landing.current) return undefined;
    landing.current = true;
    return fly(ref.current, true).then(onClose);
  };
  const close = () => (dirty.current ? setLeaving(true) : shut());
  /** Escape answers an open question with the safe choice before it closes anything. */
  const escape = () => { const keep = ref.current.querySelector('[data-keep]'); if (keep) keep.click(); else close(); };
  useEffect(() => { openSheet.close = close; openSheet.clean = () => { dirty.current = false; }; return () => { openSheet.close = null; }; });
  useEffect(() => {
    const dialog = ref.current;
    const opener = document.activeElement;
    dialog.showModal();
    fly?.(dialog, false);
    dialog.querySelector('[data-first]')?.focus();
    return () => { dialog.close(); opener?.focus?.(); };
  }, []);
  return html`
    <dialog ref=${ref} class=${`sheet ${small ? 'small-sheet' : ''} ${fly ? 'floating' : ''}`} aria-labelledby=${heading}
      onCancel=${(event) => { if (event.target === ref.current) { event.preventDefault(); escape(); } }}
      onMouseDown=${(event) => (event.target === ref.current || (fly && event.target.classList.contains('sheet-body'))) && close()}>
      <div class="sheet-body" onInput=${() => { dirty.current = !fly; }}>
        <div class="sheet-head"><h2 id=${heading}>${title}</h2>
          <button type="button" class="icon-button" aria-label="Close" onClick=${close}><${Icon} name="close" /></button></div>
        ${leaving && html`<div class="confirm" role="alert"><p>You have unsaved changes.</p><div class="buttons">
          <button type="button" class="small primary" autoFocus data-keep onClick=${() => setLeaving(false)}>Keep Editing</button>
          <button type="button" class="small danger-text" onClick=${onClose}>Discard Changes</button></div></div>`}
        ${children}
      </div>
    </dialog>`;
}

// ---------- Forms ----------
// half puts a field beside the next one; beside is something shown at the end of a checkbox's line.
// A field is { name, label, kind, hint, required, missing, check, warn, show, options, rules, max, latest, noSpaces }.
// kind: text (default), money, number, date, select, choice, checkbox, email, password.
// check(value, values) says what is wrong, or '' when valid. warn(value, values) points something out
// without stopping the save. note(values) is a hint worked out from what is typed. ask(value) asks the server the same way, once typing pauses, and gives what is wrong or ''. show(values) hides fields that don't apply.

/** What is wrong with one field right now, or ''. */
export function problemWith(field, values) {
  const value = values[field.name];
  const text = String(value ?? '').trim();
  if (field.required && !text) return field.missing ?? `${field.label[0]}${field.label.slice(1).toLowerCase()} is required.`;
  const amount = field.kind === 'money' && text ? amountProblem(text, field.zero) : '';
  if (amount) return amount;
  return (text && field.check?.(value, values)) || '';
}

const clean = (field, value) => {
  if (field.kind === 'money') return value.replace(/[^\d.,-]/g, '');
  if (field.kind === 'number') return value.replace(/\D/g, '');
  return field.noSpaces ? value.replace(/\s/g, '') : value;
};

export function Field({ field, value, values, error, warning, onChange, onLeave }) {
  const id = useId();
  const [visible, setVisible] = useState(false);
  const { kind = 'text' } = field;
  const common = {
    id, name: field.name, 'aria-invalid': error ? 'true' : undefined,
    'aria-describedby': `${id}-note`, 'aria-required': field.required || undefined,
    onBlur: onLeave, 'data-first': field.first ? '' : undefined,
  };
  const type = (event) => onChange(clean(field, event.target.value));

  if (kind === 'choice') {
    return html`<fieldset class="field"><legend>${field.label}</legend><div class="choice">
      ${field.options.map(([option, label]) => html`<label key=${option}>
        <input type="radio" name=${`${id}-choice`} checked=${value === option} onChange=${() => onChange(option)} /><span>${label}</span></label>`)}
    </div>${field.hint && html`<p class="hint" aria-live="polite">${field.hint}</p>`}</fieldset>`;
  }
  if (kind === 'chips') {
    return html`<fieldset class="field"><legend>${field.label}</legend><div class="pick">
      ${field.options.map(([option, label]) => html`<label key=${option}>
        <input type="radio" name=${`${id}-chip`} checked=${String(value ?? '') === String(option)} onChange=${() => onChange(option)} /><span>${option !== '' && html`<${Badge} name=${label} />`}${label}</span></label>`)}
    </div></fieldset>`;
  }
  if (kind === 'checkbox') {
    const box = html`<label class="check"><input type="checkbox" name=${field.name} checked=${Boolean(value)} onChange=${(event) => onChange(event.target.checked)} />
      <span>${field.label}${field.hint && html`<small>${field.hint}</small>`}</span></label>`;
    return field.beside ? html`<div class="check-line">${box}${field.beside}</div>` : box;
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
    input = html`<span class=${`with-symbol ${field.big ? 'big' : ''}`}><span aria-hidden="true">${symbol()}</span><input ...${common} inputMode="decimal" autoComplete="off" placeholder="0.00" value=${value ?? ''} onChange=${type} /></span>`;
  } else if (field.quick) {
    input = html`<span class="quick">${field.quick.map(([day, label]) => html`<button type="button" key=${day} aria-pressed=${value === day} onClick=${() => onChange(day)}>${label}</button>`)}
      <input ...${common} type="date" max=${field.latest} value=${value ?? ''} onChange=${type} /></span>`;
  } else if (kind === 'password') {
    input = html`<span class="with-button"><input ...${common} placeholder=" " type=${visible ? 'text' : 'password'} maxLength="200" autoComplete=${field.autocomplete} value=${value ?? ''} onChange=${type} />
      <button type="button" class="icon-button" aria-label=${`${visible ? 'Hide' : 'Show'} ${field.label.toLowerCase()}`} onClick=${() => setVisible(!visible)}><${Icon} name=${visible ? 'eye-off' : 'eye'} size="20" /></button></span>`;
  } else {
    // Email boxes are plain text boxes to the browser, so that typed spaces can be removed reliably.
    // The blank placeholder lets the sign-in pages tell an empty box from a filled one.
    input = html`<input ...${common} placeholder=" " type=${['email', 'number'].includes(kind) ? 'text' : kind} maxLength=${field.max} max=${field.latest} inputMode=${{ number: 'numeric', email: 'email' }[kind]}
      autoComplete=${field.autocomplete ?? 'off'} autoCapitalize=${field.autocomplete ? 'none' : undefined} spellCheck=${field.autocomplete ? 'false' : undefined} value=${value ?? ''} onChange=${type} />`;
  }
  return html`<div class=${`field ${error ? 'wrong' : ''} ${field.half ? 'half' : ''}`}>
    <label for=${id}>${field.label}${!field.required && !field.quiet && html`<small> (Optional)</small>`}</label>
    ${input}
    <p id=${`${id}-note`} class=${error ? 'error' : warning ? 'warning' : 'hint'} aria-live="polite">${error || warning ? html`<${Icon} name="alert" size="16" /><span>${error || warning}</span>` : field.hint}</p>
    ${field.rules && html`<ul class="rules">${field.rules(value ?? '').map(([text, met]) => html`<li key=${text} class=${met ? 'met' : ''}>${text}<span class="sr">${met ? ', met' : ', not met'}</span></li>`)}</ul>`}
  </div>`;
}

/**
 * Checks fields on every key, so a mistake shows while the person is still typing.
 */
export function useLiveCheck() {
  const [touched, setTouched] = useState({});
  const touch = (...names) => setTouched((old) => (names.every((name) => old[name]) ? old : { ...old, ...Object.fromEntries(names.map((name) => [name, true])) }));
  return {
    touched, touch,
    typing: (name) => touch(name),
  };
}

/**
 * Pressing a button normally leaves the field first, which can show a message and push the button
 * away before the click lands. Staying in the field until the click is done prevents that.
 */
export const holdStill = (event) => { if (event.target.closest('button, .pick label, .choice label, .swatches label')) event.preventDefault(); };

export function Form({ fields, initial = {}, submit, busy, onSubmit, remove, children, secondary, danger, again }) {
  const [begin] = useState(() => Object.fromEntries(fields.map((field) => {
    const start = initial[field.name] ?? field.value;
    return [field.name, field.kind === 'money' ? moneyInput(start) : start ?? (field.kind === 'checkbox' ? false : '')];
  })));
  const [values, setValues] = useState(begin);
  const live = useLiveCheck();
  const [refused, setRefused] = useState({}); // messages from the server
  const [failure, setFailure] = useState('');
  const [working, setWorking] = useState(false);
  const [asking, setAsking] = useState(false);
  const form = useRef();
  const removing = useRef();
  const keep = () => { setAsking(false); requestAnimationFrame(() => removing.current?.focus()); };
  const shown = fields.filter((field) => !field.show || field.show(values));
  const errorFor = (field) => refused[field.name] || (live.touched[field.name] ? problemWith(field, values) : '');

  // Warnings show while typing, and at once for amounts that were already filled in.
  const warningFor = (field) => (field.warn && (live.touched[field.name] || values[field.name] === begin[field.name]) ? field.warn(values[field.name], values) : '');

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
    const more = event.nativeEvent.submitter?.value === 'again';
    attempt(() => onSubmit(ready, more));
  };
  const asked = useRef({}); // the latest value sent to the server for each field that asks
  const ask = (field, value) => {
    clearTimeout(asked.current.timer);
    asked.current.value = value;
    if (problemWith(field, { ...values, [field.name]: value })) return;
    asked.current.timer = setTimeout(async () => {
      const message = await field.ask(value).catch(() => ''); // saving checks it again
      if (message && form.current && asked.current.value === value) setRefused((old) => ({ ...old, [field.name]: message }));
    }, 350);
  };
  const change = (field) => (value) => {
    if (field.ask) ask(field, value);
    setValues((old) => ({ ...old, [field.name]: value }));
    setRefused((old) => ({ ...old, [field.name]: '' }));
    setFailure('');
    live.typing(field.name);
  };

  return html`<form ref=${form} method="post" noValidate onSubmit=${send} onMouseDown=${holdStill}>
    ${shown.map((field) => html`<${Field} key=${field.name} field=${field.note ? { ...field, hint: field.note(values) || field.hint } : field} value=${values[field.name]} values=${values} error=${errorFor(field)} warning=${warningFor(field)}
      onChange=${change(field)} onLeave=${() => { if (String(values[field.name] ?? '').trim()) live.touch(field.name); }} />`)}
    ${typeof children === 'function' ? children(values) : children}
    ${failure && html`<p class="error block" role="alert"><${Icon} name="alert" size="18" />${failure}</p>`}
    ${asking ? html`<div class="confirm" role="alert"><p>${remove.question}</p>
        <div class="buttons"><button type="button" class="danger with-icon" disabled=${working} onClick=${() => attempt(remove.run)}><${Icon} name="trash" size="18" />Delete ${remove.what}</button>
        <button type="button" autoFocus data-keep onClick=${keep}>Keep ${remove.what}</button></div></div>`
      : html`<div class="buttons"><button class=${danger ? 'danger' : 'primary'} disabled=${working}>${working && html`<i class="spin" aria-hidden="true" />`}${working ? busy ?? 'Saving…' : submit}</button>${again && html`<button class="again" value="again" disabled=${working}>${again}</button>`}${secondary}
        ${remove && html`<button type="button" ref=${removing} class="link end danger-text with-icon" onClick=${() => setAsking(true)}><${Icon} name="trash" size="18" />Delete</button>`}</div>`}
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

/** A long list starts with its first few items; the button brings the rest. It never appears for a single hidden item. */
export function ShowFew({ list, first = 6, noun, children }) {
  const [all, setAll] = useState(false);
  const long = list.length > first + 1;
  return html`${children(long && !all ? list.slice(0, first) : list)}
    ${long && html`<button type="button" class="link show-all" aria-expanded=${all} onClick=${() => setAll(!all)}>${all ? 'Show Less' : `Show All ${list.length} ${noun}`}</button>`}`;
}
