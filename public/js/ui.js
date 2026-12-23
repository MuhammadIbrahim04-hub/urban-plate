class Safe { constructor(s) { this.s = s; } toString() { return this.s; } }
const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
const part = (v) => (v == null || v === false || v === true ? '' : v instanceof Safe ? v.s : Array.isArray(v) ? v.map(part).join('') : String(v).replace(/[&<>"']/g, (c) => ESC[c]));
/** Template tag that escapes every interpolated value unless it is itself html`…`. */
export const html = (s, ...v) => new Safe(s.reduce((out, chunk, i) => out + chunk + (i < v.length ? part(v[i]) : ''), ''));

export const $ = (sel, root = document) => root.querySelector(sel);

/** Replace content but keep keyboard focus on the control with the same data-k. */
export function render(el, content) {
  const k = el.contains(document.activeElement) ? document.activeElement.dataset.k : null;
  el.innerHTML = part(content);
  if (k) (el.querySelector(`[data-k="${CSS.escape(k)}"]:not([disabled])`) ?? el.querySelector('button:not([disabled]), a, input'))?.focus({ preventScroll: true });
}

export class ApiError extends Error {
  constructor(status, body) { super(body?.error ?? 'Something went wrong. Try again.'); this.status = status; Object.assign(this, body); }
}
export async function api(path, { method = 'GET', body, raw, type } = {}) {
  let res;
  try {
    res = await fetch(`/api${path}`, {
      method, headers: raw ? { 'Content-Type': type } : body ? { 'Content-Type': 'application/json' } : {},
      body: raw ?? (body ? JSON.stringify(body) : undefined),
    });
  } catch { throw new ApiError(0, { error: 'Could not reach the server. Check your connection and try again.' }); }
  const data = await res.json().catch(() => null);
  if (!res.ok) throw new ApiError(res.status, data);
  return data;
}

let cfg;
export const config = async () => (cfg ??= await api('/config'));
export const money = (cents) => new Intl.NumberFormat(cfg.locale, { style: 'currency', currency: cfg.currency }).format(cents / 100);
export const fmtTime = (iso, opts = { hour: 'numeric', minute: '2-digit' }) => new Intl.DateTimeFormat(cfg.locale, { timeZone: cfg.timezone, ...opts }).format(new Date(iso));
export const fmtDay = (day, opts = { weekday: 'short', day: 'numeric', month: 'short' }) => new Intl.DateTimeFormat(cfg.locale, { timeZone: 'UTC', ...opts }).format(new Date(`${day}T00:00:00Z`));

let timer;
const t = $('.toast'); // held here because re-rendering a dialog can detach it from the page
export function toast(msg) {
  t.textContent = msg;
  // A modal dialog sits above everything else, so show the message inside it when one is open.
  ($('dialog[open]') ?? document.body).append(t);
  t.classList.add('on');
  clearTimeout(timer);
  timer = setTimeout(() => t.classList.remove('on'), 3200);
}

const ICONS = { plus: 'M9 2v14M2 9h14', minus: 'M2 9h14', x: 'M3 3l12 12M15 3L3 15' };
export const icon = (n) => html`<svg class="icon" viewBox="0 0 18 18" aria-hidden="true"><path d="${ICONS[n]}"/></svg>`;

/** Show server-side field messages next to their inputs. Returns true if any matched. */
export function showErrors(form, fields = {}) {
  form.querySelectorAll('.err').forEach((e) => e.remove());
  form.querySelectorAll('[aria-invalid]').forEach((e) => { e.removeAttribute('aria-invalid'); e.removeAttribute('aria-describedby'); });
  let first;
  for (const [name, msg] of Object.entries(fields)) {
    const input = form.querySelector(`[name="${CSS.escape(name)}"]`);
    if (!input) continue;
    const p = document.createElement('p');
    p.className = 'err'; p.id = `err-${name}`; p.textContent = msg;
    (input.closest('.choice') ?? input).after(p);
    input.setAttribute('aria-invalid', 'true');
    input.setAttribute('aria-describedby', p.id);
    first ??= input;
  }
  first?.focus();
  return !!first;
}

// Close dialogs from their backdrop or any [data-close] button.
document.addEventListener('click', (e) => {
  if (e.target.closest('[data-close]')) e.target.closest('dialog')?.close();
  else if (e.target instanceof HTMLDialogElement) {
    const b = e.target.getBoundingClientRect();
    if (e.clientX < b.left || e.clientX > b.right || e.clientY < b.top || e.clientY > b.bottom) e.target.close();
  }
});
