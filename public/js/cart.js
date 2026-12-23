import { $, api, config, html, icon, money, render, toast } from './ui.js';

const KEY = 'urban-plate-cart';
export const MAX = 20;
export const bus = new EventTarget();
let menu = { categories: [], items: [] };
const byId = new Map();

const valid = (l) => l && Number.isSafeInteger(l.id) && Number.isInteger(l.quantity) && l.quantity > 0 && l.quantity <= MAX && typeof l.note === 'string';
function load() {
  try { const v = JSON.parse(localStorage.getItem(KEY)); return Array.isArray(v) ? v.filter(valid) : []; } catch { return []; }
}
let lines = load();

function save() {
  try { localStorage.setItem(KEY, JSON.stringify(lines)); } catch { /* private mode: cart lasts for this page only */ }
  refresh();
}
export function refresh() { draw(); bus.dispatchEvent(new Event('change')); }

export const item = (id) => byId.get(id);
export const cart = {
  lines: () => lines.map((l, index) => ({ ...l, index, item: byId.get(l.id) })),
  count: () => lines.reduce((n, l) => n + l.quantity, 0),
  quantityOf: (id) => lines.reduce((n, l) => n + (l.id === id ? l.quantity : 0), 0),
  subtotal: () => cart.lines().reduce((n, l) => n + (l.item?.available ? l.item.priceCents * l.quantity : 0), 0),
  blocked: () => cart.lines().some((l) => !l.item?.available),
  add(id, quantity = 1, note = '') {
    const same = lines.find((l) => l.id === id && l.note === note);
    if ((same?.quantity ?? 0) + quantity > MAX) { toast(`The most you can order of one dish is ${MAX}.`); return false; }
    if (same) same.quantity += quantity; else lines.push({ id, quantity, note });
    save();
    return true;
  },
  /** Take one off the plain line first, then the most recent customised one. */
  removeOne(id) {
    const i = lines.findIndex((l) => l.id === id && !l.note);
    const at = i >= 0 ? i : lines.findLastIndex((l) => l.id === id);
    if (at >= 0) cart.set(at, lines[at].quantity - 1);
  },
  set(index, quantity) {
    if (quantity <= 0) lines.splice(index, 1); else lines[index].quantity = Math.min(MAX, quantity);
    save();
  },
  clear() { lines = []; save(); },
};

export const TAG = { vegetarian: 'Vegetarian', vegan: 'Vegan', spicy: 'Spicy' };
export const tagText = (i) => i.tags.filter((t) => !(t === 'vegetarian' && i.tags.includes('vegan'))).map((t) => TAG[t]).join(', ');
export const imageOf = (i) => i?.image ?? '/images/icon.svg';

export function dishCard(i) {
  const q = cart.quantityOf(i.id);
  return html`<article class="dish ${i.available ? '' : 'sold'}">
    <img class="dish-img" src="${imageOf(i)}" alt="" width="800" height="600" loading="lazy">
    <div class="dish-body">
      <h3><button type="button" data-dish="${i.id}" data-k="dish-${i.id}" aria-haspopup="dialog">${i.name}</button></h3>
      <p class="dish-desc">${i.description}</p>
      <div class="dish-foot"><span class="price">${money(i.priceCents)}</span>${i.available ? html`<span class="tags">${tagText(i)}</span>` : html`<span class="sold-tag">Sold out</span>`}</div>
    </div>
    ${i.available && html`<div class="dish-act">${q
      ? html`<div class="stepper" role="group" aria-label="Quantity of ${i.name}"><button type="button" data-less="${i.id}" data-k="less-${i.id}" aria-label="One fewer ${i.name}">${icon('minus')}</button><output>${q}</output><button type="button" data-more="${i.id}" data-k="more-${i.id}" aria-label="One more ${i.name}">${icon('plus')}</button></div>`
      : html`<button class="add" type="button" data-more="${i.id}" data-k="more-${i.id}" aria-label="Add ${i.name} to cart">${icon('plus')}</button>`}</div>`}
  </article>`;
}

function draw() {
  const n = cart.count(), box = $('#cart');
  document.querySelectorAll('[data-cart-count]').forEach((c) => { c.textContent = n; c.hidden = !n; });
  const onCheckout = document.body.classList.contains('checkout');
  const bar = $('.cart-bar');
  if (bar) {
    bar.hidden = !n || onCheckout || document.body.classList.contains('order');
    document.body.classList.toggle('has-bar', !bar.hidden);
    render(bar, html`<span>View cart, ${n} item${n === 1 ? '' : 's'}</span><span class="num">${money(cart.subtotal())}</span>`);
  }
  if (!box) return;
  const head = html`<div class="sheet-head"><h2 id="cart-title">Your cart</h2><button class="close" type="button" data-close data-k="close" aria-label="Close cart">${icon('x')}</button></div>`;
  if (!n) {
    render(box, html`${head}<div class="sheet-body"><div class="empty"><p>Nothing here yet. Add a dish and it will show up.</p><a class="btn" href="/menu" data-close>Browse the menu</a></div></div>`);
    return;
  }
  render(box, html`${head}<div class="sheet-body"><ul class="lines">${cart.lines().map((l) => html`<li>
      <img src="${imageOf(l.item)}" alt="" width="64" height="64">
      <div><span class="name">${l.item?.name ?? 'No longer on the menu'}</span>${l.note && html`<br><small class="muted">${l.note}</small>`}</div>
      <span class="num">${l.item?.available ? money(l.item.priceCents * l.quantity) : ''}</span>
      <div class="row">${l.item?.available
        ? html`<div class="stepper" role="group" aria-label="Quantity of ${l.item.name}"><button type="button" data-line="${l.index}" data-q="${l.quantity - 1}" data-k="l-${l.id}-${l.note}" aria-label="One fewer">${icon('minus')}</button><output>${l.quantity}</output><button type="button" data-line="${l.index}" data-q="${l.quantity + 1}" data-k="m-${l.id}-${l.note}" aria-label="One more" ${l.quantity >= MAX ? html`disabled` : ''}>${icon('plus')}</button></div>`
        : html`<span class="bad">Sold out. Remove it to check out.</span>`}
        <button class="link" type="button" data-line="${l.index}" data-q="0" aria-label="Remove ${l.item?.name ?? 'item'}">Remove</button></div>
    </li>`)}</ul></div>
    <div class="sheet-foot"><dl class="totals"><div class="grand"><dt>Food total</dt><dd>${money(cart.subtotal())}</dd></div></dl>
      <p class="muted fine">Tax and any delivery fee are added at checkout.</p>
      ${cart.blocked() ? html`<button class="btn btn-block" disabled>Remove sold-out items first</button>` : html`<a class="btn btn-block" href="/checkout">Go to checkout</a>`}</div>`);
}

function openDish(id) {
  const i = byId.get(id), box = $('#dish');
  if (!i) return;
  let q = 1;
  render(box, html`<button class="close" type="button" data-close aria-label="Close">${icon('x')}</button>
    <img src="${imageOf(i)}" alt="Illustration of ${i.name}" width="800" height="600">
    <form class="dish-info" method="dialog">
      <h2 id="dish-title">${i.name}</h2>
      <p>${i.description}</p>
      <p><span class="price">${money(i.priceCents)}</span> <span class="tags">${tagText(i)}</span></p>
      ${i.available ? html`<div class="field"><label for="dish-note">Note for the kitchen <span>(optional)</span></label><input id="dish-note" maxlength="140" autocomplete="off"></div>
      <div class="dish-buy"><div class="stepper" role="group" aria-label="Quantity"><button type="button" data-step="-1" aria-label="One fewer">${icon('minus')}</button><output>1</output><button type="button" data-step="1" aria-label="One more">${icon('plus')}</button></div>
      <button class="btn" type="submit">Add for <span class="num" data-sum></span></button></div>` : html`<p class="notice">Sold out right now.</p>`}
    </form>`);
  const sync = () => {
    if (!i.available) return;
    $('output', box).textContent = q;
    $('[data-sum]', box).textContent = money(q * i.priceCents);
    $('[data-step="-1"]', box).disabled = q <= 1;
    $('[data-step="1"]', box).disabled = q >= MAX;
  };
  sync();
  box.onclick = (e) => { const s = e.target.closest('[data-step]'); if (s) { q = Math.min(MAX, Math.max(1, q + Number(s.dataset.step))); sync(); } };
  $('form', box).onsubmit = () => { if (i.available && cart.add(id, q, $('#dish-note').value.trim())) setTimeout(() => toast(`Added ${q} × ${i.name}`)); };
  box.showModal();
}

document.addEventListener('click', (e) => {
  const b = e.target.closest('button');
  if (!b) return;
  if (b.dataset.openCart !== undefined) { draw(); $('#cart').showModal(); }
  else if (b.dataset.dish) openDish(Number(b.dataset.dish));
  else if (b.dataset.more) cart.add(Number(b.dataset.more));
  else if (b.dataset.less) cart.removeOne(Number(b.dataset.less));
  else if (b.dataset.line) cart.set(Number(b.dataset.line), Number(b.dataset.q));
});
window.addEventListener('storage', (e) => { if (e.key === KEY) { lines = load(); refresh(); } });
window.addEventListener('pageshow', (e) => { if (e.persisted) { lines = load(); refresh(); } });

/** Fetch settings and the current menu, then draw the cart. */
export async function start() {
  const [cfg, m] = await Promise.all([config(), api('/menu')]);
  setMenu(m);
  return { cfg, menu };
}
export function setMenu(m) {
  menu = m;
  byId.clear();
  for (const i of m.items) byId.set(i.id, i);
  refresh();
}
