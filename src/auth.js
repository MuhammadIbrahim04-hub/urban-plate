import { randomBytes, scrypt, timingSafeEqual, createHash } from 'node:crypto';
import { promisify } from 'node:util';
import { HttpError } from './validate.js';

const scryptAsync = promisify(scrypt);
const PARAMS = { N: 32768, r: 8, p: 2, maxmem: 128 * 1024 * 1024 };
const sha = (s) => createHash('sha256').update(s).digest('hex');
export const COOKIE = 'up_admin';

export async function hashPassword(pw) {
  const salt = randomBytes(16);
  const key = await scryptAsync(pw.normalize('NFKC'), salt, 32, PARAMS);
  return `${salt.toString('base64')}:${key.toString('base64')}`;
}
async function verifyPassword(pw, stored) {
  const [salt, key] = stored.split(':').map((x) => Buffer.from(x, 'base64'));
  return timingSafeEqual(await scryptAsync(pw.normalize('NFKC'), salt, 32, PARAMS), key);
}
const DUMMY = await hashPassword(randomBytes(12).toString('hex')); // equalises timing for unknown usernames

export async function setPassword(db, username, password) {
  if (password.length < 12) throw new HttpError(422, 'Use at least 12 characters.', { fields: { newPassword: 'Use at least 12 characters.' } });
  if (password.length > 200) throw new HttpError(422, 'Use 200 characters or fewer.', { fields: { newPassword: 'Use 200 characters or fewer.' } });
  const hash = await hashPassword(password);
  db.prepare(`INSERT INTO admin_users (username, password_hash, created_at) VALUES (?,?,?)
    ON CONFLICT(username) DO UPDATE SET password_hash = excluded.password_hash`).run(username, hash, new Date().toISOString());
  const { id } = db.prepare('SELECT id FROM admin_users WHERE username = ?').get(username);
  db.prepare('DELETE FROM admin_sessions WHERE user_id = ?').run(id); // changing a password signs everyone out
  return id;
}

/** Creates the first admin if none exists. Returns the generated password, once, when one was made up. */
export async function ensureAdmin(db, cfg) {
  if (db.prepare('SELECT 1 FROM admin_users').get()) return null;
  const password = cfg.adminPassword || randomBytes(12).toString('base64url');
  await setPassword(db, cfg.adminUsername, password);
  return cfg.adminPassword ? null : password;
}

export async function checkLogin(db, username, password) {
  const u = db.prepare('SELECT id, username, password_hash FROM admin_users WHERE username = ?').get(username);
  const ok = await verifyPassword(password, u?.password_hash ?? DUMMY);
  return ok && u ? u : null;
}

export function createSession(db, userId, hours) {
  const token = randomBytes(32).toString('base64url'), now = Date.now();
  db.prepare('DELETE FROM admin_sessions WHERE expires_at < ?').run(now);
  db.prepare('INSERT INTO admin_sessions (token_hash, user_id, created_at, expires_at) VALUES (?,?,?,?)').run(sha(token), userId, now, now + hours * 3600e3);
  return token;
}
const readCookie = (req) => /(?:^|;\s*)up_admin=([A-Za-z0-9_-]{20,100})(?:;|$)/.exec(req.headers.cookie ?? '')?.[1];

export function sessionUser(db, req) {
  const token = readCookie(req);
  if (!token) return null;
  return db.prepare(`SELECT u.id, u.username FROM admin_sessions s JOIN admin_users u ON u.id = s.user_id
    WHERE s.token_hash = ? AND s.expires_at > ?`).get(sha(token), Date.now()) ?? null;
}
export function endSession(db, req) {
  const token = readCookie(req);
  if (token) db.prepare('DELETE FROM admin_sessions WHERE token_hash = ?').run(sha(token));
}

/** Fixed-window counter kept in memory. Enough for one process; put a shared store in front if you scale out. */
export function limiter(max, windowMs) {
  const hits = new Map();
  const get = (k) => {
    const now = Date.now();
    if (hits.size > 5000) for (const [x, v] of hits) if (v.until < now) hits.delete(x);
    const h = hits.get(k);
    return h && h.until > now ? h : null;
  };
  return {
    blocked: (k) => (get(k)?.n ?? 0) >= max,
    hit(k) { const h = get(k); if (h) h.n++; else hits.set(k, { n: 1, until: Date.now() + windowMs }); },
    clear: (k) => hits.delete(k),
  };
}
