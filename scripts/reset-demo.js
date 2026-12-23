// Deletes every order and menu item and re-creates the demonstration data. Admin accounts are kept.
import path from 'node:path';
import { loadConfig } from '../src/config.js';
import { openDb, tx } from '../src/db.js';
import { seedDemo } from '../src/seed.js';

const cfg = loadConfig();
const db = openDb(path.join(cfg.dataDir, 'urban-plate.db'));
const real = db.prepare('SELECT COUNT(*) n FROM orders WHERE is_demo = 0').get().n;
if (!process.argv.includes('--yes')) {
  console.log(`This deletes the whole menu and all orders, including ${real} placed on the site, and re-creates the demo data.\nRun again with:  npm run seed:reset -- --yes`);
  process.exit(1);
}
tx(db, () => {
  db.exec("DELETE FROM whatsapp_messages; DELETE FROM orders; DELETE FROM menu_items; DELETE FROM categories; DELETE FROM sqlite_sequence WHERE name = 'orders';");
});
const s = seedDemo(db, cfg.timezone);
console.log(`Demo data reset: ${s.items} menu items, ${s.orders} orders.`);
