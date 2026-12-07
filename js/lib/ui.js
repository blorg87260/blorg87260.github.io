// Minimal DOM helpers so modes can build their UI without a framework.

/** h('div.card#id', { onclick, title, ... }, ...children) */
export function h(tag, attrs = {}, ...children) {
  const [, name = 'div', rest = ''] = tag.match(/^([a-z0-9-]*)(.*)$/i);
  const el = document.createElement(name || 'div');
  for (const m of rest.matchAll(/([.#])([\w-]+)/g)) m[1] === '.' ? el.classList.add(m[2]) : (el.id = m[2]);
  if (attrs && (typeof attrs !== 'object' || attrs instanceof Node || Array.isArray(attrs))) { children.unshift(attrs); attrs = {}; }
  for (const [k, v] of Object.entries(attrs ?? {})) {
    if (v == null || v === false) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'style' && typeof v === 'object') Object.assign(el.style, v);
    else if (k in el && k !== 'list') el[k] = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const c of children.flat(Infinity)) if (c != null && c !== false) el.append(c instanceof Node ? c : String(c));
  return el;
}

/** Labelled number input. onChange(value) fires on 'change'. */
export function numberField(label, value, onChange, { step = 'any', width = '6.5em' } = {}) {
  const input = h('input', { type: 'number', step, value: fmt(value), style: { width } });
  input.addEventListener('change', () => { const v = parseFloat(input.value); if (Number.isFinite(v)) onChange(v); });
  const wrap = h('label.field', label, input);
  wrap.set = (v) => { if (document.activeElement !== input) input.value = fmt(v); };
  return wrap;
}
const fmt = (v) => (Number.isFinite(v) ? +(+v).toPrecision(6) : '');

/** Segmented control. options = [{value, label, title?, disabled?}], onChange(value). */
export function segmented(options, value, onChange, cls = '') {
  const wrap = h(`div.segmented${cls ? '.' + cls : ''}`, { role: 'radiogroup' });
  const btns = options.map((o) => h('button', {
    type: 'button', role: 'radio', 'aria-checked': String(o.value === value), title: o.title ?? '', disabled: !!o.disabled,
    onclick: () => { set(o.value); onChange(o.value); },
  }, o.label));
  function set(v) { btns.forEach((b, i) => b.setAttribute('aria-checked', String(options[i].value === v))); }
  wrap.append(...btns);
  wrap.set = set;
  return wrap;
}

export function button(label, onclick, cls = '') {
  return h(`button.btn${cls ? '.' + cls : ''}`, { type: 'button', onclick }, label);
}

export function table(header, rows) {
  return h('table.data',
    h('thead', h('tr', header.map((c) => h('th', c)))),
    h('tbody', rows.map((r) => h('tr', r.map((c) => h('td', c))))));
}

export const fmtNum = (v, d = 1) => (Number.isFinite(v) ? v.toFixed(d) : '—');
export const baseName = (f) => f.replace(/\.[^.]+$/, '').trim();
