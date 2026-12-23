import express from 'express';
import path from 'node:path';
import { readFileSync } from 'node:fs';
import { ROOT } from './config.js';
import { getSettings, setSetting, tx } from './db.js';
import { Checker, HttpError, idParam } from './validate.js';
import * as orders from './orders.js';
import * as menu from './menu.js';
import * as auth from './auth.js';
import { buildReport, reportCsv } from './reports.js';
import { addDays, isDate, localParts, weekStart } from './time.js';
import { createWhatsApp } from './whatsapp.js';

const JSON_ONLY = 'application/json';

export function createApp({ db, config, log = console }) {
  const app = express();
  const uploads = path.join(config.dataDir, 'uploads');
  const wa = createWhatsApp(db, config, log);
  const money = new Intl.NumberFormat(config.locale, { style: 'currency', currency: config.currency });
  const today = () => localParts(new Date(), config.timezone).date;

  app.disable('x-powered-by');
  app.set('trust proxy', config.trustProxy);
  app.use((req, res, next) => {
    res.set({
      'Content-Security-Policy': "default-src 'self'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'",
      'X-Content-Type-Options': 'nosniff',
      'X-Frame-Options': 'DENY',
      'Referrer-Policy': 'no-referrer', // order links contain a private token
      'Cross-Origin-Opener-Policy': 'same-origin',
      'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
    });
    if (config.cookieSecure) res.set('Strict-Transport-Security', 'max-age=31536000');
    next();
  });

  // ---------- WhatsApp delivery receipts (needs the raw body to check Meta's signature) ----------
  app.get('/webhooks/whatsapp', (req, res) => {
    const challenge = wa.verifyWebhook(req.query);
    challenge === null ? res.sendStatus(403) : res.type('text/plain').send(challenge);
  });
  app.post('/webhooks/whatsapp', express.raw({ type: () => true, limit: '1mb' }), (req, res) =>
    res.sendStatus(wa.receiveWebhook(req.body, req.get('x-hub-signature-256')) ? 200 : 403));

  // ---------- API ----------
  const api = express.Router();
  app.use('/api', api);
  api.use((req, res, next) => { res.set('Cache-Control', 'no-store'); next(); });
  api.use((req, res, next) => {
    // Cross-site request forgery: browsers attach these headers and pages cannot fake them.
    if (!['GET', 'HEAD'].includes(req.method)) {
      const site = req.get('sec-fetch-site');
      let sameHost = true;
      if (req.get('origin')) { try { sameHost = new URL(req.get('origin')).host === req.get('host'); } catch { sameHost = false; } }
      if ((site && site !== 'same-origin') || !sameHost) throw new HttpError(403, 'Cross-site request refused.');
    }
    next();
  });
  api.use(express.json({ limit: '64kb', type: JSON_ONLY }));

  api.get('/config', (req, res) => {
    res.json({
      demo: true, currency: config.currency, locale: config.locale, timezone: config.timezone,
      ...getSettings(db), whatsappChat: wa.chatNumber,
    });
  });
  api.get('/menu', (req, res) => res.json(menu.getMenu(db)));

  const orderLimit = auth.limiter(20, 10 * 60_000);
  api.post('/orders', (req, res) => {
    if (orderLimit.blocked(req.ip)) throw new HttpError(429, 'Too many orders from this connection. Try again in a few minutes.');
    const o = orders.placeOrder(db, req.body, config.timezone);
    if (!o.duplicate) {
      orderLimit.hit(req.ip);
      const full = orders.getOrder(db, o.id);
      wa.notifyOrder(full, money.format(full.totalCents / 100)).catch((e) => log.error(e));
    }
    res.status(o.duplicate ? 200 : 201).json({ token: o.token, number: orders.orderNumber(o.id) });
  });
  api.get('/orders/:token', (req, res) => res.json(orders.getPublicOrder(db, req.params.token)));

  // ---------- Admin ----------
  const cookie = { httpOnly: true, sameSite: 'strict', secure: config.cookieSecure, path: '/' };
  const loginByIp = auth.limiter(10, 15 * 60_000), loginByUser = auth.limiter(20, 15 * 60_000);
  api.post('/admin/login', async (req, res) => {
    const { username, password } = req.body ?? {};
    if (typeof username !== 'string' || typeof password !== 'string' || !username || !password || password.length > 200 || username.length > 80)
      throw new HttpError(422, 'Enter your username and password.');
    const u = username.toLowerCase();
    if (loginByIp.blocked(req.ip) || loginByUser.blocked(u)) throw new HttpError(429, 'Too many failed sign-ins. Wait 15 minutes and try again.');
    loginByIp.hit(req.ip); loginByUser.hit(u); // counted before the slow check so parallel guesses cannot slip past
    const user = await auth.checkLogin(db, username, password);
    if (!user) throw new HttpError(401, 'That username and password do not match.');
    loginByIp.clear(req.ip); loginByUser.clear(u);
    res.cookie(auth.COOKIE, auth.createSession(db, user.id, config.sessionHours), { ...cookie, maxAge: config.sessionHours * 3600e3 });
    res.json({ username: user.username });
  });
  api.post('/admin/logout', (req, res) => { auth.endSession(db, req); res.clearCookie(auth.COOKIE, cookie); res.json({ ok: true }); });

  const admin = express.Router();
  api.use('/admin', admin);
  admin.use((req, res, next) => {
    req.user = auth.sessionUser(db, req);
    if (!req.user) throw new HttpError(401, 'Sign in to continue.', { code: 'signed_out' });
    next();
  });
  admin.get('/me', (req, res) => res.json({ username: req.user.username, today: today() }));
  admin.post('/password', async (req, res) => {
    const { currentPassword, newPassword } = req.body ?? {};
    if (typeof currentPassword !== 'string' || typeof newPassword !== 'string') throw new HttpError(422, 'Fill in both passwords.');
    const key = `pw:${req.user.id}`;
    if (loginByUser.blocked(key)) throw new HttpError(429, 'Too many attempts. Wait 15 minutes and try again.');
    loginByUser.hit(key);
    if (!(await auth.checkLogin(db, req.user.username, currentPassword)))
      throw new HttpError(422, 'Current password is not right.', { fields: { currentPassword: 'That is not your current password.' } });
    const id = await auth.setPassword(db, req.user.username, newPassword);
    res.cookie(auth.COOKIE, auth.createSession(db, id, config.sessionHours), { ...cookie, maxAge: config.sessionHours * 3600e3 });
    res.json({ ok: true });
  });

  admin.get('/orders', (req, res) => {
    const { status, type, date, q, page } = req.query;
    if (date && !isDate(date)) throw new HttpError(400, 'Use a date like 2026-01-31.');
    res.json(orders.listOrders(db, { status, type, date, q: typeof q === 'string' ? q.trim().slice(0, 80) : '', page: Math.min(1e6, Math.max(1, parseInt(page, 10) || 1)) }));
  });
  admin.get('/orders/:id', (req, res) => res.json(orders.getOrder(db, idParam(req.params.id))));
  admin.patch('/orders/:id/status', (req, res) => res.json(orders.changeStatus(db, idParam(req.params.id), req.body, req.user.username)));

  admin.post('/items', (req, res) => res.status(201).json(menu.saveItem(db, null, req.body)));
  admin.put('/items/:id', (req, res) => res.json(menu.saveItem(db, idParam(req.params.id), req.body)));
  admin.patch('/items/:id/availability', (req, res) => res.json(menu.setAvailability(db, idParam(req.params.id), req.body)));
  admin.put('/items/:id/image', express.raw({ type: ['image/jpeg', 'image/png', 'image/webp'], limit: '4mb' }), (req, res) =>
    res.json(menu.setImage(db, idParam(req.params.id), req.body, uploads)));
  admin.delete('/items/:id', (req, res) => { menu.deleteItem(db, idParam(req.params.id), uploads); res.json({ ok: true }); });
  admin.post('/categories', (req, res) => res.status(201).json(menu.saveCategory(db, null, req.body)));
  admin.put('/categories/:id', (req, res) => res.json(menu.saveCategory(db, idParam(req.params.id), req.body)));
  admin.delete('/categories/:id', (req, res) => { menu.deleteCategory(db, idParam(req.params.id)); res.json({ ok: true }); });

  const range = (q) => {
    const day = q.date ? q.date : today();
    if (!isDate(day)) throw new HttpError(400, 'Use a date like 2026-01-31.');
    if (q.period !== 'daily' && q.period !== 'weekly') throw new HttpError(400, 'Period must be daily or weekly.');
    return q.period === 'daily' ? [day, day] : [weekStart(day), addDays(weekStart(day), 6)];
  };
  admin.get('/reports', (req, res) => {
    const [from, to] = range(req.query);
    const n = req.query.period === 'daily' ? 1 : 7;
    const prev = buildReport(db, addDays(from, -n), addDays(to, -n));
    res.json({ period: req.query.period, today: today(), ...buildReport(db, from, to), previous: { from: prev.from, to: prev.to, orders: prev.totals.orders, sales: prev.totals.sales } });
  });
  admin.get('/reports.csv', (req, res) => {
    const [from, to] = range(req.query);
    res.attachment(`urban-plate-demo-${from}${from === to ? '' : `_to_${to}`}.csv`).type('text/csv').send(reportCsv(db, from, to, config.currency));
  });

  admin.get('/settings', (req, res) => res.json({ ...getSettings(db), whatsapp: wa.status() }));
  admin.put('/settings', (req, res) => {
    const c = new Checker(req.body);
    const accepting = c.bool('acceptingOrders', 'Accepting orders');
    const fee = c.int('deliveryFeeCents', { label: 'Delivery fee in cents', min: 0, max: 100_000 });
    const min = c.int('minDeliveryCents', { label: 'Delivery minimum in cents', min: 0, max: 1_000_000 });
    const tax = c.int('taxBps', { label: 'Tax in hundredths of a percent', min: 0, max: 5000 });
    c.done();
    tx(db, () => {
      setSetting(db, 'accepting_orders', accepting ? 1 : 0);
      setSetting(db, 'delivery_fee_cents', fee);
      setSetting(db, 'min_delivery_cents', min);
      setSetting(db, 'tax_bps', tax);
    });
    res.json({ ...getSettings(db), whatsapp: wa.status() });
  });
  admin.post('/whatsapp/test', async (req, res) => { const result = await wa.test(); res.json({ result, whatsapp: wa.status() }); });
  api.use(() => { throw new HttpError(404, 'Not found.'); });

  // ---------- Pages ----------
  const read = (f) => readFileSync(path.join(ROOT, 'pages', f), 'utf8');
  const page = (file) => {
    const build = () => read(file).replace(/<!-- include (\S+) -->/g, (_, f) => read(f));
    const cached = config.production ? build() : null;
    return (req, res) => res.set('Cache-Control', 'no-cache').type('html').send(cached ?? build());
  };
  app.get('/', page('home.html'));
  app.get('/menu', page('menu.html'));
  app.get('/checkout', page('checkout.html'));
  app.get('/order/:token', page('order.html'));
  app.get('/admin', page('admin.html'));
  app.use(express.static(path.join(ROOT, 'public'), { index: false, maxAge: 0 }));
  app.use('/uploads', express.static(uploads, { index: false, maxAge: '7d', immutable: true }));

  const notFound = page('404.html');
  app.use((req, res) => { res.status(404); notFound(req, res); });
  app.use((err, req, res, next) => {
    if (res.headersSent) return next(err);
    const status = err.status ?? err.statusCode ?? 500;
    if (status >= 500) log.error(err);
    const message = err instanceof HttpError ? err.message
      : status === 413 ? 'That upload is too large (4 MB maximum for images).'
      : status < 500 ? 'The request could not be read.' : 'Something went wrong on our side. Try again.';
    res.status(status).json({ error: message, ...(err.extra ?? {}) });
  });
  return app;
}
