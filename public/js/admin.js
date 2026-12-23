import { $, api, config, fmtTime, html, icon, money, render, showErrors, toast } from './ui.js';
import { reportView } from './admin-reports.js';

const app = $('#app'), sheet = $('#sheet');
const LABEL = { pending: 'Pending', accepted: 'Accepted', preparing: 'Preparing', ready: 'Ready', completed: 'Completed', cancelled: 'Cancelled' };
const VERB = { accepted: 'Accept', preparing: 'Start preparing', ready: 'Mark ready', completed: 'Complete' };
const st = (s) => html`<span class="st st-${s}">${LABEL[s]}</span>`;
const source = (o) => (o.isDemo ? html`<span class="badge">Seeded demo</span>` : html`<span class="badge">Placed on site</span>`);
let user, leave = () => {};

const when = (iso) => {
  const mins = Math.round((Date.now() - new Date(iso)) / 60000);
  return mins < 1 ? 'just now' : mins < 60 ? `${mins} min ago` : fmtTime(iso, { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
};
const toCents = (s) => { const m = /^(\d{1,6})(?:[.,](\d{1,2}))?$/.exec(s.trim()); return m ? Number(m[1]) * 100 + Number((m[2] ?? '').padEnd(2, '0')) : null; };
const fromCents = (c) => (c / 100).toFixed(2);

/** Run an admin request; a lost session always lands on the sign-in form. */
async function call(path, opts) {
  try { return await api(path, opts); } catch (e) {
    if (e.status === 401 && e.code === 'signed_out') { sheet.close(); login('You were signed out. Sign in to continue.'); }
    throw e;
  }
}
const say = (e) => { if (e.code !== 'signed_out') toast(e.message); };

function openSheet(title, body, foot) {
  render(sheet, html`<div class="sheet-head"><h2 id="sheet-title">${title}</h2><button class="close" type="button" data-close data-k="close" aria-label="Close">${icon('x')}</button></div>
    <div class="sheet-body">${body}</div>${foot && html`<div class="sheet-foot">${foot}</div>`}`);
  sheet.onclick = null;
  if (!sheet.open) sheet.showModal();
}

// ---------- sign in ----------
function login(message = '') {
  leave(); leave = () => {};
  user = null;
  render(app, html`<main class="login"><form class="card" novalidate>
    <a class="logo" href="/">Urban Plate</a><h1>Restaurant sign-in</h1>
    <p class="notice" role="alert" ${message ? '' : html`hidden`}>${message}</p>
    <div class="field"><label for="u">Username</label><input id="u" name="username" autocomplete="username" autocapitalize="none" spellcheck="false" required></div>
    <div class="field"><label for="p">Password</label><input id="p" name="password" type="password" autocomplete="current-password" required></div>
    <button class="btn">Sign in</button></form></main>`);
  $('form', app).onsubmit = async (e) => {
    e.preventDefault();
    const btn = $('.btn', app); btn.disabled = true;
    try {
      await api('/admin/login', { method: 'POST', body: Object.fromEntries(new FormData(e.target)) });
      await boot();
    } catch (err) {
      const n = $('.notice', app); n.textContent = err.message; n.hidden = false; btn.disabled = false;
    }
  };
}

// ---------- shell ----------
const VIEWS = { orders: ['Orders', ordersView], menu: ['Menu', menuView], reports: ['Reports', (v) => reportView(v, { call, say, user })], settings: ['Settings', settingsView] };
async function route() {
  if (!user) return;
  leave(); leave = () => {};
  const name = VIEWS[location.hash.slice(1)] ? location.hash.slice(1) : 'orders';
  render(app, html`<header class="bar"><div class="wrap"><a class="logo" href="/">Urban Plate</a><span class="who">${user.username}</span><button class="link" type="button" id="out">Sign out</button></div></header>
    <nav class="tabs" aria-label="Admin">${Object.entries(VIEWS).map(([k, [label]]) => html`<a href="#${k}" ${k === name ? html`aria-current="page"` : ''}>${label}</a>`)}</nav>
    <main class="wrap view" id="view"><p class="muted">Loading…</p></main>`);
  $('#out').onclick = async () => { try { await api('/admin/logout', { method: 'POST' }); login('You are signed out.'); } catch (e) { say(e); } };
  const view = $('#view');
  try { leave = (await VIEWS[name][1](view)) ?? (() => {}); } catch (e) { if (e.code !== 'signed_out') render(view, html`<p class="notice">${e.message}</p>`); }
}
async function boot() { user = await api('/admin/me'); await route(); }
window.addEventListener('hashchange', () => { if (sheet.open) sheet.close(); route(); });

// ---------- orders ----------
async function ordersView(view) {
  const f = { status: 'active', type: '', date: '', q: '', page: 1 };
  let data, seenPending = null, seq = 0;
  render(view, html`<div class="view-head"><h1>Orders</h1></div>
    <div class="chips scroll-x" role="group" aria-label="Order status" id="st"></div>
    <div class="filters"><label class="search"><span class="sr">Search orders</span><input type="search" name="q" placeholder="Name, phone or order number" autocomplete="off"></label>
      <label><span class="sr">Order type</span><select name="type"><option value="">All types</option><option value="delivery">Delivery</option><option value="pickup">Pickup</option></select></label>
      <label><span class="sr">Order date</span><input type="date" name="date"></label></div>
    <div id="list"></div>`);

  const load = async () => {
    const mine = ++seq;
    const d = await call(`/admin/orders?${new URLSearchParams(f)}`);
    if (mine !== seq) return;
    data = d;
    if (seenPending !== null && d.counts.pending > seenPending) toast('New order waiting');
    seenPending = d.counts.pending;
    document.title = `${d.counts.pending ? `(${d.counts.pending}) ` : ''}Orders | Urban Plate (demonstration)`;
    draw();
  };
  const draw = () => {
    const c = data.counts, active = c.pending + c.accepted + c.preparing + c.ready;
    const chips = [['active', 'In progress', active], ...Object.entries(LABEL).map(([k, l]) => [k, l, c[k]]), ['all', 'All', active + c.completed + c.cancelled]];
    render($('#st', view), chips.map(([k, l, n]) => html`<button type="button" data-status="${k}" data-k="${k}" aria-pressed="${k === f.status ? 'true' : 'false'}">${l}<span class="n">${n}</span></button>`));
    render($('#list', view), data.orders.length ? html`<ul class="rows">${data.orders.map((o) => html`<li class="order-row" data-row="${o.id}">
        <div class="c-main"><button class="open" type="button" data-open="${o.id}" data-k="o-${o.id}">${o.number}</button> ${source(o)}</div>
        <div class="c-total">${money(o.totalCents)}</div>
        <div class="c-meta">${o.name}, ${o.itemCount} item${o.itemCount === 1 ? '' : 's'}<br>${o.type === 'delivery' ? 'Delivery' : 'Pickup'}, ${when(o.createdAt)}</div>
        <div class="c-act">${o.next[0] && html`<button class="btn btn-sm" type="button" data-move="${o.id}" data-from="${o.status}" data-to="${o.next[0]}" data-k="a-${o.id}">${VERB[o.next[0]]}</button>`}</div>
        <div class="c-st">${st(o.status)}</div></li>`)}</ul>
      ${data.pages > 1 && html`<div class="pager"><button class="btn btn-quiet btn-sm" type="button" data-page="-1" data-k="prev" ${f.page <= 1 ? html`disabled` : ''}>Previous</button><span class="num">Page ${data.page} of ${data.pages}</span><button class="btn btn-quiet btn-sm" type="button" data-page="1" data-k="next" ${f.page >= data.pages ? html`disabled` : ''}>Next</button></div>`}`
      : html`<div class="card empty"><p>No orders match this view.</p></div>`);
  };
  const move = async (id, from, to, note) => {
    try {
      const o = await call(`/admin/orders/${id}/status`, { method: 'PATCH', body: { from, to, note } });
      toast(`${o.number} is now ${LABEL[to].toLowerCase()}`);
      return o;
    } catch (e) { say(e); if (e.code === 'stale') return call(`/admin/orders/${id}`); if (e.fields) throw e; } finally { load().catch(() => {}); }
  };
  const detail = (o) => {
    openSheet(o.number, html`<div class="detail">
      <div class="actions">${st(o.status)} ${source(o)} <span class="muted">${o.type === 'delivery' ? 'Delivery' : 'Pickup'}</span></div>
      <section><h3>Customer</h3><p>${o.name}</p><p><a href="tel:${o.phone.replace(/[^\d+]/g, '')}">${o.phone}</a></p>${o.email && html`<p>${o.email}</p>`}${o.type === 'delivery' && html`<p>${o.address}, ${o.city}</p>`}<p class="muted">Pays by ${o.payment}</p></section>
      <section><h3>Items</h3><ul class="mini">${o.items.map((i) => html`<li><span class="n">${i.quantity} ×</span><span>${i.name}${i.note && html`<small>${i.note}</small>`}</span><span class="num">${money(i.unitPriceCents * i.quantity)}</span></li>`)}</ul>
        <dl class="totals"><div><dt>Food</dt><dd>${money(o.subtotalCents)}</dd></div>${o.type === 'delivery' && html`<div><dt>Delivery</dt><dd>${money(o.deliveryCents)}</dd></div>`}<div><dt>Tax</dt><dd>${money(o.taxCents)}</dd></div><div class="grand"><dt>Total</dt><dd>${money(o.totalCents)}</dd></div></dl></section>
      ${o.notes && html`<section><h3>Order notes</h3><p style="white-space:pre-line">${o.notes}</p></section>`}
      <section><h3>History</h3><ul class="log">${o.events.map((e) => html`<li>${st(e.status)}<time class="muted">${fmtTime(e.at, { dateStyle: 'medium', timeStyle: 'short' })}</time><small>${e.actor}${e.note && `: ${e.note}`}</small></li>`)}</ul></section>
      ${o.whatsapp && html`<section><h3>WhatsApp notification</h3><p>${WA_STATUS[o.whatsapp.status]}${o.whatsapp.error && `: ${o.whatsapp.error}`}</p></section>`}
    </div>`, o.next.length > 0 && html`<div class="actions" id="acts">${o.next[0] !== 'cancelled' && html`<button class="btn" type="button" data-to="${o.next[0]}" data-k="next">${VERB[o.next[0]]}</button>`}<button class="btn btn-danger" type="button" id="ask-cancel">Cancel order</button></div>
      <form id="cancel" hidden novalidate><div class="field"><label for="reason">Why is it cancelled? <span>(the customer sees this)</span></label><input id="reason" name="note" maxlength="200" autocomplete="off"></div>
      <div class="actions" style="margin-top:12px"><button class="btn btn-danger" type="submit">Confirm cancellation</button><button class="btn btn-quiet" type="button" id="keep">Keep order</button></div></form>`);
    const toggle = (on) => { $('#cancel').hidden = !on; $('#acts').hidden = on; $(on ? '#reason' : '#ask-cancel').focus(); };
    sheet.onclick = async (e) => {
      const b = e.target.closest('button');
      if (b?.id === 'ask-cancel') toggle(true);
      else if (b?.id === 'keep') toggle(false);
      else if (b?.dataset.to) { b.disabled = true; const n = await move(o.id, o.status, b.dataset.to, '').catch(() => null); if (n) detail(n); else b.disabled = false; }
    };
    const form = $('#cancel');
    if (form) form.onsubmit = async (e) => {
      e.preventDefault(); showErrors(form);
      try { const n = await move(o.id, o.status, 'cancelled', $('#reason').value); if (n) detail(n); } catch (err) { showErrors(form, err.fields); }
    };
  };
  const onClick = async (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    try {
      if (b.dataset.status) { f.status = b.dataset.status; f.page = 1; await load(); }
      else if (b.dataset.page) { f.page += Number(b.dataset.page); await load(); scrollTo(0, 0); }
      else if (b.dataset.open) detail(await call(`/admin/orders/${b.dataset.open}`));
      else if (b.dataset.move) { b.disabled = true; await move(b.dataset.move, b.dataset.from, b.dataset.to, ''); }
    } catch (err) { say(err); }
  };
  view.onclick = onClick;
  let t;
  $('.filters', view).oninput = (e) => { f[e.target.name] = e.target.value; f.page = 1; clearTimeout(t); t = setTimeout(() => load().catch(say), 200); };
  await load();
  const poll = setInterval(() => { if (!document.hidden) load().catch(() => {}); }, 8000);
  return () => { clearInterval(poll); clearTimeout(t); seq++; document.title = 'Admin | Urban Plate (demonstration)'; };
}

// ---------- menu ----------
async function menuView(view) {
  let m;
  const load = async () => { m = await api('/menu'); draw(); };
  const draw = () => render(view, html`<div class="view-head"><h1>Menu and prices</h1><div class="actions"><button class="btn btn-sm" type="button" data-new data-k="new" ${m.categories.length ? '' : html`disabled`}>Add dish</button><button class="btn btn-quiet btn-sm" type="button" data-newcat data-k="newcat">Add category</button></div></div>
    <p class="muted" style="margin-bottom:18px">Changes show on the customer menu straight away. Past orders keep the name and price they were placed with.</p>
    ${m.categories.map((c) => { const list = m.items.filter((i) => i.categoryId === c.id); return html`<section class="menu-group"><header><h2>${c.name}</h2><button class="link" type="button" data-cat="${c.id}" data-k="c-${c.id}">Edit category</button></header>
      ${list.length ? html`<ul class="rows">${list.map((i) => html`<li class="item-row"><img src="${i.image ?? '/images/icon.svg'}" alt="" width="52" height="52" loading="lazy">
        <div><span class="nm">${i.name}</span>${i.isDemo && html` <span class="badge">Demo item</span>`}</div><span class="pr">${money(i.priceCents)}</span>
        <div class="ctl"><label class="switch"><input type="checkbox" role="switch" data-avail="${i.id}" data-k="v-${i.id}" aria-label="${i.name} available" ${i.available ? html`checked` : ''}>${i.available ? 'Available' : 'Sold out'}</label><button class="btn btn-quiet btn-sm" type="button" data-edit="${i.id}" data-k="e-${i.id}" aria-label="Edit ${i.name}">Edit</button></div></li>`)}</ul>` : html`<p class="card muted">No dishes yet, so customers do not see this category.</p>`}</section>`; })}`);

  const editItem = (i) => {
    openSheet(i ? `Edit ${i.name}` : 'Add dish', html`<form class="fields detail" id="item-form" novalidate>
      <div class="field"><label for="i-name">Name</label><input id="i-name" name="name" maxlength="80" value="${i?.name}"></div>
      <div class="field"><label for="i-price">Price <span>(for example 12.50)</span></label><input id="i-price" name="priceCents" inputmode="decimal" autocomplete="off" value="${i ? fromCents(i.priceCents) : ''}"></div>
      <div class="field"><label for="i-desc">Description</label><textarea id="i-desc" name="description" maxlength="300">${i?.description}</textarea></div>
      <div class="field"><label for="i-cat">Category</label><select id="i-cat" name="categoryId">${m.categories.map((c) => html`<option value="${c.id}" ${c.id === i?.categoryId ? html`selected` : ''}>${c.name}</option>`)}</select></div>
      <div class="checks">${[['vegetarian', 'Vegetarian'], ['vegan', 'Vegan'], ['spicy', 'Spicy']].map(([t, l]) => html`<label class="check"><input type="checkbox" name="tags" value="${t}" ${i?.tags.includes(t) ? html`checked` : ''}>${l}</label>`)}</div>
      <div class="checks"><label class="check"><input type="checkbox" name="available" ${!i || i.available ? html`checked` : ''}>Available to order</label><label class="check"><input type="checkbox" name="featured" ${i?.featured ? html`checked` : ''}>Show on homepage</label></div>
      <div class="field"><label for="i-img">Picture <span>(JPEG, PNG or WebP, up to 4 MB)</span></label>${i?.image && html`<img class="preview" src="${i.image}" alt="Current picture">`}<input id="i-img" name="image" type="file" accept="image/jpeg,image/png,image/webp"></div>
    </form>`, html`<div class="actions"><button class="btn" type="submit" form="item-form">Save dish</button>${i && html`<button class="btn btn-danger" type="button" id="del">Delete</button>`}</div>`);
    const form = $('#item-form'), save = $('[form=item-form]', sheet);
    let id = i?.id;
    form.onsubmit = async (e) => {
      e.preventDefault(); showErrors(form);
      const d = new FormData(form), price = toCents(d.get('priceCents'));
      if (price === null) return showErrors(form, { priceCents: 'Enter a price like 12.50.' });
      save.disabled = true;
      try {
        const saved = await call(`/admin/items${id ? `/${id}` : ''}`, { method: id ? 'PUT' : 'POST', body: {
          name: d.get('name'), description: d.get('description'), priceCents: price, categoryId: Number(d.get('categoryId')), tags: d.getAll('tags'), available: d.has('available'), featured: d.has('featured') } });
        id = saved.id; // if the picture fails, saving again updates this dish instead of adding another
        const file = d.get('image');
        if (file?.size) {
          if (file.size > 4 * 1024 * 1024) { showErrors(form, { image: 'Choose a picture under 4 MB. The other changes are saved.' }); return void load(); }
          await call(`/admin/items/${id}/image`, { method: 'PUT', raw: file, type: file.type });
        }
        sheet.close(); toast(`${saved.name} saved`); await load();
      } catch (err) { if (!showErrors(form, err.fields)) say(err); } finally { save.disabled = false; }
    };
    sheet.onclick = async (e) => {
      if (e.target.id !== 'del') return;
      if (!e.target.dataset.sure) { e.target.dataset.sure = 1; e.target.textContent = 'Delete for good?'; return; }
      try { await call(`/admin/items/${id}`, { method: 'DELETE' }); sheet.close(); toast(`${i.name} deleted`); await load(); } catch (err) { say(err); }
    };
  };
  const editCat = (c) => {
    openSheet(c ? 'Edit category' : 'Add category', html`<form class="detail" id="cat-form" novalidate><div class="field"><label for="c-name">Name</label><input id="c-name" name="name" maxlength="40" value="${c?.name}"></div></form>`,
      html`<div class="actions"><button class="btn" type="submit" form="cat-form">Save category</button>${c && html`<button class="btn btn-danger" type="button" id="delcat">Delete</button>`}</div>`);
    const form = $('#cat-form');
    form.onsubmit = async (e) => {
      e.preventDefault(); showErrors(form);
      try { await call(`/admin/categories${c ? `/${c.id}` : ''}`, { method: c ? 'PUT' : 'POST', body: { name: $('#c-name').value } }); sheet.close(); toast('Category saved'); await load(); } catch (err) { if (!showErrors(form, err.fields)) say(err); }
    };
    sheet.onclick = async (e) => {
      if (e.target.id !== 'delcat') return;
      try { await call(`/admin/categories/${c.id}`, { method: 'DELETE' }); sheet.close(); toast('Category deleted'); await load(); } catch (err) { say(err); }
    };
  };
  view.onclick = (e) => {
    const b = e.target.closest('button'); if (!b) return;
    if ('new' in b.dataset) editItem(); else if ('newcat' in b.dataset) editCat();
    else if (b.dataset.edit) editItem(m.items.find((i) => i.id === Number(b.dataset.edit)));
    else if (b.dataset.cat) editCat(m.categories.find((c) => c.id === Number(b.dataset.cat)));
  };
  view.onchange = async (e) => {
    const id = e.target.dataset.avail; if (!id) return;
    try { const i = await call(`/admin/items/${id}/availability`, { method: 'PATCH', body: { available: e.target.checked } }); toast(`${i.name} is ${i.available ? 'available' : 'sold out'}`); } catch (err) { say(err); }
    load().catch(() => {});
  };
  await load();
}

// ---------- settings ----------
const WA_STATUS = { attempting: 'Being handed to WhatsApp', accepted: 'Accepted by WhatsApp, delivery not confirmed', sent: 'Sent, confirmed by WhatsApp', delivered: 'Delivered, confirmed by WhatsApp', read: 'Read, confirmed by WhatsApp', failed: 'Failed, nothing was sent' };
async function settingsView(view) {
  let s = await call('/admin/settings');
  const wa = () => {
    const w = s.whatsapp;
    render($('#wa', view), html`<h2>WhatsApp (optional)</h2>
      <p class="notice info">${{ off: 'Automatic messages are off. No order is sent through WhatsApp.', untested: 'Automatic messages are configured but not tested, so no order is sent through WhatsApp yet.', active: 'Automatic messages are on. WhatsApp accepted a test message with these settings.' }[w.api]}</p>
      ${w.api === 'off' && html`<p style="margin-top:12px">To turn them on, set these on the server, restart, then come back to send a test:</p><ul>${w.missing.map((x) => html`<li><code>${x}</code></li>`)}</ul>`}
      ${w.api !== 'off' && html`<button class="btn btn-quiet" type="button" id="wa-test" style="margin-top:14px">Send a test message</button>`}
      ${w.api !== 'off' && !w.webhooks && html`<p class="muted fine" style="margin-top:10px">Webhooks are not set up, so delivery cannot be confirmed here.</p>`}
      <p style="margin-top:14px"><strong>Customer link:</strong> ${w.clickToChat ? 'on. Customers can open WhatsApp with their order filled in and send it themselves.' : html`off. Set <code>WHATSAPP_CHAT_NUMBER</code> to show it.`}</p>
      ${w.recent.length > 0 && html`<h3 style="margin:18px 0 6px">Recent messages</h3><ul class="log">${w.recent.map((r) => html`<li><span>${r.kind === 'test' ? 'Test' : `UP-${1000 + r.orderId}`}</span><span>${WA_STATUS[r.status]}</span>${r.error && html`<small>${r.error}</small>`}</li>`)}</ul>`}`);
  };
  render(view, html`<div class="view-head"><h1>Settings</h1></div><div class="settings">
    <section class="card"><h2>Ordering</h2><form id="set" novalidate>
      <label class="switch"><input type="checkbox" role="switch" name="acceptingOrders" ${s.acceptingOrders ? html`checked` : ''}>Accept new orders</label>
      <div class="field"><label for="s-fee">Delivery fee</label><input id="s-fee" name="deliveryFeeCents" inputmode="decimal" value="${fromCents(s.deliveryFeeCents)}"></div>
      <div class="field"><label for="s-min">Smallest delivery order <span>(food only)</span></label><input id="s-min" name="minDeliveryCents" inputmode="decimal" value="${fromCents(s.minDeliveryCents)}"></div>
      <div class="field"><label for="s-tax">Tax rate, percent</label><input id="s-tax" name="taxBps" inputmode="decimal" value="${s.taxBps / 100}"></div>
      <button class="btn">Save ordering settings</button></form></section>
    <section class="card" id="wa"></section>
    <section class="card"><h2>Change password</h2><form id="pw" novalidate>
      <input type="text" name="username" autocomplete="username" value="${user.username}" hidden>
      <div class="field"><label for="p-old">Current password</label><input id="p-old" type="password" name="currentPassword" autocomplete="current-password"></div>
      <div class="field"><label for="p-new">New password <span>(12 characters or more)</span></label><input id="p-new" type="password" name="newPassword" autocomplete="new-password"></div>
      <button class="btn">Change password</button></form></section></div>`);
  wa();
  view.onclick = async (e) => {
    if (e.target.id !== 'wa-test') return;
    e.target.disabled = true;
    try { const r = await call('/admin/whatsapp/test', { method: 'POST' }); s.whatsapp = r.whatsapp; toast(r.result.status === 'accepted' ? 'WhatsApp accepted the test. Check the phone to confirm it arrived.' : 'The test failed. Nothing was sent.'); } catch (err) { say(err); }
    wa();
  };
  $('#set', view).onsubmit = async (e) => {
    e.preventDefault(); const form = e.target, d = new FormData(form); showErrors(form);
    const body = { acceptingOrders: d.has('acceptingOrders') }, bad = {};
    for (const k of ['deliveryFeeCents', 'minDeliveryCents', 'taxBps']) { body[k] = toCents(d.get(k)); if (body[k] === null) bad[k] = 'Enter a number with up to two decimals.'; }
    if (Object.keys(bad).length) return showErrors(form, bad);
    try { s = await call('/admin/settings', { method: 'PUT', body }); toast('Settings saved'); } catch (err) { if (!showErrors(form, err.fields)) say(err); }
  };
  $('#pw', view).onsubmit = async (e) => {
    e.preventDefault(); const form = e.target; showErrors(form);
    try { await call('/admin/password', { method: 'POST', body: Object.fromEntries(new FormData(form)) }); form.reset(); toast('Password changed. Other devices are signed out.'); } catch (err) { if (!showErrors(form, err.fields)) say(err); }
  };
}

await config().catch((e) => render(app, html`<p class="wrap notice">${e.message}</p>`));
boot().catch((e) => (e.status === 401 ? login() : render(app, html`<p class="wrap notice">${e.message}</p>`)));
