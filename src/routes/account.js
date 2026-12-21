const router = require('express').Router();
const bcrypt = require('bcryptjs');
const { rateLimit } = require('express-rate-limit');
const db = require('../db');
const cart = require('../services/cart');
const orders = require('../services/orders');
const catalog = require('../services/catalog');
const { wrap, requireCustomer, flash } = require('../middleware');
const U = require('../utils');

const limiter = rateLimit({ windowMs: 15 * 60e3, limit: 15, standardHeaders: true, legacyHeaders: false, message: 'Too many attempts. Please try again in a few minutes.' });
const safeNext = (u) => (typeof u === 'string' && u.startsWith('/') && !u.startsWith('//') ? u : '/');
const isEmail = (e) => /^\S+@\S+\.\S+$/.test(e);

async function loginCustomer(req, c) {
  const next = safeNext(req.session.returnTo); const guest = req.session.cart; const csrf = req.session.csrf;
  await new Promise((r) => req.session.regenerate(r));
  req.session.csrf = csrf; req.session.customerId = c.id; req.session.cart = guest || {};
  await cart.mergeGuest(req, c.id);
  await db('customers').where({ id: c.id }).update({ last_login: U.now() });
  return next;
}
router.get('/login', (req, res) => { if (req.cust) return res.redirect(safeNext(req.query.next) || '/account'); if (req.query.next) req.session.returnTo = safeNext(req.query.next); res.page('shop/login', { mode: 'login', form: {}, title: 'Login', seo: { title: 'Login or sign up', noindex: true } }); });
router.post('/login', limiter, wrap(async (req, res) => {
  const email = String(req.body.email || '').trim().toLowerCase();
  const c = await db('customers').where({ email }).first();
  if (!c || !c.active || !bcrypt.compareSync(String(req.body.password || ''), c.password_hash)) { flash(req, 'error', 'Incorrect e-mail or password'); return res.status(401).page('shop/login', { mode: 'login', form: { email }, title: 'Login', seo: { title: 'Login', noindex: true } }); }
  res.redirect(await loginCustomer(req, c));
}));
router.post('/register', limiter, wrap(async (req, res) => {
  const f = { name: String(req.body.name || '').trim(), email: String(req.body.email || '').trim().toLowerCase(), phone: String(req.body.phone || '').replace(/[\s-]/g, '') };
  const pw = String(req.body.password || '');
  const err = f.name.length < 2 ? 'Enter your name' : !isEmail(f.email) ? 'Enter a valid e-mail' : !/^(\+91)?[6-9]\d{9}$/.test(f.phone) ? 'Enter a valid 10-digit mobile number' : pw.length < 8 ? 'Password must be at least 8 characters' : pw !== req.body.password2 ? 'Passwords do not match' : (await db('customers').where({ email: f.email }).first()) ? 'An account with this e-mail already exists — please log in' : null;
  if (err) { flash(req, 'error', err); return res.status(400).page('shop/login', { mode: 'register', form: f, title: 'Sign up', seo: { title: 'Sign up', noindex: true } }); }
  const [id] = await db('customers').insert({ ...f, password_hash: bcrypt.hashSync(pw, 10), active: true, created_at: U.now(), updated_at: U.now() });
  res.redirect(await loginCustomer(req, { id }));
}));
router.post('/logout', (req, res) => { const csrf = req.session.csrf; req.session.destroy(() => res.redirect('/')); });

// ---------------- account (login required) ----------------
router.use('/account', requireCustomer);
router.get('/account', wrap(async (req, res) => {
  const [recent, stats] = await Promise.all([
    db('orders').where({ customer_id: req.cust.id }).whereNot('status', 'pending_payment').orderBy('id', 'desc').limit(3),
    db('orders').where({ customer_id: req.cust.id }).whereNotIn('status', ['pending_payment', 'cancelled']).count({ n: 'id' }).sum({ s: 'total' }).first(),
  ]);
  res.page('shop/account', { tab: 'profile', recent, stats, title: 'My account', seo: { title: 'My account', noindex: true } });
}));
router.post('/account', wrap(async (req, res) => {
  const name = String(req.body.name || '').trim(), phone = String(req.body.phone || '').replace(/[\s-]/g, '');
  if (name.length < 2 || !/^(\+91)?[6-9]\d{9}$/.test(phone)) flash(req, 'error', 'Enter a valid name and 10-digit mobile number');
  else { await db('customers').where({ id: req.cust.id }).update({ name, phone, updated_at: U.now() }); flash(req, 'success', 'Profile updated'); }
  res.redirect('/account');
}));
router.post('/account/password', limiter, wrap(async (req, res) => {
  const c = await db('customers').where({ id: req.cust.id }).first(); const pw = String(req.body.password || '');
  if (!bcrypt.compareSync(String(req.body.current || ''), c.password_hash)) flash(req, 'error', 'Current password is incorrect');
  else if (pw.length < 8) flash(req, 'error', 'New password must be at least 8 characters');
  else { await db('customers').where({ id: c.id }).update({ password_hash: bcrypt.hashSync(pw, 10) }); flash(req, 'success', 'Password changed'); }
  res.redirect('/account');
}));

router.get('/account/orders', wrap(async (req, res) => {
  const page = Math.max(1, U.int(req.query.page, 1)); const per = 10;
  const base = () => db('orders').where({ customer_id: req.cust.id }).whereNot('status', 'pending_payment');
  const total = +(await base().count({ n: 'id' }).first()).n;
  const list = await base().orderBy('id', 'desc').limit(per).offset((page - 1) * per);
  const items = list.length ? await db('order_items').whereIn('order_id', list.map((o) => o.id)) : [];
  list.forEach((o) => (o.items = items.filter((i) => i.order_id === o.id)));
  res.page('shop/orders', { tab: 'orders', list, page, pages: Math.ceil(total / per), title: 'My orders', seo: { title: 'My orders', noindex: true } });
}));
router.get('/account/orders/:no', wrap(async (req, res, next) => {
  const o = await db('orders as o').leftJoin('couriers as c', 'c.id', 'o.courier_id').where({ 'o.order_no': req.params.no, 'o.customer_id': req.cust.id }).first('o.*', 'c.name as courier', 'c.tracking_url');
  if (!o) return next();
  const [items, hist] = await Promise.all([db('order_items').where({ order_id: o.id }), db('order_history').where({ order_id: o.id }).whereNot('status', 'tracking').orderBy('id')]);
  res.page('shop/order', { tab: 'orders', o, items, hist, canCancel: ['pending_payment', 'placed', 'confirmed'].includes(o.status), title: o.order_no, seo: { title: o.order_no, noindex: true } });
}));
// "Track order": send the customer to the courier's own tracking page (they paste the tracking number there)
router.get('/account/orders/:no/track', wrap(async (req, res, next) => {
  const o = await db('orders as o').leftJoin('couriers as c', 'c.id', 'o.courier_id').where({ 'o.order_no': req.params.no, 'o.customer_id': req.cust.id }).first('o.order_no', 'o.tracking_no', 'c.name as courier', 'c.tracking_url');
  if (!o) return next();
  if (!o.tracking_no) { flash(req, 'info', 'Your order has not been handed to the courier yet. Tracking details will appear here once it ships.'); return res.redirect('/account/orders/' + o.order_no); }
  if (!o.tracking_url) { flash(req, 'info', `Use tracking number ${o.tracking_no} on the ${o.courier} website or call them for status.`); return res.redirect('/account/orders/' + o.order_no); }
  const url = o.tracking_url.includes('{tracking}') ? o.tracking_url.replace('{tracking}', encodeURIComponent(o.tracking_no)) : o.tracking_url;
  if (!/^https?:\/\//i.test(url)) return res.redirect('/account/orders/' + o.order_no);
  res.redirect(url);
}));
router.post('/account/orders/:no/cancel', wrap(async (req, res, next) => {
  const o = await db('orders').where({ order_no: req.params.no, customer_id: req.cust.id }).first(); if (!o) return next();
  const r = await orders.setStatus(o.id, 'cancelled', { by: 'Customer', note: String(req.body.reason || 'Cancelled by customer').slice(0, 200) });
  flash(req, r.error ? 'error' : 'success', r.error || 'Your order has been cancelled'); res.redirect('/account/orders/' + o.order_no);
}));

// addresses
router.get('/account/addresses', wrap(async (req, res) => {
  const list = await db('addresses').where({ customer_id: req.cust.id }).orderBy([{ column: 'is_default', order: 'desc' }, { column: 'id', order: 'desc' }]);
  const edit = req.query.edit ? list.find((a) => a.id === U.int(req.query.edit)) : null;
  res.page('shop/addresses', { tab: 'addresses', list, edit: edit || {}, title: 'My addresses', seo: { title: 'My addresses', noindex: true } });
}));
router.post('/account/addresses', wrap(async (req, res) => {
  const b = req.body; const a = { name: String(b.name || '').trim(), phone: String(b.phone || '').replace(/[\s-]/g, ''), line1: String(b.line1 || '').trim(), line2: String(b.line2 || '').trim(), landmark: String(b.landmark || '').trim(), city: String(b.city || '').trim(), state: String(b.state || '').trim(), pincode: String(b.pincode || '').trim() };
  const err = a.name.length < 2 ? 'Enter the name' : !/^(\+91)?[6-9]\d{9}$/.test(a.phone) ? 'Enter a valid mobile number' : a.line1.length < 5 ? 'Enter the address' : !a.city ? 'Enter the city' : !a.state ? 'Select the state' : !/^\d{6}$/.test(a.pincode) ? 'Enter a valid 6-digit PIN code' : null;
  if (err) { flash(req, 'error', err); return res.redirect('/account/addresses' + (b.id ? '?edit=' + U.int(b.id) : '')); }
  const count = +(await db('addresses').where({ customer_id: req.cust.id }).count({ n: 'id' }).first()).n;
  const makeDefault = U.bool(b.is_default) || count === 0;
  if (makeDefault) await db('addresses').where({ customer_id: req.cust.id }).update({ is_default: false });
  if (b.id) await db('addresses').where({ id: U.int(b.id), customer_id: req.cust.id }).update({ ...a, ...(makeDefault ? { is_default: true } : {}), updated_at: U.now() });
  else await db('addresses').insert({ ...a, customer_id: req.cust.id, is_default: makeDefault, created_at: U.now(), updated_at: U.now() });
  flash(req, 'success', 'Address saved'); res.redirect('/account/addresses');
}));
router.post('/account/addresses/:id/delete', wrap(async (req, res) => { await db('addresses').where({ id: U.int(req.params.id), customer_id: req.cust.id }).del(); flash(req, 'success', 'Address removed'); res.redirect('/account/addresses'); }));
router.post('/account/addresses/:id/default', wrap(async (req, res) => {
  await db('addresses').where({ customer_id: req.cust.id }).update({ is_default: false });
  await db('addresses').where({ id: U.int(req.params.id), customer_id: req.cust.id }).update({ is_default: true }); res.redirect('/account/addresses');
}));

router.get('/account/wishlist', wrap(async (req, res) => {
  const items = await catalog.cards((q) => q.join('wishlist as w', 'w.book_id', 'b.id').where('w.customer_id', req.cust.id).orderBy('w.id', 'desc'));
  res.page('shop/wishlist', { tab: 'wishlist', items, title: 'My wishlist', seo: { title: 'My wishlist', noindex: true } });
}));
module.exports = router;
