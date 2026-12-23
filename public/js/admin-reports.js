import { $, fmtDay, html, money, render } from './ui.js';

const hour = (h) => `${String(h).padStart(2, '0')}:00`;
const shift = (day, n) => { const d = new Date(`${day}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const LABEL = { pending: 'Pending', accepted: 'Accepted', preparing: 'Preparing', ready: 'Ready', completed: 'Completed', cancelled: 'Cancelled' };

/** Round the axis top up to a clean step so there are three or four gridlines. */
function scale(max) {
  if (max <= 0) return { top: 1, ticks: [0] };
  const raw = max / 3, pow = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * pow).find((s) => s >= raw);
  const n = Math.ceil(max / step);
  return { top: n * step, ticks: Array.from({ length: n + 1 }, (_, i) => i * step) };
}

function chart(series, label, long, width) {
  const W = Math.max(300, width), H = 240, L = 48, B = 26, T = 22;
  const { top, ticks } = scale(Math.max(...series.map((s) => s.sales)) / 100);
  const y = (v) => T + (H - T - B) * (1 - v / top), slot = (W - L) / series.length, bw = Math.min(24, slot * 0.6);
  const peak = Math.max(...series.map((s) => s.sales)), every = Math.ceil(46 / slot);
  return html`<svg viewBox="0 0 ${W} ${H}" role="group" aria-label="Column chart of sales">
    ${ticks.map((t) => html`<line class="${t ? 'grid' : 'base'}" x1="${L}" x2="${W}" y1="${y(t)}" y2="${y(t)}"/><text x="${L - 8}" y="${y(t) + 4}" text-anchor="end">${money(t * 100).replace(/[.,]00(?=\D*$)/, '')}</text>`)}
    ${series.map((s, i) => { const x = L + slot * i + slot / 2, h = y(0) - y(s.sales / 100), r = Math.min(4, h);
      return html`<g tabindex="0" role="img" data-i="${i}" data-x="${x / W}" data-y="${(y(s.sales / 100)) / H}" aria-label="${long(s.key)}: ${money(s.sales)}, ${s.orders} orders">
        <rect class="hit" x="${x - slot / 2}" y="${T}" width="${slot}" height="${H - T}"/>
        ${h > 0 && html`<path class="barm" d="M${x - bw / 2} ${y(0)}v${-(h - r)}q0 ${-r} ${r} ${-r}h${bw - 2 * r}q${r} 0 ${r} ${r}v${h - r}z"/>`}
        ${s.sales === peak && peak > 0 && html`<text x="${x}" y="${y(s.sales / 100) - 7}" text-anchor="middle">${money(s.sales)}</text>`}
        ${i % every === 0 && html`<text x="${x}" y="${H - 6}" text-anchor="middle">${label(s.key)}</text>`}</g>`; })}
  </svg><div class="tip" hidden></div>`;
}

export async function reportView(view, { call, say, user }) {
  let period = 'daily', date = user.today, r, seq = 0;
  const load = async () => { const mine = ++seq; const d = await call(`/admin/reports?${new URLSearchParams({ period, date })}`); if (mine === seq) { r = d; draw(); } };
  const draw = () => {
    const t = r.totals, daily = period === 'daily';
    const title = daily ? fmtDay(r.from, { weekday: 'long', day: 'numeric', month: 'long' }) : `${fmtDay(r.from, { day: 'numeric', month: 'short' })} to ${fmtDay(r.to, { day: 'numeric', month: 'short', year: 'numeric' })}`;
    const short = daily ? (h) => String(h).padStart(2, '0') : (d) => fmtDay(d, { weekday: 'short' });
    const long = daily ? hour : (d) => fmtDay(d);
    render(view, html`<div class="view-head"><h1>Reports</h1><div class="actions no-print">
        <div class="seg" role="group" aria-label="Report period"><button type="button" data-period="daily" data-k="d" aria-pressed="${daily ? 'true' : 'false'}">Daily</button><button type="button" data-period="weekly" data-k="w" aria-pressed="${daily ? 'false' : 'true'}">Weekly</button></div>
        <div class="datebar"><button class="btn btn-quiet" type="button" data-go="-1" data-k="b" aria-label="Previous ${daily ? 'day' : 'week'}">‹</button><input type="date" value="${date}" max="${r.today}" data-k="date" aria-label="${daily ? 'Report day' : 'Any day in the week'}"><button class="btn btn-quiet" type="button" data-go="1" data-k="f" aria-label="Next ${daily ? 'day' : 'week'}" ${r.to >= r.today ? html`disabled` : ''}>›</button></div>
        <a class="btn btn-quiet" href="/api/admin/reports.csv?period=${period}&date=${date}" download>Download CSV</a></div></div>
      <h2 style="font-size:1.6rem;margin-bottom:4px">${title}</h2>
      <p class="muted" style="margin-bottom:16px">Demonstration data: ${t.demoOrders} seeded order${t.demoOrders === 1 ? '' : 's'}, ${t.orders - t.demoOrders} placed on the site.</p>
      <dl class="kpis"><div><dt>Sales</dt><dd id="k-sales">${money(t.sales)}</dd><dd class="note"><small>${daily ? 'Day' : 'Week'} before: ${money(r.previous.sales)}</small></dd></div>
        <div><dt>Orders</dt><dd id="k-orders">${t.orders}</dd><dd class="note"><small>${daily ? 'Day' : 'Week'} before: ${r.previous.orders}</small></dd></div>
        <div><dt>Average order</dt><dd>${money(t.average)}</dd><dd class="note"><small>Cancelled orders left out</small></dd></div>
        <div><dt>Cancelled</dt><dd>${t.cancelled}</dd><dd class="note"><small>Worth ${money(t.cancelledValue)}</small></dd></div></dl>
      ${!t.orders ? html`<div class="card empty"><p>No orders ${daily ? 'on this day' : 'in this week'}.</p></div>` : html`<div class="report-grid">
        <section class="card full"><h2>${daily ? 'Sales by hour' : 'Sales by day'}</h2><div class="chart"></div>
          <details><summary>Show as a table</summary><table><thead><tr><th>${daily ? 'Hour' : 'Day'}</th><th>Orders</th><th>Sales</th></tr></thead><tbody>${r.series.map((s) => html`<tr><td>${long(s.key)}</td><td>${s.orders}</td><td>${money(s.sales)}</td></tr>`)}</tbody></table></details></section>
        <section class="card"><h2>Top dishes</h2><table><thead><tr><th>Dish</th><th>Sold</th><th>Food sales</th></tr></thead><tbody>${r.topItems.map((i) => html`<tr><td>${i.name}</td><td>${i.quantity}</td><td>${money(i.sales)}</td></tr>`)}</tbody></table></section>
        <section class="card"><h2>Breakdown</h2><table><tbody>
          <tr><td>Food</td><td>${money(t.food)}</td></tr><tr><td>Tax</td><td>${money(t.tax)}</td></tr><tr><td>Delivery fees</td><td>${money(t.delivery)}</td></tr><tr><td><strong>Sales</strong></td><td><strong>${money(t.sales)}</strong></td></tr>
          <tr><td>From completed orders</td><td>${money(t.collected)}</td></tr></tbody></table>
          <table style="margin-top:18px"><thead><tr><th>Type</th><th>Orders</th><th>Sales</th></tr></thead><tbody>${[['delivery', 'Delivery'], ['pickup', 'Pickup']].map(([k, l]) => html`<tr><td>${l}</td><td>${r.byType[k].orders}</td><td>${money(r.byType[k].sales)}</td></tr>`)}</tbody></table>
          <table style="margin-top:18px"><thead><tr><th>Status</th><th>Orders</th></tr></thead><tbody>${Object.entries(LABEL).map(([k, l]) => html`<tr><td><span class="st st-${k}">${l}</span></td><td>${r.byStatus[k]}</td></tr>`)}</tbody></table></section></div>
        <p class="muted fine" style="margin-top:14px">Sales include tax and delivery fees for every order that was not cancelled. Type counts leave out cancelled orders.</p>`}`);
    const box = $('.chart', view);
    if (box) { render(box, chart(r.series, short, long, box.clientWidth)); hover(box, long); }
  };
  const hover = (box, long) => {
    const tip = $('.tip', box);
    const show = (g) => {
      const s = r.series[g.dataset.i];
      render(tip, html`<b>${money(s.sales)}</b>${long(s.key)}, ${s.orders} order${s.orders === 1 ? '' : 's'}`);
      tip.hidden = false;
      const half = tip.offsetWidth / 2;
      tip.style.left = `${Math.min(box.clientWidth - half, Math.max(half, g.dataset.x * box.clientWidth))}px`;
      tip.style.top = `${g.dataset.y * $('svg', box).clientHeight - 10}px`;
    };
    box.onpointerover = box.onfocusin = (e) => { const g = e.target.closest('g[data-i]'); if (g) show(g); };
    box.addEventListener('focusin', box.onfocusin);
    box.onpointerleave = () => { tip.hidden = true; };
    box.addEventListener('focusout', () => { tip.hidden = true; });
  };
  view.onclick = (e) => {
    const b = e.target.closest('button'); if (!b) return;
    if (b.dataset.period) period = b.dataset.period;
    else if (b.dataset.go) { date = shift(date, Number(b.dataset.go) * (period === 'daily' ? 1 : 7)); if (date > r.today) date = r.today; } else return;
    load().catch(say);
  };
  view.onchange = (e) => { if (e.target.type === 'date' && e.target.value) { date = e.target.value; load().catch(say); } };
  let t;
  const resize = () => { clearTimeout(t); t = setTimeout(() => { const box = $('.chart', view); if (box && r) draw(); }, 150); };
  await load();
  let w = innerWidth;
  const onResize = () => { if (innerWidth !== w) { w = innerWidth; resize(); } };
  addEventListener('resize', onResize);
  return () => { removeEventListener('resize', onResize); clearTimeout(t); seq++; };
}
