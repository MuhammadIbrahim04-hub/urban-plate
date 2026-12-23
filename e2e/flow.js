// Drives the real app in a real browser: customer orders on a phone, restaurant works the order on a
// desktop, the server restarts, and everything is still there. Uses a throwaway database.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { chromium } from 'playwright';

const PORT = 3297, BASE = `http://127.0.0.1:${PORT}`, PASSWORD = 'e2e-password-123';
const dir = mkdtempSync(path.join(tmpdir(), 'up-e2e-'));
const shots = process.env.SHOTS && path.resolve(process.env.SHOTS);
if (shots) mkdirSync(shots, { recursive: true });
let server;
const start = async () => {
  server = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', 'src/server.js'], { env: { ...process.env, PORT, DATA_DIR: dir, ADMIN_PASSWORD: PASSWORD, WHATSAPP_CHAT_NUMBER: '12025550100', RESTAURANT_TZ: 'America/New_York' }, stdio: ['ignore', 'pipe', 'inherit'] });
  for (let i = 0; i < 100; i++) { try { if ((await fetch(`${BASE}/api/config`)).ok) return; } catch { /* not up yet */ } await new Promise((r) => setTimeout(r, 100)); }
  throw new Error('server did not start');
};
const stop = () => new Promise((r) => { server.once('exit', r); server.kill('SIGTERM'); });
let n = 0;
const step = async (name, fn) => { await fn(); console.log(`ok ${++n} - ${name}`); };

await start();
const browser = await chromium.launch();
try {
  const phone = await (await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true })).newPage();
  const desk = await (await browser.newContext({ viewport: { width: 1280, height: 860 }, deviceScaleFactor: 2 })).newPage();
  const errors = [];
  for (const p of [phone, desk]) { p.setDefaultTimeout(8000); p.on('pageerror', (e) => errors.push(e.message)); p.on('console', (m) => { if (/Content Security Policy/.test(m.text())) errors.push(m.text()); }); }
  const shot = async (p, name) => { if (shots) { await p.waitForTimeout(350); await p.screenshot({ path: path.join(shots, `${name}.png`) }); } };
  const text = (p, sel) => p.locator(sel).innerText();
  let orderUrl, number;

  await step('homepage shows the demo label and featured dishes, and leads to the menu', async () => {
    await phone.goto(BASE);
    assert.match(await text(phone, '.demo-strip >> nth=0'), /Demonstration/);
    assert.equal(await phone.locator('#featured .dish').count(), 6);
    await shot(phone, '01-home-phone');
    await phone.click('text=Start an order');
  });
  await step('menu lists seven categories, search and filters work, pictures load', async () => {
    await phone.waitForSelector('.dish');
    assert.equal(await phone.locator('.cat-section').count(), 7);
    await phone.fill('#q', 'mushroom'); assert.equal(await phone.locator('.dish').count(), 2);
    await phone.fill('#q', '');
    await phone.click('[data-tag=vegan]'); assert.ok(await phone.locator('.dish').count() < 25);
    await phone.click('[data-tag=vegan]'); assert.equal(await phone.locator('.dish').count(), 25);
    const broken = await phone.evaluate(() => Promise.all([...document.querySelectorAll('.dish-img')].map(async (i) => { i.loading = 'eager'; await i.decode().catch(() => {}); return i.naturalWidth; })).then((w) => w.filter((x) => !x).length));
    assert.equal(broken, 0);
  });
  await step('cart: add, add with a note, change quantity, remove, survives reload', async () => {
    await phone.click('[aria-label="Add Urban Smash Burger to cart"]');
    await phone.click('[aria-label="One more Urban Smash Burger"]');
    await phone.click('[aria-label="Add Iced Latte to cart"]');
    await phone.click('h3 >> text=Crispy Cauliflower');
    await shot(phone, '02-dish-phone');
    await phone.fill('#dish-note', 'Sauce on the side <b>please</b>');
    await phone.click('#dish [type=submit]');
    await phone.reload(); await phone.waitForSelector('.cart-bar');
    assert.match(await text(phone, '.cart-bar'), /4 items/);
    await shot(phone, '03-menu-phone');
    await phone.click('.cart-bar');
    await phone.click('#cart li:has-text("Iced Latte") >> text=Remove');
    await phone.click('#cart li:has-text("Smash") [aria-label="One more"]');
    await phone.click('#cart li:has-text("Smash") [aria-label="One fewer"]');
    assert.match(await text(phone, '#cart .grand'), /\$36\.00/); // 2 x 13.50 + 9.00
    await shot(phone, '04-cart-phone');
    await phone.click('text=Go to checkout');
  });
  await step('checkout: errors are shown per field; pickup hides the address and the fee', async () => {
    await phone.click('[data-k=place]');
    await phone.waitForSelector('#err-name');
    assert.equal(await phone.locator('.err').count(), 4);
    assert.match(await text(phone, '#total'), /\$42\.87/); // 36 + 2.88 tax + 3.99
    await phone.click('text=Pickup'); assert.ok(await phone.locator('#where').isHidden());
    assert.match(await text(phone, '#total'), /\$38\.88/);
    await phone.click('label:has-text("Delivery")');
    await phone.fill('#f-name', 'Robin Example'); await phone.fill('#f-phone', '+1 202-555-0177');
    await phone.fill('#f-address', '7 Placeholder Avenue'); await phone.fill('#f-city', 'Old Docks');
    await phone.click('label:has-text("Card")');
  });
  await step('a price change by the restaurant is caught before the order is placed', async () => {
    await desk.goto(`${BASE}/admin`);
    await desk.fill('#u', 'admin'); await desk.fill('#p', 'wrong-password'); await desk.click('.login .btn');
    await desk.waitForSelector('.notice:has-text("do not match")');
    await desk.fill('#p', PASSWORD); await desk.click('.login .btn'); await desk.waitForSelector('.order-row');
    await desk.click('.tabs >> text=Menu');
    await desk.click('[aria-label="Edit Urban Smash Burger"]');
    await desk.fill('#i-price', '14.00'); await desk.click('text=Save dish');
    await desk.waitForSelector('.item-row:has-text("Urban Smash Burger"):has-text("$14.00")');
    await phone.click('[data-k=place]');
    await phone.waitForSelector('[role=alert]:has-text("Prices changed")');
    assert.match(await text(phone, '#total'), /\$43\.95/); // 37 + 2.96 + 3.99
  });
  await step('placing the order shows a confirmation and empties the cart', async () => {
    await phone.click('[data-k=place]');
    await phone.waitForURL(/\/order\//); await phone.waitForSelector('#number');
    orderUrl = phone.url(); number = await text(phone, '#number');
    assert.equal(number, 'UP-1051');
    assert.match(await text(phone, 'h1'), /We have your order/);
    assert.match(await text(phone, '.grand'), /\$43\.95/);
    assert.ok((await text(phone, '#order')).includes('<b>please</b>'), 'notes are shown as plain text');
    assert.ok(await phone.locator('[data-cart-count]').isHidden());
    await shot(phone, '05-confirmation-phone');
  });
  await step('the WhatsApp link says plainly that nothing has been sent', async () => {
    assert.match(await text(phone, '#order'), /Nothing is sent until you press send there/);
    assert.match(await phone.getAttribute('text=Open WhatsApp', 'href'), /^https:\/\/wa\.me\/12025550100\?text=/);
  });
  await step('the restaurant moves it through every status and the customer sees it', async () => {
    await desk.click('.tabs >> text=Orders'); await desk.waitForSelector(`text=${number}`);
    await shot(desk, '06-admin-orders');
    await desk.click(`.open:text("${number}")`);
    await desk.waitForSelector('#sheet:has-text("Robin Example")');
    await shot(desk, '07-admin-order');
    for (const [button, label] of [['Accept', 'Accepted'], ['Start preparing', 'Preparing'], ['Mark ready', 'Ready'], ['Complete', 'Completed']]) {
      await desk.click(`#acts >> text="${button}"`);
      await desk.waitForSelector(`#sheet .detail > .actions .st:text("${label}")`);
      if (label === 'Preparing') { await phone.waitForSelector('h1:has-text("cooking")', { timeout: 12000 }); await shot(phone, '08-tracking-phone'); } // via the page's own polling
    }
    assert.equal(await desk.locator('#acts').count(), 0);
    await desk.click('#sheet [data-close]');
    await phone.reload(); await phone.waitForSelector('h1:has-text("Order complete")');
  });
  await step('cancelling needs a reason and is recorded', async () => {
    await desk.click('[data-status=pending]'); await desk.waitForSelector('[aria-pressed=true]:has-text("Pending")');
    await desk.click('.open >> nth=0'); await desk.click('#ask-cancel'); await desk.click('text=Confirm cancellation');
    await desk.waitForSelector('#err-note');
    await desk.fill('#reason', 'Kitchen test'); await desk.click('text=Confirm cancellation');
    await desk.waitForSelector('#sheet .st-cancelled'); await desk.click('#sheet [data-close]');
  });
  await step('menu management: sold out, new dish with a picture, delete', async () => {
    await desk.click('.tabs >> text=Menu');
    await desk.locator('[aria-label="Margherita available"]').uncheck();
    await desk.waitForSelector('.item-row:has-text("Margherita"):has-text("Sold out")');
    await shot(desk, '09-admin-menu');
    await desk.click('text=Add dish');
    await desk.fill('#i-name', 'Test Soup'); await desk.fill('#i-price', 'abc'); await desk.click('text=Save dish');
    await desk.waitForSelector('#err-priceCents');
    await desk.fill('#i-price', '6.25'); await desk.setInputFiles('#i-img', 'public/images/menu/market-salad.webp'); await desk.click('text=Save dish');
    await desk.waitForSelector('.item-row:has-text("Test Soup")');
    await phone.goto(`${BASE}/menu`); await phone.waitForSelector('.dish.sold:has-text("Margherita")');
    assert.equal(await phone.locator('[aria-label="Add Margherita to cart"]').count(), 0);
    assert.match(await text(phone, '.dish:has-text("Test Soup")'), /\$6\.25/);
    await desk.click('[aria-label="Edit Test Soup"]'); await desk.click('#del'); await desk.click('#del');
    await desk.waitForSelector('.item-row:has-text("Test Soup")', { state: 'detached' });
  });
  await step('daily and weekly reports include the new order; CSV downloads', async () => {
    await desk.click('.tabs >> text=Reports'); await desk.waitForSelector('#k-sales');
    assert.match(await text(desk, '#view'), /1 placed on the site/);
    assert.match(await text(desk, '#view'), /Robin|Urban Smash Burger/);
    await desk.click('[data-period=weekly]'); await desk.waitForSelector('text=Sales by day');
    assert.equal(await desk.locator('.chart g').count(), 7);
    await shot(desk, '10-admin-weekly');
    const [dl] = await Promise.all([desk.waitForEvent('download'), desk.click('text=Download CSV')]);
    assert.match(dl.suggestedFilename(), /^urban-plate-demo-.*\.csv$/);
  });
  await step('data and the admin session survive a server restart', async () => {
    await stop(); await start();
    await phone.goto(orderUrl); await phone.waitForSelector(`text=${number}`);
    await desk.goto(`${BASE}/admin#settings`); await desk.reload(); await desk.waitForSelector('text=Automatic messages are off');
    await desk.click('text=Sign out'); await desk.waitForSelector('text=You are signed out');
    await desk.goto(`${BASE}/admin#orders`); await desk.waitForSelector('text=Restaurant sign-in');
  });
  await step('no sideways scrolling at 320px and no script or policy errors', async () => {
    await phone.setViewportSize({ width: 320, height: 640 });
    for (const u of ['/', '/menu', orderUrl.replace(BASE, ''), '/admin']) { await phone.goto(BASE + u); await phone.waitForTimeout(400); assert.ok(await phone.evaluate(() => document.documentElement.scrollWidth <= innerWidth), u); }
    assert.deepEqual(errors, []);
  });
  console.log(`\n${n} steps passed`);
} finally {
  await browser.close(); await stop(); rmSync(dir, { recursive: true, force: true });
}
