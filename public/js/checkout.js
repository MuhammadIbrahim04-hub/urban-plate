import { $, api, html, money, render, showErrors } from './ui.js';
import { bus, cart, setMenu, start } from './cart.js';

const box = $('#checkout');
const newKey = () => [...crypto.getRandomValues(new Uint8Array(16))].map((b) => b.toString(16).padStart(2, '0')).join('');
let cfg, key = newKey(), type = 'delivery', busy = false, message = '';

/** Mirrors computeTotals() on the server, which has the final say. */
function totals() {
  const subtotal = cart.subtotal();
  const tax = Math.round((subtotal * cfg.taxBps) / 10000);
  const delivery = type === 'delivery' ? cfg.deliveryFeeCents : 0;
  return { subtotal, tax, delivery, total: subtotal + tax + delivery };
}

const field = (name, label, attrs, optional) => html`<div class="field"><label for="f-${name}">${label}${optional && html` <span>(optional)</span>`}</label><input id="f-${name}" name="${name}" ${attrs}></div>`;

function drawForm() {
  render(box, html`<h1>Checkout</h1>
  <form class="two" novalidate>
    <div>
      <fieldset><legend>How do you want it?</legend><div class="choice">
        <label><input type="radio" name="type" value="delivery" checked><span><b>Delivery</b><small>${money(cfg.deliveryFeeCents)} fee</small></span></label>
        <label><input type="radio" name="type" value="pickup"><span><b>Pickup</b><small>14 Example Street</small></span></label>
      </div></fieldset>
      <fieldset><legend>Your details</legend><div class="fields">
        <p class="notice info">This is a demo, so use made-up details.</p>
        ${field('name', 'Name', html`autocomplete="name" maxlength="80" required`)}
        ${field('phone', 'Phone', html`type="tel" inputmode="tel" autocomplete="tel" maxlength="24" required`)}
        ${field('email', 'Email', html`type="email" inputmode="email" autocomplete="email" maxlength="120"`, true)}
      </div></fieldset>
      <fieldset id="where"><legend>Where to?</legend><div class="fields">
        ${field('address', 'Street address', html`autocomplete="street-address" maxlength="160" required`)}
        ${field('city', 'City or area', html`autocomplete="address-level2" maxlength="80" required`)}
      </div></fieldset>
      <fieldset><legend>Payment</legend><div class="choice">
        <label><input type="radio" name="payment" value="cash" checked><span><b>Cash</b><small data-when></small></span></label>
        <label><input type="radio" name="payment" value="card"><span><b>Card</b><small data-when></small></span></label>
      </div></fieldset>
      <div class="field"><label for="f-notes">Order notes <span>(optional)</span></label><textarea id="f-notes" name="notes" maxlength="300"></textarea></div>
    </div>
    <div class="aside card" id="summary" aria-live="polite"></div>
  </form>`);
  $('form', box).addEventListener('submit', submit);
  box.addEventListener('change', (e) => { if (e.target.name === 'type') { type = e.target.value; message = ''; drawSummary(); } });
}

function drawSummary() {
  if (!cart.count()) {
    render(box, html`<div class="empty"><h1>Your cart is empty</h1><p>Add a dish or two, then come back to check out.</p><a class="btn" href="/menu">Browse the menu</a></div>`);
    return;
  }
  if (!$('form', box)) drawForm();
  $('#where').hidden = type !== 'delivery';
  box.querySelectorAll('[data-when]').forEach((s) => { s.textContent = type === 'delivery' ? 'Pay at the door' : 'Pay when you collect'; });
  const t = totals(), short = type === 'delivery' ? cfg.minDeliveryCents - t.subtotal : 0;
  const stop = !cfg.acceptingOrders ? 'The kitchen is not taking orders right now. Your cart is saved.'
    : cart.blocked() ? 'Something in your cart is sold out. Edit your cart to continue.'
    : short > 0 ? `Delivery needs ${money(cfg.minDeliveryCents)} of food. Add ${money(short)} more, or choose pickup.` : '';
  render($('#summary'), html`<h2>Your order</h2>
    <ul class="mini">${cart.lines().map((l) => html`<li><span class="n">${l.quantity} ×</span><span>${l.item?.name ?? 'No longer on the menu'}${l.note && html`<small>${l.note}</small>`}</span><span class="num">${l.item?.available ? money(l.item.priceCents * l.quantity) : 'Sold out'}</span></li>`)}</ul>
    <button class="link" type="button" data-open-cart data-k="edit">Edit cart</button>
    <dl class="totals"><div><dt>Food</dt><dd>${money(t.subtotal)}</dd></div>
      ${type === 'delivery' && html`<div><dt>Delivery</dt><dd>${money(t.delivery)}</dd></div>`}
      <div><dt>Tax (${cfg.taxBps / 100}%)</dt><dd>${money(t.tax)}</dd></div>
      <div class="grand"><dt>Total</dt><dd id="total">${money(t.total)}</dd></div></dl>
    ${(stop || message) && html`<p class="notice" role="alert" style="margin-top:14px">${stop || message}</p>`}
    <button class="btn btn-block" style="margin-top:16px" data-k="place" ${stop || busy ? html`disabled` : ''}>${busy ? 'Placing order…' : html`Place order, ${money(t.total)}`}</button>
    <p class="muted fine" style="margin-top:10px">Nothing is charged online.</p>`);
}

async function submit(e) {
  e.preventDefault();
  if (busy) return;
  const form = e.target, d = Object.fromEntries(new FormData(form));
  busy = true; message = ''; showErrors(form); drawSummary();
  try {
    const { token } = await api('/orders', { method: 'POST', body: {
      ...d, idempotencyKey: key, expectedTotalCents: totals().total,
      items: cart.lines().map((l) => ({ id: l.id, quantity: l.quantity, note: l.note })),
    } });
    bus.removeEventListener('change', onCart);
    cart.clear();
    location.replace(`/order/${token}`);
  } catch (err) {
    busy = false;
    message = err.code === 'validation' ? 'Check the highlighted details, then place the order again.' : err.message;
    if (['price_changed', 'unavailable', 'closed', 'minimum'].includes(err.code)) {
      // Pull the latest prices, availability and fees so the summary matches the kitchen.
      try { [cfg] = await Promise.all([api('/config'), api('/menu').then(setMenu)]); } catch { /* keep the message we have */ }
    }
    drawSummary();
    if (!showErrors(form, err.fields)) $('[role=alert]', box)?.scrollIntoView({ block: 'center' });
  }
}
const onCart = () => { key = newKey(); if (cfg) drawSummary(); }; // a different cart is a different order

try {
  ({ cfg } = await start());
  bus.addEventListener('change', onCart);
  drawSummary();
} catch (e) {
  render(box, html`<p class="notice">${e.message}</p>`);
}
