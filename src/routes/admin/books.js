const router = require('express').Router();
const db = require('../../db');
const U = require('../../utils');
const orders = require('../../services/orders');
const catalog = require('../../services/catalog');
const { wrap, can, flash } = require('../../middleware');
const { upload, saveImage, removeImage } = require('../../services/upload');

async function lookups() {
  const [cats, authors, publishers] = await Promise.all([
    db('categories').orderBy(['sort_order', 'name']), db('authors').where('is_active', true).orderBy('name'), db('publishers').where('is_active', true).orderBy('name')]);
  return { parents: cats.filter((c) => !c.parent_id), subs: cats.filter((c) => c.parent_id), authors, publishers };
}

router.get('/books', can('catalog.view'), wrap(async (req, res) => {
  const page = Math.max(1, U.int(req.query.page, 1)), per = 25;
  const q = String(req.query.q || '').trim(), stock = req.query.stock || '', cat = U.int(req.query.cat), active = req.query.active || '';
  const mk = () => {
    const x = db('books as b').leftJoin('authors as a', 'a.id', 'b.author_id').leftJoin('categories as c', 'c.id', 'b.category_id');
    if (q) x.where((w) => w.where('b.title', 'like', `%${q}%`).orWhere('b.sku', 'like', `%${q}%`).orWhere('b.isbn', 'like', `%${q}%`).orWhere('a.name', 'like', `%${q}%`));
    if (stock === 'out') x.where('b.stock', '<=', 0); if (stock === 'low') x.where('b.stock', '>', 0).whereRaw('b.stock <= b.low_stock_at');
    if (cat) x.where('b.category_id', cat); if (active === '1') x.where('b.is_active', true); if (active === '0') x.where('b.is_active', false);
    return x;
  };
  const total = +(await mk().count({ n: 'b.id' }).first()).n;
  const rows = await mk().select('b.*', 'a.name as author_name', 'c.name as cat_name').orderBy('b.id', 'desc').limit(per).offset((page - 1) * per);
  const parents = await db('categories').whereNull('parent_id').orderBy('name');
  res.page('admin/books', { rows, q, stock, cat, active, page, pages: Math.ceil(total / per), total, parents, title: 'Books', nav: 'books' });
}));

const form = async (res, b, images = [], errMsg) => res.page('admin/book_form', { b, images, ...(await lookups()), LANGS: U.LANGUAGES, BINDINGS: U.BINDINGS, title: b.id ? 'Edit book' : 'Add book', nav: 'books' });
router.get('/books/new', can('catalog.edit'), wrap((req, res) => form(res, { language: 'English', binding: 'Paperback', weight_grams: 300, stock: 0, low_stock_at: 5, is_active: true })));
router.get('/books/:id/edit', can('catalog.edit'), wrap(async (req, res, next) => {
  const b = await db('books').where({ id: U.int(req.params.id) }).first(); if (!b) return next();
  form(res, b, await db('book_images').where({ book_id: b.id }).orderBy('sort_order'));
}));

router.post('/books/save', can('catalog.edit'), upload.fields([{ name: 'cover', maxCount: 1 }, { name: 'gallery', maxCount: 6 }]), wrap(async (req, res) => {
  const B = req.body; const id = U.int(B.id);
  const ex = id ? await db('books').where({ id }).first() : null;
  const d = {
    title: String(B.title || '').trim(), sku: String(B.sku || '').trim() || null, isbn: String(B.isbn || '').replace(/[\s-]/g, '') || null,
    category_id: U.int(B.category_id) || null, subcategory_id: U.int(B.subcategory_id) || null, author_id: U.int(B.author_id) || null, publisher_id: U.int(B.publisher_id) || null,
    language: B.language || 'English', pages: U.int(B.pages) || null, weight_grams: Math.max(0, U.int(B.weight_grams, 300)), binding: B.binding || null, edition: String(B.edition || '').trim() || null,
    publish_year: U.int(B.publish_year) || null, dimensions: String(B.dimensions || '').trim() || null, mrp: U.num(B.mrp), price: U.num(B.price), stock: Math.max(0, U.int(B.stock)), low_stock_at: Math.max(0, U.int(B.low_stock_at, 5)),
    description: String(B.description || '').trim(), is_active: U.bool(B.is_active), is_featured: U.bool(B.is_featured), is_trending: U.bool(B.is_trending), is_new: U.bool(B.is_new),
    meta_title: String(B.meta_title || '').trim() || null, meta_description: String(B.meta_description || '').trim() || null,
  };
  try {
    if (!d.title) throw Object.assign(new Error('Title is required'), { user: true });
    if (!(d.price > 0)) throw Object.assign(new Error('Selling price must be greater than 0'), { user: true });
    if (!d.weight_grams) throw Object.assign(new Error('Weight (grams) is required — delivery charges are calculated from it'), { user: true });
    if (!d.category_id) throw Object.assign(new Error('Select a category'), { user: true });
    if (d.mrp < d.price) d.mrp = d.price;
    if (d.sku) { const dup = await db('books').where({ sku: d.sku }).modify((q) => ex && q.whereNot({ id: ex.id })).first('id'); if (dup) throw Object.assign(new Error('Another book already uses this SKU'), { user: true }); }
    const sub = d.subcategory_id && await db('categories').where({ id: d.subcategory_id }).first(); if (sub && sub.parent_id !== d.category_id) d.subcategory_id = null;
    if (B.new_author && B.new_author.trim()) { const n = B.new_author.trim(); const f = await db('authors').whereRaw('lower(name) = ?', [n.toLowerCase()]).first(); d.author_id = f ? f.id : (await db('authors').insert({ name: n, slug: await U.uniqueSlug(db, 'authors', n), is_active: true, created_at: U.now(), updated_at: U.now() }))[0]; }
    if (B.new_publisher && B.new_publisher.trim()) { const n = B.new_publisher.trim(); const f = await db('publishers').whereRaw('lower(name) = ?', [n.toLowerCase()]).first(); d.publisher_id = f ? f.id : (await db('publishers').insert({ name: n, slug: await U.uniqueSlug(db, 'publishers', n), is_active: true, created_at: U.now(), updated_at: U.now() }))[0]; }
  } catch (e) {
    if (!e.user) throw e; flash(req, 'error', e.message);
    return form(res, { ...(ex || {}), ...B, id: id || undefined, category_id: U.int(B.category_id), subcategory_id: U.int(B.subcategory_id), is_active: d.is_active, is_featured: d.is_featured, is_trending: d.is_trending, is_new: d.is_new, image: ex && ex.image }, id ? await db('book_images').where({ book_id: id }).orderBy('sort_order') : []);
  }
  d.updated_at = U.now();
  let bookId = id;
  if (ex) await db('books').where({ id }).update(d);
  else { d.slug = await U.uniqueSlug(db, 'books', d.title); d.created_at = U.now(); bookId = (await db('books').insert(d))[0]; }
  if (ex && ex.title !== d.title && U.bool(B.regen_slug)) await db('books').where({ id }).update({ slug: await U.uniqueSlug(db, 'books', d.title, id) });

  // images
  const cur = await db('books').where({ id: bookId }).first('image');
  const delIds = [].concat(B.del_img || []).map(Number).filter(Boolean);
  if (delIds.length) { for (const r of await db('book_images').whereIn('id', delIds).where({ book_id: bookId })) removeImage(r.image); await db('book_images').whereIn('id', delIds).where({ book_id: bookId }).del(); }
  let main = cur.image;
  if (U.bool(B.remove_cover) && main) { removeImage(main); main = null; }
  if (req.files && req.files.cover && req.files.cover[0]) { if (main) removeImage(main); main = await saveImage(req.files.cover[0]); }
  const mg = U.int(B.main_from_gallery);
  if (mg) { const g = await db('book_images').where({ id: mg, book_id: bookId }).first(); if (g) { if (main) await db('book_images').where({ id: g.id }).update({ image: main }); else await db('book_images').where({ id: g.id }).del(); main = g.image; } }
  let ord = +((await db('book_images').where({ book_id: bookId }).max({ m: 'sort_order' }).first()).m || 0);
  for (const f of (req.files && req.files.gallery) || []) { const name = await saveImage(f); if (!main) main = name; else await db('book_images').insert({ book_id: bookId, image: name, sort_order: ++ord }); }
  await db('books').where({ id: bookId }).update({ image: main });

  if ((!ex || ex.stock <= 0) && d.stock > 0 && d.is_active) await orders.onRestock(bookId);
  catalog.invalidate();
  flash(req, 'success', `“${d.title}” saved`); res.redirect(B.save_add ? '/admin/books/new' : '/admin/books');
}));

router.post('/books/:id/stock', can('catalog.edit'), wrap(async (req, res) => {
  const id = U.int(req.params.id); const stock = Math.max(0, U.int(req.body.stock));
  const b = await db('books').where({ id }).first('stock', 'is_active');
  if (b) { await db('books').where({ id }).update({ stock, updated_at: U.now() }); if (b.stock <= 0 && stock > 0 && b.is_active) await orders.onRestock(id); }
  if (req.accepts(['html', 'json']) === 'json') return res.json({ ok: true });
  flash(req, 'success', 'Stock updated'); res.redirect(req.get('referer') || '/admin/books');
}));
router.post('/books/:id/toggle', can('catalog.edit'), wrap(async (req, res) => {
  const b = await db('books').where({ id: U.int(req.params.id) }).first('id', 'is_active');
  if (b) await db('books').where({ id: b.id }).update({ is_active: !b.is_active, updated_at: U.now() });
  res.redirect(req.get('referer') || '/admin/books');
}));
router.post('/books/:id/delete', can('catalog.edit'), wrap(async (req, res) => {
  const id = U.int(req.params.id); const b = await db('books').where({ id }).first();
  if (!b) return res.redirect('/admin/books');
  if (await db('order_items').where({ book_id: id }).first('id')) { flash(req, 'error', 'This book appears in past orders, so it can’t be deleted. It has been hidden from the store instead.'); await db('books').where({ id }).update({ is_active: false }); return res.redirect('/admin/books'); }
  for (const r of await db('book_images').where({ book_id: id })) removeImage(r.image); removeImage(b.image);
  await Promise.all([db('book_images').where({ book_id: id }).del(), db('cart_items').where({ book_id: id }).del(), db('wishlist').where({ book_id: id }).del(), db('notify_requests').where({ book_id: id }).del(), db('reviews').where({ book_id: id }).del()]);
  await db('books').where({ id }).del(); flash(req, 'success', 'Book deleted'); res.redirect('/admin/books');
}));
module.exports = router;
