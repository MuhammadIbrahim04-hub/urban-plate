// Creates the admin account or resets its password, and signs out existing sessions.
// Usage: npm run admin:password            (generates a password)
//        ADMIN_PASSWORD='...' npm run admin:password
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { loadConfig } from '../src/config.js';
import { openDb } from '../src/db.js';
import { setPassword } from '../src/auth.js';

const cfg = loadConfig();
const db = openDb(path.join(cfg.dataDir, 'urban-plate.db'));
const pw = cfg.adminPassword || randomBytes(12).toString('base64url');
await setPassword(db, cfg.adminUsername, pw);
console.log(`Password set for "${cfg.adminUsername}"${cfg.adminPassword ? ' from ADMIN_PASSWORD.' : `: ${pw}\nIt is shown once, so save it now.`}`);
