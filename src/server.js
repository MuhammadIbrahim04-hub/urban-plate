import path from 'node:path';
import { loadConfig } from './config.js';
import { openDb } from './db.js';
import { createApp } from './app.js';
import { ensureAdmin } from './auth.js';
import { seedDemo } from './seed.js';

const config = loadConfig();
const db = openDb(path.join(config.dataDir, 'urban-plate.db'));
if (config.demoSeed) {
  const s = seedDemo(db, config.timezone);
  if (s) console.log(`Seeded demonstration data: ${s.items} menu items, ${s.orders} orders.`);
}
const generated = await ensureAdmin(db, config);
if (generated) {
  console.log('\n  Admin account created. This password is shown once, so save it now:');
  console.log(`    username: ${config.adminUsername}\n    password: ${generated}\n`);
}

const server = createApp({ db, config }).listen(config.port, config.host, (err) => {
  if (err) { console.error(`Could not start: ${err.message}`); process.exit(1); }
  console.log(`Urban Plate (demonstration) is running at http://${config.host}:${config.port}  admin: /admin  time zone: ${config.timezone}`);
});
const stop = () => { server.close(() => { db.close(); process.exit(0); }); setTimeout(() => process.exit(0), 3000).unref(); };
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
