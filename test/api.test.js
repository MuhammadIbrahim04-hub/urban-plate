import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { createServer } from 'node:http';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { loadConfig } from '../src/config.js';
import { openDb } from '../src/db.js';
import { createApp } from '../src/app.js';
import { ensureAdmin } from '../src/auth.js';
import { seedDemo } from '../src/seed.js';
import { localParts, weekStart, addDays } from '../src/time.js';

const PASSWORD = 'test-password-123';
const quiet = { error() {}, log() {} };
const dirs = [], servers = [];
after(() => { servers.forEach((s) => { s.closeAllConnections(); s.close(); }); dirs.forEach((d) => rmSync(d, { recursive: true, force: true })); });

const listen = (handler) => new Promise((ok) => { const s = createServer(handler).listen(0, '127.0.0.1', () => { servers.push(s); ok(`http://127.0.0.1:${s.address().port}`); }); });
async function boot(env = {}) {
  const dir = mkdtempSync(path.join(tmpdir(), 'up-test-')); dirs.push(dir);
  const config = loadConfig({ DATA_DIR: dir, ADMIN_PASSWORD: PASSWORD, RESTAURANT_TZ: 'America/New_York', ...env });
  const db = openDb(path.join(dir, 'urban-plate.db'));
  seedDemo(db, config.timezone);
  await ensureAdmin(db, config);
  const base = await listen(createApp({ db, config, log: quiet }));
  const call = async (method, url, body, headers = {}) => {
    const r = await fetch(base + url, { method, headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), ...headers }, body: body ? JSON.stringify(body) : undefined });
    const text = await r.text();
    let json; try { json = JSON.parse(text); } catch { /* not JSON */ }
    return { status: r.status, body: json, text, headers: r.headers };
  };
  const login = await call('POST', '/api/admin/login', { username: 'admin', password: PASSWORD });
  const cookie = login.headers.get('set-cookie');
  const admin = (method, url, body) => call(method, `/api/admin${url}`, body, { Cookie: cookie.split(';')[0] });
  const items = (await call('GET', '/api/menu')).body.items;
  const find = (n) => items.find((i) => i.name === n);
  let n = 0;
  const order = (over = {}) => ({ type: 'pickup', name: 'Test Person', phone: '+1 202-555-0123', email: '', payment: 'cash', notes: '', idempotencyKey: `test-key-${String(++n).padStart(12, '0')}`,
    items: [{ id: find('Margherita').id, quantity: 2 }], expectedTotalCents: 2592, ...over });
  return { db, dir, base, call, admin, cookie, find, order, config };
}
let s;
before(async () => { s = await boot(); });

test('seed: exactly 50 demo orders, all statuses, synthetic contacts, consistent totals', () => {
  const rows = s.db.prepare('SELECT * FROM orders').all();
  assert.equal(rows.length, 50);
  assert.equal(new Set(rows.map((r) => r.status)).size, 6);
  for (const r of rows) {
    assert.equal(r.is_demo, 1);
    assert.match(r.customer_phone, /^\+1 202-555-01\d\d$/);
    assert.ok(!r.customer_email || r.customer_email.endsWith('@example.com'));
    assert.ok(new Date(r.created_at) <= new Date() && r.updated_at >= r.created_at);
    const food = s.db.prepare('SELECT SUM(quantity * unit_price_cents) n FROM order_items WHERE order_id = ?').get(r.id).n;
    assert.equal(r.subtotal_cents, food);
    assert.equal(r.total_cents, food + r.tax_cents + r.delivery_cents);
    assert.equal(s.db.prepare('SELECT status FROM order_events WHERE order_id = ? ORDER BY id DESC').get(r.id).status, r.status);
  }
  assert.equal(seedDemo(s.db, 'UTC'), null, 'a second seed does nothing');
});

test('checkout: delivery totals are computed by the server and stored', async () => {
  const r = await s.call('POST', '/api/orders', s.order({ type: 'delivery', address: '1 Example Street', city: 'Demo', expectedTotalCents: 2991, items: [{ id: s.find('Margherita').id, quantity: 2, note: 'No basil' }] }));
  assert.equal(r.status, 201);
  const o = (await s.call('GET', `/api/orders/${r.body.token}`)).body;
  assert.deepEqual([o.subtotalCents, o.taxCents, o.deliveryCents, o.totalCents], [2400, 192, 399, 2991]);
  assert.equal(o.status, 'pending'); assert.equal(o.isDemo, false); assert.equal(o.items[0].note, 'No basil');
  assert.ok(!('phone' in o) && !('email' in o), 'public view leaves out contact details');
});

test('checkout: validation reports every bad field', async () => {
  const r = await s.call('POST', '/api/orders', s.order({ type: 'delivery', name: '1', phone: 'abc', email: 'nope', payment: 'bitcoin', address: '', city: '' }));
  assert.equal(r.status, 422);
  assert.deepEqual(Object.keys(r.body.fields).sort(), ['address', 'city', 'email', 'name', 'payment', 'phone']);
  for (const items of [[], [{ id: 1, quantity: 0 }], [{ id: 1, quantity: 21 }], [{ id: 1, quantity: 1.5 }], [{ id: '1', quantity: 1 }], [null], 'x'])
    assert.equal((await s.call('POST', '/api/orders', s.order({ items }))).status, 422);
  assert.equal((await fetch(`${s.base}/api/orders`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{bad' })).status, 400);
});

test('checkout: rejects tampered totals, sold-out dishes, small deliveries and a closed kitchen', async () => {
  assert.equal((await s.call('POST', '/api/orders', s.order({ expectedTotalCents: 1 }))).body.code, 'price_changed');
  const small = { id: s.find('Skin-On Fries').id, quantity: 1 };
  assert.equal((await s.call('POST', '/api/orders', s.order({ type: 'delivery', address: '1 Example St', city: 'Demo', items: [small], expectedTotalCents: 939 }))).body.code, 'minimum');
  await s.admin('PATCH', `/items/${s.find('Margherita').id}/availability`, { available: false });
  assert.equal((await s.call('POST', '/api/orders', s.order())).body.code, 'unavailable');
  await s.admin('PATCH', `/items/${s.find('Margherita').id}/availability`, { available: true });
  const base = { acceptingOrders: true, deliveryFeeCents: 399, minDeliveryCents: 1500, taxBps: 800 };
  assert.equal((await s.admin('PUT', '/settings', { ...base, acceptingOrders: false })).status, 200);
  assert.equal((await s.call('POST', '/api/orders', s.order())).body.code, 'closed');
  assert.equal((await s.admin('PUT', '/settings', base)).status, 200);
});

test('checkout: submitting twice creates one order', async () => {
  const body = s.order();
  const [a, b] = await Promise.all([s.call('POST', '/api/orders', body), s.call('POST', '/api/orders', body)]);
  assert.deepEqual([a.status, b.status].sort(), [200, 201]);
  assert.equal(a.body.token, b.body.token);
});

test('admin: every admin route needs a session; cookie is locked down', async () => {
  for (const [m, u] of [['GET', '/me'], ['GET', '/orders'], ['GET', '/orders/1'], ['PATCH', '/orders/1/status'], ['POST', '/items'], ['PUT', '/items/1'], ['PUT', '/items/1/image'], ['DELETE', '/items/1'], ['POST', '/categories'], ['GET', '/reports?period=daily'], ['GET', '/reports.csv?period=daily'], ['GET', '/settings'], ['PUT', '/settings'], ['POST', '/password'], ['POST', '/whatsapp/test']]) {
    assert.equal((await s.call(m, `/api/admin${u}`)).status, 401, `${m} ${u}`);
    assert.equal((await s.call(m, `/api/admin${u}`, null, { Cookie: 'up_admin=aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa' })).status, 401);
  }
  assert.match(s.cookie, /HttpOnly/); assert.match(s.cookie, /SameSite=Strict/);
  const u = s.db.prepare('SELECT password_hash h FROM admin_users').get();
  assert.ok(!u.h.includes(PASSWORD));
  assert.ok(!s.cookie.includes(s.db.prepare('SELECT token_hash h FROM admin_sessions').get().h), 'only a hash of the session is stored');
});

test('admin: cross-site writes are refused', async () => {
  const h = { Cookie: s.cookie.split(';')[0] };
  assert.equal((await s.call('DELETE', '/api/admin/items/1', null, { ...h, Origin: 'https://evil.example' })).status, 403);
  assert.equal((await s.call('DELETE', '/api/admin/items/1', null, { ...h, 'Sec-Fetch-Site': 'cross-site' })).status, 403);
});

test('orders: full status flow, illegal jumps, stale screens and cancellation reasons', async () => {
  const { token } = (await s.call('POST', '/api/orders', s.order())).body;
  const id = s.db.prepare('SELECT id FROM orders WHERE public_token = ?').get(token).id;
  const move = (from, to, note) => s.admin('PATCH', `/orders/${id}/status`, { from, to, note });
  assert.equal((await move('pending', 'completed')).body.code, 'transition');
  let from = 'pending';
  for (const to of ['accepted', 'preparing', 'ready', 'completed']) {
    const r = await move(from, to);
    assert.equal(r.status, 200); assert.equal(r.body.status, to);
    assert.equal((await s.call('GET', `/api/orders/${token}`)).body.status, to, 'customer page follows');
    if (to === 'accepted') assert.equal((await move('pending', 'accepted')).body.code, 'stale');
    from = to;
  }
  assert.equal((await move('completed', 'cancelled', 'too late')).status, 422);
  const c = (await s.call('POST', '/api/orders', s.order())).body.token;
  const cid = s.db.prepare('SELECT id FROM orders WHERE public_token = ?').get(c).id;
  assert.equal((await s.admin('PATCH', `/orders/${cid}/status`, { from: 'pending', to: 'cancelled' })).status, 422, 'reason needed');
  assert.equal((await s.admin('PATCH', `/orders/${cid}/status`, { from: 'pending', to: 'cancelled', note: 'Out of dough' })).status, 200);
  assert.equal((await s.call('GET', `/api/orders/${c}`)).body.cancelReason, 'Out of dough');
});

test('orders: search, filters and paging', async () => {
  const all = (await s.admin('GET', '/orders?status=all')).body;
  assert.equal(all.orders.length, 20); assert.ok(all.pages >= 3);
  const one = (await s.admin('GET', '/orders?status=all&q=UP-1007')).body.orders;
  assert.deepEqual(one.map((o) => o.number), ['UP-1007']);
  assert.equal((await s.admin('GET', '/orders?status=all&q=%25')).body.total, 0, 'wildcards are literal');
  assert.ok((await s.admin('GET', '/orders?status=cancelled')).body.orders.every((o) => o.status === 'cancelled'));
  assert.equal((await s.admin('GET', '/orders?date=2026-02-31')).status, 400);
});

test('menu: create, reprice, picture, delete; past orders keep their price', async () => {
  const cat = s.find('Margherita').categoryId;
  const base = { name: 'Test <b>Pie</b>', description: 'x', priceCents: 1000, categoryId: cat, available: true, featured: false, tags: ['vegan', 'bogus'] };
  assert.equal((await s.admin('POST', '/items', { ...base, priceCents: -5, name: '', categoryId: 999 })).status, 422);
  const it = (await s.admin('POST', '/items', base)).body;
  assert.deepEqual(it.tags, ['vegan']);
  const { token } = (await s.call('POST', '/api/orders', s.order({ items: [{ id: it.id, quantity: 1 }], expectedTotalCents: 1080 }))).body;
  assert.equal((await s.admin('PUT', `/items/${it.id}`, { ...base, priceCents: 1500 })).body.priceCents, 1500);
  assert.equal((await s.call('POST', '/api/orders', s.order({ items: [{ id: it.id, quantity: 1 }], expectedTotalCents: 1080 }))).body.code, 'price_changed');
  const put = (type, body) => fetch(`${s.base}/api/admin/items/${it.id}/image`, { method: 'PUT', headers: { Cookie: s.cookie.split(';')[0], 'Content-Type': type }, body });
  assert.equal((await put('image/png', '<svg onload=alert(1)>not an image')).status, 422);
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
  const img = await (await put('image/png', png)).json();
  assert.match(img.image, /^\/uploads\/[a-f0-9]+\.png$/);
  assert.equal((await fetch(s.base + img.image)).headers.get('content-type'), 'image/png');
  assert.equal((await s.admin('DELETE', `/categories/${cat}`)).status, 409, 'category in use');
  assert.equal((await s.admin('DELETE', `/items/${it.id}`)).status, 200);
  assert.equal((await fetch(s.base + img.image)).status, 404);
  const o = (await s.call('GET', `/api/orders/${token}`)).body;
  assert.equal(o.items[0].unitPriceCents, 1000); assert.equal(o.items[0].name, base.name);
});

test('reports: daily and weekly figures equal the orders behind them', async () => {
  const today = localParts(new Date(), s.config.timezone).date;
  for (const [period, date] of [['daily', today], ['daily', addDays(today, -4)], ['weekly', today], ['weekly', addDays(today, -7)]]) {
    const r = (await s.admin('GET', `/reports?period=${period}&date=${date}`)).body;
    const [from, to] = period === 'daily' ? [date, date] : [weekStart(date), addDays(weekStart(date), 6)];
    assert.deepEqual([r.from, r.to], [from, to]);
    const rows = s.db.prepare('SELECT * FROM orders').all().filter((o) => { const d = localParts(new Date(o.created_at), s.config.timezone).date; return d >= from && d <= to; });
    const live = rows.filter((o) => o.status !== 'cancelled'), sum = (a) => a.reduce((n, o) => n + o.total_cents, 0);
    assert.equal(r.totals.orders, rows.length); assert.equal(r.totals.sales, sum(live));
    assert.equal(r.totals.collected, sum(live.filter((o) => o.status === 'completed')));
    assert.equal(r.series.reduce((n, x) => n + x.sales, 0), sum(live));
    assert.equal(r.byType.delivery.sales + r.byType.pickup.sales, sum(live));
    assert.equal(r.totals.food + r.totals.tax + r.totals.delivery, sum(live));
    if (period === 'weekly') assert.equal(r.series.length, 7);
  }
  const csv = await s.admin('GET', `/reports.csv?period=weekly&date=${today}`);
  assert.match(csv.text, /^Urban Plate - DEMONSTRATION DATA/);
  assert.equal((await s.admin('GET', '/reports?period=monthly')).status, 400);
});

test('whatsapp: off by default, and nothing is claimed', async () => {
  assert.equal((await s.call('GET', '/api/config')).body.whatsappChat, null);
  assert.equal((await s.admin('GET', '/settings')).body.whatsapp.api, 'off');
  assert.equal((await s.admin('POST', '/whatsapp/test')).status, 409);
  assert.equal(s.db.prepare('SELECT COUNT(*) n FROM whatsapp_messages').get().n, 0);
});

test('whatsapp: sends orders only after a successful test; status comes from Meta (mock API)', async () => {
  const seen = []; let fail = true;
  const api = await listen((req, res) => {
    let b = ''; req.on('data', (c) => (b += c)).on('end', () => {
      seen.push({ url: req.url, auth: req.headers.authorization, body: JSON.parse(b) });
      res.writeHead(fail ? 401 : 200, { 'Content-Type': 'application/json' }).end(JSON.stringify(fail ? { error: { message: 'Bad token secret-token' } } : { messages: [{ id: `wamid.${seen.length}` }] }));
    });
  });
  const w = await boot({ WHATSAPP_API_BASE: api, WHATSAPP_PHONE_NUMBER_ID: '111', WHATSAPP_ACCESS_TOKEN: 'secret-token', WHATSAPP_NOTIFY_TO: '+1 202 555 0100', WHATSAPP_TEMPLATE_NAME: 'new_order', WHATSAPP_APP_SECRET: 'app-secret', WHATSAPP_WEBHOOK_VERIFY_TOKEN: 'v' });
  const status = async () => (await w.admin('GET', '/settings')).body.whatsapp;
  assert.equal((await status()).api, 'untested');
  await w.call('POST', '/api/orders', w.order());
  assert.equal(seen.length, 0, 'configured but untested: no message');
  const bad = (await w.admin('POST', '/whatsapp/test')).body;
  assert.equal(bad.result.status, 'failed'); assert.equal(bad.whatsapp.api, 'untested');
  assert.ok(!JSON.stringify(bad).includes('secret-token'));
  fail = false;
  assert.equal((await w.admin('POST', '/whatsapp/test')).body.whatsapp.api, 'active');
  assert.equal((await w.call('POST', '/api/orders', w.order())).status, 201);
  for (let i = 0; i < 50 && w.db.prepare("SELECT status FROM whatsapp_messages WHERE kind = 'order'").get()?.status !== 'accepted'; i++) await new Promise((r) => setTimeout(r, 20));
  const row = w.db.prepare("SELECT * FROM whatsapp_messages WHERE kind = 'order'").get();
  assert.equal(row.status, 'accepted', 'accepted, not "delivered"');
  assert.equal(seen.at(-1).body.to, '12025550100');
  assert.ok(!JSON.stringify(seen.at(-1).body).includes('Test Person'), 'no customer details leave the server');
  const hook = (st, secret) => { const b = JSON.stringify({ entry: [{ changes: [{ value: { statuses: [{ id: row.provider_id, status: st }] } }] }] }); return fetch(`${w.base}/webhooks/whatsapp`, { method: 'POST', body: b, headers: { 'x-hub-signature-256': `sha256=${createHmac('sha256', secret).update(b).digest('hex')}` } }); };
  const now = () => w.db.prepare('SELECT status FROM whatsapp_messages WHERE id = ?').get(row.id).status;
  assert.equal((await hook('delivered', 'wrong')).status, 403); assert.equal(now(), 'accepted');
  assert.equal((await hook('delivered', 'app-secret')).status, 200); assert.equal(now(), 'delivered');
  await hook('sent', 'app-secret'); assert.equal(now(), 'delivered', 'late receipts do not go backwards');
  fail = true;
  assert.equal((await w.call('POST', '/api/orders', w.order())).status, 201, 'a WhatsApp outage never blocks an order');
});

test('security headers, unknown pages and unknown orders', async () => {
  const home = await s.call('GET', '/');
  assert.match(home.headers.get('content-security-policy'), /default-src 'self'/);
  assert.match(home.text, /Demonstration/);
  assert.equal((await s.call('GET', '/nope')).status, 404);
  assert.equal((await s.call('GET', '/api/orders/nope')).status, 404);
  assert.equal((await s.call('GET', '/%2e%2e/package.json')).status, 404);
});

test('admin: password change signs out other sessions; repeated bad logins are blocked', async () => {
  const p = await boot();
  assert.equal((await p.admin('POST', '/password', { currentPassword: PASSWORD, newPassword: 'short' })).status, 422);
  assert.equal((await p.admin('POST', '/password', { currentPassword: 'wrong', newPassword: 'another-password-1' })).status, 422);
  assert.equal((await p.admin('POST', '/password', { currentPassword: PASSWORD, newPassword: 'another-password-1' })).status, 200);
  assert.equal((await p.admin('GET', '/me')).status, 401);
  const codes = [];
  for (let i = 0; i < 12; i++) codes.push((await p.call('POST', '/api/admin/login', { username: 'admin', password: 'guess' })).status);
  assert.equal(codes[0], 401); assert.equal(codes.at(-1), 429);
});
