import { $, api, config, fmtTime, html, money, render } from './ui.js';
import { start } from './cart.js';

const box = $('#order');
const token = location.pathname.split('/').pop();
const STEPS = (t) => [['pending', 'Order received', 'Waiting for the restaurant to accept it'], ['accepted', 'Accepted', 'The kitchen has your order'], ['preparing', 'Preparing', 'Your food is being cooked'],
  t === 'delivery' ? ['ready', 'Ready', 'Packed and waiting for the driver'] : ['ready', 'Ready', 'Come and collect it'],
  t === 'delivery' ? ['completed', 'Delivered', ''] : ['completed', 'Collected', '']];
const HEAD = { pending: 'We have your order', accepted: 'Your order is accepted', preparing: 'Your food is cooking', ready: 'Your order is ready', completed: 'Order complete', cancelled: 'This order was cancelled' };

function whatsapp(o, cfg) {
  if (!cfg.whatsappChat || o.status === 'cancelled') return '';
  const text = [`Urban Plate order ${o.number} (demonstration)`, o.type === 'delivery' ? 'Delivery' : 'Pickup', ...o.items.map((i) => `${i.quantity} x ${i.name}`), `Total ${money(o.totalCents)}`, location.href].join('\n');
  return html`<section class="card"><h2>Message us on WhatsApp</h2><p>Your order is already with the restaurant, so this is optional. It opens WhatsApp with a message filled in. Nothing is sent until you press send there.</p>
    <a class="btn btn-quiet" style="margin-top:14px" target="_blank" rel="noopener noreferrer" href="https://wa.me/${cfg.whatsappChat}?text=${encodeURIComponent(text)}">Open WhatsApp</a></section>`;
}

let last = '';
async function load() {
  const [cfg, o] = await Promise.all([config(), api(`/orders/${encodeURIComponent(token)}`)]);
  const sig = JSON.stringify(o);
  if (sig === last) return o;
  last = sig;
  const at = Object.fromEntries(o.events.map((e) => [e.status, e.at]));
  const steps = o.status === 'cancelled'
    ? [...STEPS(o.type).filter(([s]) => at[s]), ['cancelled', 'Cancelled', o.cancelReason]]
    : STEPS(o.type);
  render(box, html`<div class="order-head"><h1>${HEAD[o.status]}</h1>
      <p>Order <strong id="number">${o.number}</strong>, placed ${fmtTime(o.createdAt, { dateStyle: 'medium', timeStyle: 'short' })}. Keep this page open or bookmark it to follow along.</p></div>
    <div class="two"><div class="stack">
      <section class="card"><h2>Progress</h2><ol class="steps">${steps.map(([s, label, hint]) => html`<li class="${at[s] ? 'done' : ''} ${s === o.status ? 'now' : ''} ${s === 'cancelled' ? 'bad' : ''}" ${s === o.status ? html`aria-current="step"` : ''}><b>${label}</b>${s === o.status && hint && html`<br>${hint}`}${at[s] && html`<time datetime="${at[s]}">${fmtTime(at[s])}</time>`}</li>`)}</ol></section>
      ${whatsapp(o, cfg)}
    </div>
    <div class="stack"><section class="card"><h2>Your order</h2>
      <ul class="mini">${o.items.map((i) => html`<li><span class="n">${i.quantity} ×</span><span>${i.name}${i.note && html`<small>${i.note}</small>`}</span><span class="num">${money(i.unitPriceCents * i.quantity)}</span></li>`)}</ul>
      <dl class="totals"><div><dt>Food</dt><dd>${money(o.subtotalCents)}</dd></div>${o.type === 'delivery' && html`<div><dt>Delivery</dt><dd>${money(o.deliveryCents)}</dd></div>`}<div><dt>Tax</dt><dd>${money(o.taxCents)}</dd></div><div class="grand"><dt>Total</dt><dd>${money(o.totalCents)}</dd></div></dl></section>
      <section class="card"><h2>${o.type === 'delivery' ? 'Delivery' : 'Pickup'}</h2><p>${o.name}</p><p>${o.type === 'delivery' ? `${o.address}, ${o.city}` : '14 Example Street, Old Docks (invented address)'}</p>
      <p class="muted" style="margin-top:8px">Pay by ${o.payment} ${o.type === 'delivery' ? 'at the door' : 'when you collect'}.</p>${o.notes && html`<p style="margin-top:8px;white-space:pre-line">${o.notes}</p>`}</section>
      <a class="btn btn-quiet" href="/menu">Order something else</a></div></div>`);
  return o;
}
try {
  await start();
  let o = await load();
  const tick = async () => {
    if (!document.hidden) try { o = await load(); } catch { /* try again on the next tick */ }
    if (!['completed', 'cancelled'].includes(o.status)) setTimeout(tick, 8000);
  };
  setTimeout(tick, 8000);
} catch (e) {
  render(box, html`<div class="empty"><h1>${e.status === 404 ? 'We could not find that order' : 'Could not load your order'}</h1><p>${e.status === 404 ? 'Check the link from your confirmation page.' : e.message}</p><a class="btn" href="/menu">See the menu</a></div>`);
}
