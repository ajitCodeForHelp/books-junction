const router = require('express').Router();
const db = require('../../db');
const U = require('../../utils');
const { wrap, can, flash } = require('../../middleware');

router.get('/customers', can('customers.view'), wrap(async (req, res) => {
  const page = Math.max(1, U.int(req.query.page, 1)), per = 25, q = String(req.query.q || '').trim();
  const mk = () => { const x = db('customers as c'); if (q) x.where((w) => w.where('c.name', 'like', `%${q}%`).orWhere('c.email', 'like', `%${q}%`).orWhere('c.phone', 'like', `%${q}%`)); return x; };
  const total = +(await mk().count({ n: 'c.id' }).first()).n;
  const rows = await mk().select('c.*', db.raw("(select count(*) from orders o where o.customer_id = c.id and o.status not in ('pending_payment','cancelled')) as orders_count"), db.raw("(select coalesce(sum(total),0) from orders o where o.customer_id = c.id and o.status not in ('pending_payment','cancelled','returned')) as spent")).orderBy('c.id', 'desc').limit(per).offset((page - 1) * per);
  if (req.query.export === 'csv') { res.set({ 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': 'attachment; filename="customers.csv"' }); return res.send('\ufeff' + ['Name,Email,Phone,Orders,Total spent,Joined'].concat(rows.map((c) => [c.name, c.email, c.phone, c.orders_count, c.spent, c.created_at].map(U.csvCell).join(','))).join('\n')); }
  res.page('admin/customers', { rows, q, page, pages: Math.ceil(total / per), total, title: 'Customers', nav: 'customers' });
}));
router.get('/customers/:id', can('customers.view'), wrap(async (req, res, next) => {
  const c = await db('customers').where({ id: U.int(req.params.id) }).first(); if (!c) return next();
  const [addresses, ords, cartItems, wish] = await Promise.all([
    db('addresses').where({ customer_id: c.id }), db('orders').where({ customer_id: c.id }).whereNot('status', 'pending_payment').orderBy('id', 'desc').limit(50),
    db('cart_items as ci').join('books as b', 'b.id', 'ci.book_id').where('ci.customer_id', c.id).select('b.title', 'b.price', 'b.stock', 'ci.qty'),
    db('wishlist').where({ customer_id: c.id }).count({ n: 'id' }).first()]);
  res.page('admin/customer', { c, addresses, ords, cartItems, wishCount: wish.n, title: c.name, nav: 'customers' });
}));
router.post('/customers/:id/toggle', can('customers.edit'), wrap(async (req, res) => {
  const c = await db('customers').where({ id: U.int(req.params.id) }).first();
  if (c) { await db('customers').where({ id: c.id }).update({ active: !c.active }); flash(req, 'success', c.active ? 'Customer blocked from logging in' : 'Customer re-activated'); }
  res.redirect('/admin/customers/' + req.params.id);
}));

// Carts customers filled but never ordered
router.get('/carts', can('carts.view'), wrap(async (req, res) => {
  const rows = await db('cart_items as ci').join('customers as c', 'c.id', 'ci.customer_id').join('books as b', 'b.id', 'ci.book_id')
    .groupBy('c.id', 'c.name', 'c.email', 'c.phone').select('c.id', 'c.name', 'c.email', 'c.phone').sum({ qty: 'ci.qty' }).select(db.raw('sum(ci.qty * b.price) as value')).max({ updated: 'ci.updated_at' }).orderBy('updated', 'desc').limit(300);
  const items = rows.length ? await db('cart_items as ci').join('books as b', 'b.id', 'ci.book_id').whereIn('ci.customer_id', rows.map((r) => r.id)).select('ci.customer_id', 'b.title', 'b.price', 'b.stock', 'ci.qty') : [];
  rows.forEach((r) => (r.items = items.filter((i) => i.customer_id === r.id)));
  if (req.query.export === 'csv') { res.set({ 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': 'attachment; filename="abandoned-carts.csv"' }); return res.send('\ufeff' + ['Customer,Email,Phone,Items,Cart value,Last activity,Books'].concat(rows.map((r) => [r.name, r.email, r.phone, r.qty, r.value, r.updated, r.items.map((i) => `${i.title} x${i.qty}`).join('; ')].map(U.csvCell).join(','))).join('\n')); }
  res.page('admin/carts', { rows, total: rows.reduce((a, r) => a + r.value, 0), title: 'Customer carts', nav: 'carts' });
}));

// Out-of-stock "notify me" requests
router.get('/notify', can('notify.view'), wrap(async (req, res) => {
  const status = req.query.status || 'open';
  const x = db('notify_requests as n').join('books as b', 'b.id', 'n.book_id');
  if (status === 'open') x.whereIn('n.status', ['waiting', 'available']); else if (status !== 'all') x.where('n.status', status);
  const rows = await x.select('n.*', 'b.title', 'b.slug', 'b.stock').orderBy('n.id', 'desc').limit(500);
  const top = await db('notify_requests as n').join('books as b', 'b.id', 'n.book_id').whereIn('n.status', ['waiting', 'available']).groupBy('b.id', 'b.title', 'b.stock').select('b.id', 'b.title', 'b.stock').count({ n: 'n.id' }).orderBy('n', 'desc').limit(8);
  res.page('admin/notify', { rows, top, status, title: 'Notify requests', nav: 'notify' });
}));
router.post('/notify/:id/done', can('notify.edit'), wrap(async (req, res) => { await db('notify_requests').where({ id: U.int(req.params.id) }).update({ status: 'notified', notified_at: U.now() }); res.redirect(req.get('referer') || '/admin/notify'); }));
router.post('/notify/:id/delete', can('notify.edit'), wrap(async (req, res) => { await db('notify_requests').where({ id: U.int(req.params.id) }).del(); res.redirect(req.get('referer') || '/admin/notify'); }));

// Reviews moderation
async function recalc(bookId) {
  const r = await db('reviews').where({ book_id: bookId, approved: true }).avg({ a: 'rating' }).count({ n: 'id' }).first();
  await db('books').where({ id: bookId }).update({ rating_avg: Math.round((+r.a || 0) * 100) / 100, rating_count: +r.n });
}
router.get('/reviews', can('content.view'), wrap(async (req, res) => {
  const f = req.query.f || 'pending';
  const x = db('reviews as r').join('books as b', 'b.id', 'r.book_id').join('customers as c', 'c.id', 'r.customer_id');
  if (f === 'pending') x.where('r.approved', false); else if (f === 'approved') x.where('r.approved', true);
  const rows = await x.select('r.*', 'b.title as book_title', 'b.slug', 'c.name').orderBy('r.id', 'desc').limit(200);
  res.page('admin/reviews', { rows, f, title: 'Reviews', nav: 'reviews' });
}));
router.post('/reviews/:id/:act', can('content.edit'), wrap(async (req, res) => {
  const r = await db('reviews').where({ id: U.int(req.params.id) }).first();
  if (r) { if (req.params.act === 'delete') await db('reviews').where({ id: r.id }).del(); else await db('reviews').where({ id: r.id }).update({ approved: req.params.act === 'approve' }); await recalc(r.book_id); }
  res.redirect(req.get('referer') || '/admin/reviews');
}));
module.exports = router;
