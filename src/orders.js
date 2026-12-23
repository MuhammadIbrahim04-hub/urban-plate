import { randomBytes } from 'node:crypto';
import { tx, getSettings } from './db.js';
import { Checker, HttpError, EMAIL, PHONE } from './validate.js';
import { localParts } from './time.js';

export const STATUSES = ['pending', 'accepted', 'preparing', 'ready', 'completed', 'cancelled'];
export const TRANSITIONS = {
  pending: ['accepted', 'cancelled'],
  accepted: ['preparing', 'cancelled'],
  preparing: ['ready', 'cancelled'],
  ready: ['completed', 'cancelled'],
  completed: [],
  cancelled: [],
};
export const orderNumber = (id) => `UP-${1000 + id}`;

export function computeTotals(lines, type, s) {
  const subtotal = lines.reduce((n, l) => n + l.unitPriceCents * l.quantity, 0);
  const tax = Math.round((subtotal * s.taxBps) / 10000);
  const delivery = type === 'delivery' ? s.deliveryFeeCents : 0;
  return { subtotalCents: subtotal, taxCents: tax, deliveryCents: delivery, totalCents: subtotal + tax + delivery };
}

/** Low-level insert shared by checkout and the demo seeder. Call inside a transaction. */
export function insertOrder(db, o, timezone) {
  const at = o.createdAt ?? new Date();
  const { date, hour } = localParts(at, timezone);
  const iso = at.toISOString();
  const token = randomBytes(18).toString('base64url');
  const { lastInsertRowid } = db.prepare(`
    INSERT INTO orders (public_token, idempotency_key, type, customer_name, customer_phone, customer_email, address, city, notes,
      payment_method, subtotal_cents, tax_cents, delivery_cents, total_cents, is_demo, created_at, local_date, local_hour, updated_at)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(
    token, o.idempotencyKey ?? null, o.type, o.name, o.phone, o.email, o.address, o.city, o.notes, o.payment,
    o.totals.subtotalCents, o.totals.taxCents, o.totals.deliveryCents, o.totals.totalCents, o.isDemo ? 1 : 0, iso, date, hour, iso);
  const id = Number(lastInsertRowid);
  const ins = db.prepare('INSERT INTO order_items (order_id, item_id, name, unit_price_cents, quantity, note) VALUES (?,?,?,?,?,?)');
  for (const l of o.lines) ins.run(id, l.itemId, l.name, l.unitPriceCents, l.quantity, l.note ?? '');
  addEvent(db, id, 'pending', o.isDemo ? 'demo seed' : 'customer', '', iso);
  return { id, token };
}

export const addEvent = (db, id, status, actor, note, iso) =>
  db.prepare('INSERT INTO order_events (order_id, status, note, actor, created_at) VALUES (?,?,?,?,?)').run(id, status, note, actor, iso);

export function placeOrder(db, body, timezone) {
  const c = new Checker(body);
  const type = c.oneOf('type', ['delivery', 'pickup'], 'Choose delivery or pickup.');
  const name = c.text('name', { label: 'Your name', min: 2, max: 80, pattern: /\p{L}/u, message: 'Enter a name that contains letters.' });
  const phone = c.text('phone', { label: 'A phone number', min: 1, max: 24, pattern: PHONE, message: 'Enter a phone number with 7 to 15 digits.' });
  const email = c.text('email', { label: 'Email', max: 120, pattern: EMAIL, message: 'Enter an email like name@example.com, or leave it blank.' });
  const address = type === 'delivery' ? c.text('address', { label: 'A street address', min: 5, max: 160 }) : '';
  const city = type === 'delivery' ? c.text('city', { label: 'A city or area', min: 2, max: 80 }) : '';
  const notes = c.text('notes', { label: 'Order notes', max: 300, multiline: true });
  const payment = c.oneOf('payment', ['cash', 'card'], 'Choose how you will pay.');
  const key = body.idempotencyKey;
  if (typeof key !== 'string' || !/^[A-Za-z0-9-]{16,64}$/.test(key)) c.fail('idempotencyKey', 'Missing or invalid checkout key. Reload the page.');

  const cart = Array.isArray(body.items) ? body.items : [];
  if (!cart.length) c.fail('items', 'Your cart is empty.');
  if (cart.length > 40) c.fail('items', 'An order can have at most 40 lines.');
  const lines = cart.slice(0, 40).map((l) => {
    if (!l || !Number.isSafeInteger(l.id) || !Number.isInteger(l.quantity) || l.quantity < 1 || l.quantity > 20) {
      c.fail('items', 'Each item needs a quantity from 1 to 20.');
      return null;
    }
    if (l.note !== undefined && (typeof l.note !== 'string' || l.note.length > 140)) c.fail('items', 'Item notes must be 140 characters or fewer.');
    return { itemId: l.id, quantity: l.quantity, note: String(l.note ?? '').replace(/[\u0000-\u001F\u007F]/g, ' ').trim() };
  });
  c.done();

  return tx(db, () => {
    // A retry of the same submission (double tap, dropped connection) returns the original order.
    const dup = db.prepare('SELECT id, public_token AS token FROM orders WHERE idempotency_key = ?').get(key);
    if (dup) return { ...dup, duplicate: true };

    const settings = getSettings(db);
    if (!settings.acceptingOrders) throw new HttpError(409, 'The kitchen is not taking orders right now. Your cart is saved.', { code: 'closed' });

    const find = db.prepare('SELECT name, price_cents, is_available FROM menu_items WHERE id = ?');
    const gone = [];
    for (const l of lines) {
      const m = find.get(l.itemId);
      if (!m || !m.is_available) gone.push({ id: l.itemId, name: m?.name ?? 'An item no longer on the menu' });
      else { l.name = m.name; l.unitPriceCents = m.price_cents; }
    }
    if (gone.length) throw new HttpError(409, `No longer available: ${gone.map((x) => x.name).join(', ')}. Remove it to continue.`, { code: 'unavailable', items: gone });

    const totals = computeTotals(lines, type, settings);
    if (type === 'delivery' && totals.subtotalCents < settings.minDeliveryCents)
      throw new HttpError(422, 'Your food total is below the delivery minimum.', { code: 'minimum', fields: { items: 'Below the delivery minimum. Add more items or choose pickup.' } });
    // The customer must have seen the price they are about to be charged.
    if (body.expectedTotalCents !== totals.totalCents)
      throw new HttpError(409, 'Prices changed since you opened checkout. Review the new total and place the order again.', { code: 'price_changed', totals });

    return insertOrder(db, { idempotencyKey: key, type, name, phone, email, address, city, notes, payment, lines, totals }, timezone);
  });
}

const itemsOf = (db, id) => db.prepare('SELECT item_id AS itemId, name, unit_price_cents AS unitPriceCents, quantity, note FROM order_items WHERE order_id = ? ORDER BY id').all(id);
const eventsOf = (db, id) => db.prepare('SELECT status, note, actor, created_at AS at FROM order_events WHERE order_id = ? ORDER BY id').all(id);

const summary = (o) => ({
  id: o.id, number: orderNumber(o.id), type: o.type, status: o.status, name: o.customer_name, phone: o.customer_phone,
  totalCents: o.total_cents, payment: o.payment_method, isDemo: !!o.is_demo, createdAt: o.created_at, updatedAt: o.updated_at,
  next: TRANSITIONS[o.status],
});

export function getOrder(db, id) {
  const o = db.prepare('SELECT * FROM orders WHERE id = ?').get(id);
  if (!o) throw new HttpError(404, 'Order not found.');
  return {
    ...summary(o), email: o.customer_email, address: o.address, city: o.city, notes: o.notes,
    subtotalCents: o.subtotal_cents, taxCents: o.tax_cents, deliveryCents: o.delivery_cents,
    items: itemsOf(db, id), events: eventsOf(db, id),
    whatsapp: db.prepare("SELECT status, error, updated_at AS at FROM whatsapp_messages WHERE order_id = ? ORDER BY id DESC LIMIT 1").get(id) ?? null,
  };
}

/** What the customer's confirmation link reveals: no phone, email or staff names. */
export function getPublicOrder(db, token) {
  const row = db.prepare('SELECT id FROM orders WHERE public_token = ?').get(token);
  if (!row) throw new HttpError(404, 'We could not find that order.');
  const o = getOrder(db, row.id);
  return {
    number: o.number, type: o.type, status: o.status, name: o.name, address: o.address, city: o.city, notes: o.notes, payment: o.payment,
    subtotalCents: o.subtotalCents, taxCents: o.taxCents, deliveryCents: o.deliveryCents, totalCents: o.totalCents,
    isDemo: o.isDemo, createdAt: o.createdAt,
    items: o.items.map(({ itemId, ...i }) => i), events: o.events.map(({ status, at }) => ({ status, at })),
    cancelReason: o.status === 'cancelled' ? o.events.at(-1).note : '',
  };
}

export function listOrders(db, { status, type, date, q, page = 1, pageSize = 20 }) {
  const where = [], args = [];
  if (status === 'active') where.push("status IN ('pending','accepted','preparing','ready')");
  else if (STATUSES.includes(status)) { where.push('status = ?'); args.push(status); }
  if (type === 'delivery' || type === 'pickup') { where.push('type = ?'); args.push(type); }
  if (date) { where.push('local_date = ?'); args.push(date); }
  if (q) {
    const like = `%${q.replace(/[\\%_]/g, '\\$&')}%`;
    where.push("(customer_name LIKE ? ESCAPE '\\' OR customer_phone LIKE ? ESCAPE '\\' OR ('UP-' || (1000 + id)) LIKE ? ESCAPE '\\')");
    args.push(like, like, like);
  }
  const w = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const total = db.prepare(`SELECT COUNT(*) n FROM orders ${w}`).get(...args).n;
  const rows = db.prepare(`SELECT *, (SELECT SUM(quantity) FROM order_items WHERE order_id = orders.id) AS item_count FROM orders ${w}
    ORDER BY created_at DESC, id DESC LIMIT ? OFFSET ?`).all(...args, pageSize, (page - 1) * pageSize);
  const counts = Object.fromEntries(STATUSES.map((s) => [s, 0]));
  for (const r of db.prepare('SELECT status, COUNT(*) n FROM orders GROUP BY status').all()) counts[r.status] = r.n;
  return { orders: rows.map((o) => ({ ...summary(o), itemCount: o.item_count })), total, page, pages: Math.max(1, Math.ceil(total / pageSize)), counts };
}

export function changeStatus(db, id, body, actor) {
  const c = new Checker(body);
  const from = c.oneOf('from', STATUSES, 'Current status is missing.');
  const to = c.oneOf('to', STATUSES, 'Choose a valid status.');
  const note = c.text('note', { label: 'A reason', min: to === 'cancelled' ? 3 : 0, max: 200 });
  c.done();
  tx(db, () => {
    const o = db.prepare('SELECT status FROM orders WHERE id = ?').get(id);
    if (!o) throw new HttpError(404, 'Order not found.');
    if (o.status !== from) throw new HttpError(409, `This order is already ${o.status}. The latest version is shown.`, { code: 'stale' });
    if (!TRANSITIONS[from].includes(to)) throw new HttpError(422, `An order that is ${from} cannot move to ${to}.`, { code: 'transition' });
    const iso = new Date().toISOString();
    db.prepare('UPDATE orders SET status = ?, updated_at = ? WHERE id = ?').run(to, iso, id);
    addEvent(db, id, to, actor, note, iso);
  });
  return getOrder(db, id);
}
