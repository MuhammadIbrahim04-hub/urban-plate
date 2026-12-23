import { randomBytes } from 'node:crypto';
import { mkdirSync, writeFileSync, rmSync } from 'node:fs';
import path from 'node:path';
import { Checker, HttpError } from './validate.js';
import { tx } from './db.js';

export const TAGS = ['vegetarian', 'vegan', 'spicy'];
const slugify = (s) => s.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'category';

const shape = (m) => ({
  id: m.id, categoryId: m.category_id, name: m.name, description: m.description, priceCents: m.price_cents, image: m.image,
  tags: m.tags ? m.tags.split(',') : [], available: !!m.is_available, featured: !!m.is_featured, isDemo: !!m.is_demo,
});

export function getMenu(db) {
  return {
    categories: db.prepare('SELECT id, name, slug FROM categories ORDER BY sort_order, id').all(),
    items: db.prepare(`SELECT m.* FROM menu_items m JOIN categories c ON c.id = m.category_id
      ORDER BY c.sort_order, c.id, m.sort_order, m.id`).all().map(shape),
  };
}

export function getItem(db, id) {
  const m = db.prepare('SELECT * FROM menu_items WHERE id = ?').get(id);
  if (!m) throw new HttpError(404, 'Menu item not found.');
  return shape(m);
}

export function saveItem(db, id, body) {
  const c = new Checker(body);
  const name = c.text('name', { label: 'A dish name', min: 2, max: 80 });
  const description = c.text('description', { label: 'Description', max: 300 });
  const price = c.int('priceCents', { label: 'Price in cents', min: 0, max: 1_000_000 });
  const available = c.bool('available', 'Availability');
  const featured = c.bool('featured', 'Featured');
  const tags = Array.isArray(body.tags) ? TAGS.filter((t) => body.tags.includes(t)).join(',') : '';
  if (!Number.isSafeInteger(body.categoryId) || !db.prepare('SELECT 1 FROM categories WHERE id = ?').get(body.categoryId)) c.fail('categoryId', 'Choose a category.');
  c.done();
  const now = new Date().toISOString();
  if (id) {
    getItem(db, id);
    db.prepare('UPDATE menu_items SET category_id=?, name=?, description=?, price_cents=?, tags=?, is_available=?, is_featured=?, updated_at=? WHERE id=?')
      .run(body.categoryId, name, description, price, tags, +available, +featured, now, id);
    return getItem(db, id);
  }
  const next = db.prepare('SELECT COALESCE(MAX(sort_order), 0) + 1 AS n FROM menu_items WHERE category_id = ?').get(body.categoryId).n;
  const { lastInsertRowid } = db.prepare('INSERT INTO menu_items (category_id, name, description, price_cents, tags, is_available, is_featured, sort_order, updated_at) VALUES (?,?,?,?,?,?,?,?,?)')
    .run(body.categoryId, name, description, price, tags, +available, +featured, next, now);
  return getItem(db, Number(lastInsertRowid));
}

export function setAvailability(db, id, body) {
  const c = new Checker(body);
  const available = c.bool('available', 'Availability');
  c.done();
  getItem(db, id);
  db.prepare('UPDATE menu_items SET is_available = ?, updated_at = ? WHERE id = ?').run(+available, new Date().toISOString(), id);
  return getItem(db, id);
}

const uploadPath = (uploads, image) => (image?.startsWith('/uploads/') ? path.join(uploads, path.basename(image)) : null);

export function deleteItem(db, id, uploads) {
  const item = getItem(db, id);
  db.prepare('DELETE FROM menu_items WHERE id = ?').run(id); // past orders keep their own copy of name and price
  const file = uploadPath(uploads, item.image);
  if (file) rmSync(file, { force: true });
}

/** Trust the bytes, not the declared content type. */
function sniff(b) {
  if (b.length > 12) {
    if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'jpg';
    if (b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'png';
    if (b.toString('latin1', 0, 4) === 'RIFF' && b.toString('latin1', 8, 12) === 'WEBP') return 'webp';
  }
  return null;
}

export function setImage(db, id, bytes, uploads) {
  const item = getItem(db, id);
  const ext = Buffer.isBuffer(bytes) ? sniff(bytes) : null;
  if (!ext) throw new HttpError(422, 'Upload a JPEG, PNG or WebP image.', { fields: { image: 'Upload a JPEG, PNG or WebP image.' } });
  mkdirSync(uploads, { recursive: true });
  const file = `${randomBytes(12).toString('hex')}.${ext}`;
  writeFileSync(path.join(uploads, file), bytes);
  db.prepare('UPDATE menu_items SET image = ?, updated_at = ? WHERE id = ?').run(`/uploads/${file}`, new Date().toISOString(), id);
  const old = uploadPath(uploads, item.image);
  if (old) rmSync(old, { force: true });
  return getItem(db, id);
}

export function saveCategory(db, id, body) {
  const c = new Checker(body);
  const name = c.text('name', { label: 'A category name', min: 2, max: 40 });
  if (name && db.prepare('SELECT 1 FROM categories WHERE name = ? AND id IS NOT ?').get(name, id ?? null)) c.fail('name', 'That category already exists.');
  c.done();
  return tx(db, () => {
    let slug = slugify(name), n = 2;
    while (db.prepare('SELECT 1 FROM categories WHERE slug = ? AND id IS NOT ?').get(slug, id ?? null)) slug = `${slugify(name)}-${n++}`;
    if (id) {
      if (!db.prepare('UPDATE categories SET name = ?, slug = ? WHERE id = ?').run(name, slug, id).changes) throw new HttpError(404, 'Category not found.');
    } else {
      const next = db.prepare('SELECT COALESCE(MAX(sort_order), 0) + 1 AS n FROM categories').get().n;
      id = Number(db.prepare('INSERT INTO categories (name, slug, sort_order) VALUES (?,?,?)').run(name, slug, next).lastInsertRowid);
    }
    return db.prepare('SELECT id, name, slug FROM categories WHERE id = ?').get(id);
  });
}

export function deleteCategory(db, id) {
  const n = db.prepare('SELECT COUNT(*) n FROM menu_items WHERE category_id = ?').get(id).n;
  if (n) throw new HttpError(409, `Move or delete the ${n} item${n === 1 ? '' : 's'} in this category first.`);
  if (!db.prepare('DELETE FROM categories WHERE id = ?').run(id).changes) throw new HttpError(404, 'Category not found.');
}
