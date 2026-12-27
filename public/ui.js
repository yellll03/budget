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
  if (!response.ok) throw Object.assign(new Error(data.error), { status: response.status, fields: data.fields });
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
// A field is { name, label, kind, value, hint, required, options, wide, check, rules }.
// kind: text (default), money, date, select, switch, checkbox, email, password.
// check(value, values) returns what is wrong, or '' when it is fine.
// rules(value, values) returns a live checklist of [text, met].

let fieldCount = 0;

function control(field) {
  if (field.kind === 'switch') {
    return h('fieldset', { class: 'switch wide', 'aria-label': field.label }, field.options.map(([value, label]) =>
      h('label', {}, h('input', { type: 'radio', name: field.name, value, checked: value === field.value }), h('span', {}, label))));
  }
  if (field.kind === 'checkbox') {
    return h('label', { class: 'check wide' },
      h('input', { type: 'checkbox', name: field.name, checked: field.value }), h('span', {}, field.label));
  }
  const id = `field-${++fieldCount}`;
  const common = { id, name: field.name, 'aria-required': field.required && 'true', 'aria-describedby': `${id}-error` };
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
    input = h('input', {
      ...common, type: field.kind ?? 'text', value: field.value ?? '', maxlength: field.max,
      autocomplete: field.autocomplete ?? 'off', autocapitalize: field.autocomplete && 'none', spellcheck: field.autocomplete && 'false',
    });
  }
  if (field.kind === 'password') {
    const box = input;
    const toggle = h('button', {
      type: 'button', class: 'quiet small-button', 'aria-label': `Show ${field.label.toLowerCase()}`,
      onclick: () => {
        const show = box.type === 'password';
        box.type = show ? 'text' : 'password';
        toggle.textContent = show ? 'Hide' : 'Show';
        toggle.setAttribute('aria-label', `${show ? 'Hide' : 'Show'} ${field.label.toLowerCase()}`);
      },
    }, 'Show');
    input = h('span', { class: 'reveal' }, box, toggle);
  }
  return h('div', { class: `field ${field.wide ? 'wide' : ''}`, 'data-field': field.name },
    h('label', { for: id }, h('span', {}, field.label, field.hint && h('span', { class: 'hint' }, ` (${field.hint})`))),
    input,
    field.rules && h('ul', { class: 'rules' }),
    h('p', { class: 'field-error', id: `${id}-error` }));
}

/** Shows or clears the message under one field. */
function setFieldError(form, name, message) {
  const box = form.querySelector(`[data-field="${name}"]`);
  if (!box) return false;
  box.querySelector('.field-error').textContent = message;
  const input = box.querySelector('input, select');
  if (message) input.setAttribute('aria-invalid', 'true');
  else input.removeAttribute('aria-invalid');
  return true;
}

function readFields(form, fields) {
  const values = {};
  const problems = {};
  const data = new FormData(form);
  for (const field of fields) {
    const raw = data.get(field.name) ?? '';
    if (field.kind === 'checkbox') values[field.name] = data.has(field.name);
    else if (field.kind === 'money') values[field.name] = raw.trim() ? parsePeso(raw) : null;
    else if (field.number) values[field.name] = raw === '' ? null : Number(raw);
    else values[field.name] = raw;

    if (field.required && !raw.trim()) problems[field.name] = field.missing ?? `Enter ${field.label.toLowerCase()}.`;
    else if (field.kind === 'money' && Number.isNaN(values[field.name])) problems[field.name] = 'Type an amount such as 150 or 150.50.';
  }
  for (const field of fields) {
    const message = !problems[field.name] && field.check?.(values[field.name], values);
    if (message) problems[field.name] = message;
  }
  return { values, problems };
}

export function buildForm({ fields, submit, busy, buttonClass = 'primary', onsubmit, extra }) {
  const error = h('p', { class: 'error', role: 'alert' });
  const button = h('button', { class: buttonClass }, submit);

  /** Puts each message under its field and moves to the first one. */
  const showProblems = (problems) => {
    const shown = Object.entries(problems).filter(([name, message]) => setFieldError(form, name, message));
    if (!shown.length) return false;
    form.querySelector('[aria-invalid]').focus();
    return true;
  };
  const updateRules = () => {
    for (const field of fields.filter((item) => item.rules)) {
      const { values } = readFields(form, fields);
      form.querySelector(`[data-field="${field.name}"] .rules`).replaceChildren(...field.rules(values[field.name], values).map(([text, met]) =>
        h('li', { class: met && 'met' }, text, h('span', { class: 'sr-only' }, met ? ', done' : ', not yet'))));
    }
  };

  const form = h('form', {
    method: 'post', novalidate: true,
    oninput: (event) => { setFieldError(form, event.target.name, ''); updateRules(); },
    // Check a field when the person leaves it, but don't complain about one they haven't filled in yet.
    onfocusout: (event) => {
      const field = fields.find((item) => item.name === event.target.name && item.check);
      if (field && event.target.value) setFieldError(form, field.name, readFields(form, fields).problems[field.name] ?? '');
    },
    onsubmit: async (event) => {
      event.preventDefault();
      if (button.disabled) return;
      error.textContent = '';
      for (const field of fields) setFieldError(form, field.name, '');
      const { values, problems } = readFields(form, fields);
      if (showProblems(problems)) return;
      button.disabled = true;
      if (busy) button.textContent = busy;
      try {
        await onsubmit(values);
      } catch (problem) {
        if (!problem.fields || !showProblems(problem.fields)) error.textContent = problem.message;
      } finally {
        button.disabled = false;
        button.textContent = submit;
      }
    },
  }, fields.length > 0 && h('div', { class: 'fields' }, fields.map(control)), error,
  extra ? h('div', { class: 'buttons' }, extra, button) : h('div', {}, button));
  updateRules();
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
