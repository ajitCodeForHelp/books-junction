const db = require('../db');
const { now } = require('../utils');

async function fetchBooks(ids) {
  if (!ids.length) return [];
  return db('books as b').leftJoin('authors as a', 'a.id', 'b.author_id')
    .whereIn('b.id', ids).where('b.is_active', true)
    .select('b.id', 'b.title', 'b.slug', 'b.price', 'b.mrp', 'b.stock', 'b.weight_grams', 'b.image', 'a.name as author');
}
// -> [{book, qty, issue}] ; qty is clamped to available stock
async function lines(req) {
  let map = {};
  if (req.session.customerId) {
    const rows = await db('cart_items').where({ customer_id: req.session.customerId }).orderBy('id');
    rows.forEach((r) => (map[r.book_id] = r.qty));
  } else map = req.session.cart || {};
  const books = await fetchBooks(Object.keys(map).map(Number));
  const byId = new Map(books.map((b) => [b.id, b]));
  return Object.keys(map).map(Number).filter((id) => byId.has(id)).map((id) => {
    const book = byId.get(id); const want = map[id];
    return { book, qty: Math.max(0, Math.min(want, book.stock)), want, issue: book.stock <= 0 ? 'out' : want > book.stock ? 'limited' : null };
  });
}
async function setQty(req, bookId, qty) {
  qty = Math.max(0, Math.min(qty, 20));
  if (req.session.customerId) {
    const where = { customer_id: req.session.customerId, book_id: bookId };
    if (qty === 0) return db('cart_items').where(where).del();
    const n = await db('cart_items').where(where).update({ qty, updated_at: now() });
    if (!n) await db('cart_items').insert({ ...where, qty, created_at: now(), updated_at: now() });
  } else {
    const c = req.session.cart || (req.session.cart = {});
    if (qty === 0) delete c[bookId]; else c[bookId] = qty;
  }
}
async function add(req, bookId, qty = 1) {
  const book = await db('books').where({ id: bookId, is_active: true }).first('id', 'stock');
  if (!book) return { error: 'Book not found' };
  if (book.stock <= 0) return { error: 'This book is out of stock', out: true };
  let cur = 0;
  if (req.session.customerId) cur = (await db('cart_items').where({ customer_id: req.session.customerId, book_id: bookId }).first('qty'))?.qty || 0;
  else cur = (req.session.cart || {})[bookId] || 0;
  const next = Math.min(cur + qty, book.stock, 20);
  await setQty(req, bookId, next);
  return { ok: true, capped: cur + qty > next, qty: next };
}
async function qtyMap(req) {
  if (req.session.customerId) { const m = {}; (await db('cart_items').where({ customer_id: req.session.customerId }).select('book_id', 'qty')).forEach((r) => (m[r.book_id] = r.qty)); return m; }
  return req.session.cart || {};
}
async function count(req) {
  if (req.session.customerId) { const r = await db('cart_items').where({ customer_id: req.session.customerId }).sum({ n: 'qty' }).first(); return +r.n || 0; }
  return Object.values(req.session.cart || {}).reduce((a, b) => a + b, 0);
}
// after login: move guest cart into the customer's saved cart
async function mergeGuest(req, customerId) {
  const guest = req.session.cart || {};
  for (const [id, qty] of Object.entries(guest)) {
    const ex = await db('cart_items').where({ customer_id: customerId, book_id: +id }).first();
    if (ex) await db('cart_items').where({ id: ex.id }).update({ qty: Math.min(ex.qty + qty, 20), updated_at: now() });
    else await db('cart_items').insert({ customer_id: customerId, book_id: +id, qty, created_at: now(), updated_at: now() });
  }
  req.session.cart = {};
}
const clear = async (req) => { if (req.session.customerId) await db('cart_items').where({ customer_id: req.session.customerId }).del(); else req.session.cart = {}; };
module.exports = { qtyMap, lines, setQty, add, count, mergeGuest, clear };
