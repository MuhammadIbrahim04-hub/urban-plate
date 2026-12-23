import { STATUSES } from './orders.js';
import { addDays } from './time.js';

/**
 * Sales = totals of every order that was not cancelled (tax and delivery included).
 * Collected = the part of Sales whose orders reached "completed".
 */
export function buildReport(db, from, to) {
  const range = [from, to];
  const live = "status <> 'cancelled'";
  const t = db.prepare(`SELECT COUNT(*) AS orders,
      COALESCE(SUM(status = 'cancelled'), 0) AS cancelled,
      COALESCE(SUM(CASE WHEN ${live} THEN total_cents END), 0) AS sales,
      COALESCE(SUM(CASE WHEN status = 'completed' THEN total_cents END), 0) AS collected,
      COALESCE(SUM(CASE WHEN status = 'cancelled' THEN total_cents END), 0) AS cancelledValue,
      COALESCE(SUM(CASE WHEN ${live} THEN subtotal_cents END), 0) AS food,
      COALESCE(SUM(CASE WHEN ${live} THEN tax_cents END), 0) AS tax,
      COALESCE(SUM(CASE WHEN ${live} THEN delivery_cents END), 0) AS delivery,
      COALESCE(SUM(is_demo), 0) AS demoOrders
    FROM orders WHERE local_date BETWEEN ? AND ?`).get(...range);
  const counted = t.orders - t.cancelled;

  const byStatus = Object.fromEntries(STATUSES.map((s) => [s, 0]));
  for (const r of db.prepare('SELECT status, COUNT(*) n FROM orders WHERE local_date BETWEEN ? AND ? GROUP BY status').all(...range)) byStatus[r.status] = r.n;

  const byType = { delivery: { orders: 0, sales: 0 }, pickup: { orders: 0, sales: 0 } };
  for (const r of db.prepare(`SELECT type, COUNT(*) orders, SUM(total_cents) sales FROM orders WHERE local_date BETWEEN ? AND ? AND ${live} GROUP BY type`).all(...range))
    byType[r.type] = { orders: r.orders, sales: r.sales };

  const group = (col) => new Map(db.prepare(`SELECT ${col} AS k, COUNT(*) orders, SUM(total_cents) sales FROM orders WHERE local_date BETWEEN ? AND ? AND ${live} GROUP BY ${col}`)
    .all(...range).map((r) => [r.k, r]));
  const fill = (k, m) => ({ key: k, orders: m.get(k)?.orders ?? 0, sales: m.get(k)?.sales ?? 0 });
  let series;
  if (from === to) {
    const m = group('local_hour');
    const hours = [...m.keys()];
    const lo = Math.min(11, ...hours), hi = Math.max(22, ...hours);
    series = Array.from({ length: hi - lo + 1 }, (_, i) => fill(lo + i, m));
  } else {
    const m = group('local_date');
    series = [];
    for (let d = from; d <= to; d = addDays(d, 1)) series.push(fill(d, m));
  }

  const topItems = db.prepare(`SELECT i.name, SUM(i.quantity) AS quantity, SUM(i.quantity * i.unit_price_cents) AS sales
    FROM order_items i JOIN orders o ON o.id = i.order_id
    WHERE o.local_date BETWEEN ? AND ? AND o.${live} GROUP BY i.name ORDER BY quantity DESC, sales DESC, i.name LIMIT 8`).all(...range);

  return { from, to, totals: { ...t, average: counted ? Math.round(t.sales / counted) : 0 }, byStatus, byType, series, topItems };
}

const cell = (v) => {
  let s = String(v);
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`; // stop spreadsheet apps running a cell as a formula
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};
const money = (c) => (c / 100).toFixed(2);

export function reportCsv(db, from, to, currency) {
  const rows = db.prepare('SELECT * FROM orders WHERE local_date BETWEEN ? AND ? ORDER BY created_at').all(from, to);
  const out = [
    ['Urban Plate - DEMONSTRATION DATA (fictional restaurant)', `${from} to ${to}`],
    ['Order', 'Date', 'Created (UTC)', 'Status', 'Type', 'Payment', 'Customer', `Food ${currency}`, `Tax ${currency}`, `Delivery ${currency}`, `Total ${currency}`, 'Source'],
    ...rows.map((o) => [`UP-${1000 + o.id}`, o.local_date, o.created_at, o.status, o.type, o.payment_method, o.customer_name,
      money(o.subtotal_cents), money(o.tax_cents), money(o.delivery_cents), money(o.total_cents), o.is_demo ? 'seeded demo' : 'placed on site']),
  ];
  return out.map((r) => r.map(cell).join(',')).join('\r\n') + '\r\n';
}
