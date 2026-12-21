const router = require('express').Router();
const db = require('../db');
const cart = require('../services/cart');
const pricing = require('../services/pricing');
const orders = require('../services/orders');
const razorpay = require('../services/razorpay');
const settings = require('../services/settings');
const { wrap, requireCustomer, flash } = require('../middleware');
const U = require('../utils');

const wantsJson = (req) => req.accepts(['html', 'json']) === 'json';
const state = (req) => ({ delivery: req.session.delivery === 'express' ? 'express' : 'standard', coupon: req.session.coupon || null });

async function summary(req, payment) {
  const lines = await cart.lines(req); const st = state(req);
  const t = await pricing.totals(lines.filter((l) => l.qty > 0), { ...st, payment });
  if (t.couponError) { delete req.session.coupon; }
  return { lines, t, ...st };
}

router.get('/cart', wrap(async (req, res) => {
  const { lines, t, delivery, coupon } = await summary(req);
  const [std, exp] = lines.length ? await Promise.all([pricing.shippingFor(t.weight, 'standard', t.subtotal - t.discount), pricing.shippingFor(t.weight, 'express', t.subtotal - t.discount)]) : [{ charge: 0 }, { charge: 0 }];
  res.page('shop/cart', { lines, t, delivery, coupon, std, exp, title: 'Your cart', seo: { title: 'Shopping cart', noindex: true } });
}));

router.post('/cart/add', wrap(async (req, res) => {
  const r = await cart.add(req, U.int(req.body.bookId), Math.max(1, U.int(req.body.qty, 1)));
  const count = await cart.count(req);
  if (wantsJson(req)) return res.status(r.error ? 400 : 200).json({ ...r, count });
  if (r.error) flash(req, 'error', r.error);
  else if (req.body.buy_now) return res.redirect(req.cust ? '/checkout' : '/cart');
  else flash(req, 'success', r.capped ? 'Added — we only have limited copies in stock' : 'Added to your cart');
  res.redirect(req.body.back || req.get('referer') || '/cart');
}));
router.post('/cart/update', wrap(async (req, res) => {
  const id = U.int(req.body.bookId); const book = await db('books').where({ id }).first('stock');
  const qty = Math.max(0, Math.min(U.int(req.body.qty, 1), book ? book.stock : 0));
  await cart.setQty(req, id, qty);
  if (wantsJson(req)) return res.json({ ok: true, qty, count: await cart.count(req) });
  res.redirect('/cart');
}));
router.post('/cart/remove', wrap(async (req, res) => { await cart.setQty(req, U.int(req.body.bookId), 0); res.redirect('/cart'); }));
router.post('/cart/coupon', wrap(async (req, res) => {
  if (req.body.remove) { delete req.session.coupon; flash(req, 'info', 'Coupon removed'); return res.redirect('/cart'); }
  const lines = await cart.lines(req); const sub = U.round2(lines.reduce((a, l) => a + l.book.price * l.qty, 0));
  const r = await pricing.validateCoupon(req.body.code, sub);
  if (r.error) flash(req, 'error', r.error); else { req.session.coupon = r.coupon.code; flash(req, 'success', `Coupon ${r.coupon.code} applied — you save ${U.money(r.discount)}`); }
  res.redirect('/cart');
}));
router.post('/cart/delivery', (req, res) => { req.session.delivery = req.body.delivery === 'express' ? 'express' : 'standard'; res.redirect(req.body.back === 'checkout' ? '/checkout' : '/cart'); });

// ---------------- checkout ----------------
async function checkoutData(req, payment) {
  const s = await settings.all();
  const sm = await summary(req, payment);
  const addresses = await db('addresses').where({ customer_id: req.cust.id }).orderBy([{ column: 'is_default', order: 'desc' }, { column: 'id', order: 'desc' }]);
  return { ...sm, addresses, onlineOk: s.online_enabled === '1' && razorpay.enabled(), codOk: sm.t.codOk };
}
router.get('/checkout', requireCustomer, wrap(async (req, res) => {
  const d = await checkoutData(req, 'COD');
  if (!d.lines.length) return res.redirect('/cart');
  if (d.lines.some((l) => l.issue === 'out')) { flash(req, 'error', 'Please remove out-of-stock items from your cart'); return res.redirect('/cart'); }
  res.page('shop/checkout', { ...d, payment: d.codOk ? 'COD' : 'ONLINE', form: {}, title: 'Checkout', seo: { title: 'Checkout', noindex: true } });
}));

function readAddress(b) {
  const a = { name: String(b.name || '').trim(), phone: String(b.phone || '').replace(/[\s-]/g, ''), line1: String(b.line1 || '').trim(), line2: String(b.line2 || '').trim(), landmark: String(b.landmark || '').trim(), city: String(b.city || '').trim(), state: String(b.state || '').trim(), pincode: String(b.pincode || '').trim() };
  const errs = [];
  if (a.name.length < 2) errs.push('Enter the recipient name');
  if (!/^(\+91)?[6-9]\d{9}$/.test(a.phone)) errs.push('Enter a valid 10-digit mobile number');
  if (a.line1.length < 5) errs.push('Enter the house / street address');
  if (a.city.length < 2) errs.push('Enter the city'); if (!a.state) errs.push('Select the state');
  if (!/^\d{6}$/.test(a.pincode)) errs.push('Enter a valid 6-digit PIN code');
  return { a, errs };
}
router.post('/checkout', requireCustomer, wrap(async (req, res) => {
  const payment = req.body.payment === 'ONLINE' ? 'ONLINE' : 'COD';
  const fail = async (msg, form) => { flash(req, 'error', msg); const d = await checkoutData(req, payment); return res.status(400).page('shop/checkout', { ...d, payment, form: form || req.body, title: 'Checkout', seo: { title: 'Checkout', noindex: true } }); };
  const d = await checkoutData(req, payment);
  const lines = d.lines.filter((l) => l.qty > 0);
  if (!lines.length) return res.redirect('/cart');
  if (d.lines.some((l) => l.issue)) return fail('Some items in your cart are out of stock or limited — please review your cart.');
  let address;
  if (req.body.address_id && req.body.address_id !== 'new') {
    address = await db('addresses').where({ id: U.int(req.body.address_id), customer_id: req.cust.id }).first();
    if (!address) return fail('Please choose a delivery address');
  } else {
    const { a, errs } = readAddress(req.body); if (errs.length) return fail(errs[0]);
    address = a;
    if (U.bool(req.body.save_address) || !d.addresses.length) { await db('addresses').insert({ ...a, customer_id: req.cust.id, is_default: !d.addresses.length, created_at: U.now(), updated_at: U.now() }); }
  }
  if (payment === 'COD' && !d.codOk) return fail('Cash on Delivery isn’t available for this order');
  if (payment === 'ONLINE' && !d.onlineOk) return fail('Online payment is not available right now');
  let order;
  try { order = await orders.create({ customer: req.cust, lines, address, delivery: d.delivery, payment, couponCode: d.coupon, note: String(req.body.note || '').slice(0, 500) }); }
  catch (e) { if (e.user) return fail(e.message); throw e; }
  delete req.session.coupon;
  if (payment === 'COD') { orders.emailPlaced(order.id).catch(() => {}); return res.redirect('/order/success/' + order.orderNo); }
  res.redirect('/pay/' + order.orderNo);
}));

// ---------------- online payment (Razorpay) ----------------
const ownOrder = (req, no) => db('orders').where({ order_no: no, customer_id: req.cust.id }).first();
router.get('/pay/:no', requireCustomer, wrap(async (req, res, next) => {
  const o = await ownOrder(req, req.params.no); if (!o) return next();
  if (o.status !== 'pending_payment') return res.redirect('/account/orders/' + o.order_no);
  if (!razorpay.enabled()) return next();
  if (!o.rzp_order_id) { const r = await razorpay.createOrder(o.total, o.order_no); o.rzp_order_id = r.id; await db('orders').where({ id: o.id }).update({ rzp_order_id: r.id }); }
  res.page('shop/pay', { o, keyId: razorpay.keyId, title: 'Complete payment', seo: { title: 'Payment', noindex: true } });
}));
router.post('/payment/razorpay/verify', requireCustomer, wrap(async (req, res) => {
  const { order_no, razorpay_order_id, razorpay_payment_id, razorpay_signature } = req.body;
  const o = await ownOrder(req, order_no);
  if (!o || o.rzp_order_id !== razorpay_order_id || !razorpay.verify(razorpay_order_id, razorpay_payment_id, razorpay_signature)) return res.status(400).json({ error: 'Payment verification failed. If money was deducted, it will be refunded automatically.' });
  if (o.status === 'pending_payment') {
    await db('orders').where({ id: o.id }).update({ status: 'placed', payment_status: 'PAID', rzp_payment_id: razorpay_payment_id, updated_at: U.now() });
    await orders.history(o.id, 'placed', 'Online payment received (' + razorpay_payment_id + ')', 'Customer');
    orders.emailPlaced(o.id).catch(() => {});
  }
  res.json({ ok: true, redirect: '/order/success/' + o.order_no });
}));

router.get('/order/success/:no', requireCustomer, wrap(async (req, res, next) => {
  const o = await ownOrder(req, req.params.no); if (!o) return next();
  res.page('shop/success', { o, title: 'Order placed', seo: { title: 'Order placed', noindex: true } });
}));

module.exports = router;
