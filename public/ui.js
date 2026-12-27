// Small helpers shared by every page: building elements, formatting, dialogs.

/** h('p', { class: 'muted' }, 'Hello') -> <p class="muted">Hello</p>. Text is always escaped. */
export function h(tag, props = {}, ...children) {
  const element = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (value == null || value === false) continue;
    if (key.startsWith('on')) element.addEventListener(key.slice(2), value);
    else if (key === 'style') element.style.cssText = value;
    else if (key === 'value') element.value = value;
    else element.setAttribute(key, value === true ? '' : value);
  }
  element.append(...children.flat().filter((child) => child != null && child !== false));
  return element;
}

// ---------- Money and dates ----------

const whole = new Intl.NumberFormat('en-PH', { maximumFractionDigits: 0 });
const exact = new Intl.NumberFormat('en-PH', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

export function peso(centavos) {
  const size = Math.abs(centavos);
  return `${centavos < 0 ? '−' : ''}₱${(size % 100 ? exact : whole).format(size / 100)}`;
}

/** "1,250.50" -> 125050 centavos. Works on the text itself, so no rounding errors. */
export function parsePeso(value) {
  const match = /^(\d{1,9})(?:\.(\d{1,2}))?$/.exec(value.replace(/[₱,\s]/g, ''));
  return match ? Number(match[1]) * 100 + Number((match[2] ?? '').padEnd(2, '0')) : NaN;
}

const format = (options) => {
  const formatter = new Intl.DateTimeFormat('en-PH', { ...options, timeZone: 'UTC' });
  return (date) => formatter.format(new Date(`${date}T00:00:00Z`));
};
export const shortDate = format({ month: 'short', day: 'numeric' });
export const longDate = format({ weekday: 'long', month: 'long', day: 'numeric' });
export const fullDate = format({ month: 'short', day: 'numeric', year: 'numeric' });
export const weekday = format({ weekday: 'short' });
export const fullWeekday = format({ weekday: 'long' });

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
    throw new Error('Can’t reach Baon. Check your connection, then try again.');
  }
  const data = await response.json();
  if (!response.ok) throw Object.assign(new Error(data.error), { status: response.status });
  return data;
}

// ---------- Messages ----------

let toastTimer;
export function toast(message) {
  const element = document.getElementById('toast');
  element.textContent = message;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { element.textContent = ''; }, 4000);
}

// ---------- Forms ----------
// A field is { name, label, kind, value, hint, required, options, wide }.
// kind: text (default), money, date, select, switch.

function control(field) {
  const common = { name: field.name, required: field.required };
  if (field.kind === 'switch') {
    return h('fieldset', { class: 'switch wide', 'aria-label': field.label }, field.options.map(([value, label]) =>
      h('label', {}, h('input', { type: 'radio', name: field.name, value, checked: value === field.value }), h('span', {}, label))));
  }
  let input;
  if (field.kind === 'select') {
    input = h('select', common, field.options.map(([value, label]) =>
      h('option', { value, selected: String(value) === String(field.value ?? '') }, label)));
  } else if (field.kind === 'money') {
    input = h('span', { class: 'peso' }, h('input', {
      ...common, inputmode: 'decimal', autocomplete: 'off', placeholder: '0.00',
      value: field.value == null ? '' : (field.value / 100).toFixed(field.value % 100 ? 2 : 0),
    }));
  } else {
    input = h('input', { ...common, type: field.kind ?? 'text', value: field.value ?? '', maxlength: field.max, minlength: field.min, autocomplete: field.autocomplete ?? 'off', autocapitalize: field.autocomplete && 'none' });
  }
  return h('label', { class: field.wide && 'wide' },
    h('span', {}, field.label, field.hint && h('span', { class: 'hint' }, ` (${field.hint})`)), input);
}

function readFields(form, fields) {
  const values = {};
  for (const field of fields) {
    const raw = new FormData(form).get(field.name) ?? '';
    if (field.kind === 'money') {
      values[field.name] = raw.trim() ? parsePeso(raw) : null;
      if (Number.isNaN(values[field.name])) {
        form.elements[field.name].focus();
        throw new Error(`${field.label}: type an amount such as 150 or 150.50.`);
      }
    } else if (field.number) {
      values[field.name] = raw === '' ? null : Number(raw);
    } else {
      values[field.name] = raw;
    }
  }
  return values;
}

export function buildForm({ fields, submit, buttonClass = 'primary', onsubmit, extra }) {
  const error = h('p', { class: 'error', role: 'alert' });
  const button = h('button', { class: buttonClass }, submit);
  const form = h('form', {
    method: 'post',
    onsubmit: async (event) => {
      event.preventDefault();
      error.textContent = '';
      button.disabled = true;
      try {
        await onsubmit(readFields(form, fields));
      } catch (problem) {
        error.textContent = problem.message;
      } finally {
        button.disabled = false;
      }
    },
  }, fields.length > 0 && h('div', { class: 'fields' }, fields.map(control)), error,
  extra ? h('div', { class: 'buttons' }, extra, button) : h('div', {}, button));
  return form;
}

const dialog = () => document.getElementById('dialog');

export function openForm({ title, message, onsubmit, ...rest }) {
  const form = buildForm({
    ...rest,
    extra: h('button', { type: 'button', class: 'quiet', onclick: () => dialog().close() }, 'Cancel'),
    onsubmit: async (values) => { await onsubmit(values); dialog().close(); },
  });
  dialog().replaceChildren(
    h('h2', { id: 'dialog-title' }, title),
    message ? h('p', { style: 'margin-bottom:18px' }, message) : '', form);
  dialog().showModal();
  return form;
}

export const confirmDelete = ({ title, message, submit, onsubmit }) =>
  openForm({ title, message, submit, onsubmit, fields: [], buttonClass: 'danger' });
