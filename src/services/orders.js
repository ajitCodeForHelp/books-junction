const db = require('../db');
const pricing = require('./pricing');
const mailer = require('./mailer');
const settings = require('./settings');
const cfg = require('../config');
const { now, istDate, money, esc, round2 } = require('../utils');

const OPEN = ['pending_payment', 'placed', 'confirmed', 'packed']; // can still be cancelled
const orderNo = (id, prefix) => prefix + String(id).padStart(10, '0');

async function create({ customer, lines, address, delivery, payment, couponCode, note }) {
  const s = await settings.all();
  const t = await pricing.totals(lines, { delivery, coupon: couponCode, payment });
  if (t.couponError) { const e = new Error(t.couponError); e.user = true; throw e; }
  if (payment === 'COD' && !t.codOk) { const e = new Error('Cash on Delivery is not available for this order'); e.user = true; throw e; }
  const ts = now();
  return db.transaction(async (trx) => {
    for (const l of lines) {
      const n = await trx('books').where('id', l.book.id).andWhere('stock', '>=', l.qty).update({ stock: trx.raw('stock - ?', [l.qty]), sold_count: trx.raw('sold_count + ?', [l.qty]) });
      if (!n) { const e = new Error(`Sorry, "${l.book.title}" just went out of stock or has fewer copies than you asked for.`); e.user = true; throw e; }
    }
    if (t.coupon) {
      const q = trx('coupons').where('id', t.coupon.id);
      if (t.coupon.usage_limit) q.andWhere('used_count', '<', t.coupon.usage_limit);
      if (!(await q.update({ used_count: trx.raw('used_count + 1') }))) { const e = new Error('This coupon has just been fully redeemed'); e.user = true; throw e; }
    }
    const [id] = await trx('orders').insert({
      order_no: 'tmp' + Math.random().toString(36).slice(2, 12), customer_id: customer.id,
      status: payment === 'ONLINE' ? 'pending_payment' : 'placed', payment_method: payment, payment_status: 'PENDING', delivery_type: t.delivery,
      subtotal: t.subtotal, discount: t.discount, coupon_code: t.coupon ? t.coupon.code : null, shipping_charge: t.shipping, cod_charge: t.cod, total: t.total,
      total_weight: t.weight, item_count: t.itemCount,
      ship_name: address.name, ship_phone: address.phone, ship_line1: address.line1, ship_line2: address.line2, ship_landmark: address.landmark,
      ship_city: address.city, ship_state: address.state, ship_pincode: address.pincode, customer_note: note || null,
      created_date: istDate(), created_at: ts, updated_at: ts,
    });
    const no = orderNo(id, s.order_prefix || 'ORD-');
    await trx('orders').where({ id }).update({ order_no: no });
    await trx('order_items').insert(lines.map((l) => ({ order_id: id, book_id: l.book.id, title: l.book.title, slug: l.book.slug, image: l.book.image, price: l.book.price, mrp: l.book.mrp, qty: l.qty, weight_grams: l.book.weight_grams })));
    await trx('order_history').insert({ order_id: id, status: payment === 'ONLINE' ? 'pending_payment' : 'placed', note: payment === 'ONLINE' ? 'Awaiting online payment' : 'Order placed (Cash on Delivery)', by_name: 'Customer', created_at: ts });
    await trx('cart_items').where({ customer_id: customer.id }).del();
    return { id, orderNo: no, total: t.total };
  });
}

async function history(orderId, status, note, by) { await db('order_history').insert({ order_id: orderId, status, note, by_name: by || 'System', created_at: now() }); }

async function restock(trx, orderId) {
  const items = await trx('order_items').where({ order_id: orderId });
  for (const i of items) if (i.book_id) await trx('books').where({ id: i.book_id }).update({ stock: trx.raw('stock + ?', [i.qty]), sold_count: trx.raw('case when sold_count >= ? then sold_count - ? else 0 end', [i.qty, i.qty]) });
  return items.map((i) => i.book_id).filter(Boolean);
}

// Moves an order to a new status with all side effects. Returns {error} or {ok}.
async function setStatus(orderId, status, { by, note } = {}) {
  const o = await db('orders').where({ id: orderId }).first();
  if (!o) return { error: 'Order not found' };
  if (o.status === status) return { ok: true, same: true };
  if (['cancelled', 'returned'].includes(o.status) && !['placed'].includes(status)) return { error: `Order is already ${o.status}` };
  let restocked = [];
  const upd = { status, updated_at: now() };
  if (status === 'cancelled') {
    if (!OPEN.includes(o.status)) return { error: 'A shipped or delivered order can’t be cancelled — mark it as Returned instead' };
    await db.transaction(async (trx) => {
      restocked = await restock(trx, o.id);
      if (o.coupon_code) await trx('coupons').whereRaw('upper(code) = ?', [o.coupon_code.toUpperCase()]).where('used_count', '>', 0).update({ used_count: trx.raw('used_count - 1') });
    });
    if (o.payment_status === 'PAID') upd.payment_status = 'REFUND_DUE';
  }
  if (status === 'returned') restocked = await db.transaction((trx) => restock(trx, o.id));
  if (status === 'shipped') upd.shipped_at = now();
  if (status === 'delivered' && o.payment_method === 'COD') upd.payment_status = 'PAID';
  await db('orders').where({ id: o.id }).update(upd);
  await history(o.id, status, note, by);
  if (restocked.length) await Promise.all(restocked.map((b) => onRestock(b)));
  if (status === 'shipped' || status === 'cancelled') emailStatus(o.id, status).catch(() => {});
  return { ok: true };
}

async function assignTracking(orderId, courierId, trackingNo, by) {
  const o = await db('orders').where({ id: orderId }).first();
  if (!o) return { error: 'Order not found' };
  if (['cancelled', 'returned', 'pending_payment'].includes(o.status)) return { error: `order is ${o.status.replace('_', ' ')}` };
  const c = await db('couriers').where({ id: courierId }).first();
  if (!c) return { error: 'Select a courier partner' };
  if (!String(trackingNo || '').trim()) return { error: 'Enter the tracking ID' };
  await db('orders').where({ id: orderId }).update({ courier_id: c.id, tracking_no: String(trackingNo).trim(), updated_at: now() });
  await history(orderId, 'tracking', `${c.name}: ${String(trackingNo).trim()}`, by);
  if (['placed', 'confirmed', 'packed'].includes(o.status)) await setStatus(orderId, 'shipped', { by, note: 'Handed to ' + c.name });
  return { ok: true };
}

// when stock comes back: flag waiting notify-requests, e-mail those with an address
async function onRestock(bookId) {
  const book = await db('books').where({ id: bookId }).first('id', 'title', 'slug', 'stock');
  if (!book || book.stock <= 0) return;
  const waiting = await db('notify_requests').where({ book_id: bookId, status: 'waiting' });
  if (!waiting.length) return;
  for (const r of waiting) {
    let sent = false;
    if (mailer.enabled && r.email) sent = await mailer.send(r.email, `Back in stock: ${book.title}`, `<p>Hi ${esc(r.name || 'there')},</p><p><strong>${esc(book.title)}</strong> is back in stock at Books Junction.</p><p><a href="${cfg.siteUrl}/book/${book.slug}">Buy it now</a> — copies are limited.</p>`);
    await db('notify_requests').where({ id: r.id }).update(sent ? { status: 'notified', notified_at: now() } : { status: 'available' });
  }
}

const itemsTable = (items) => `<table cellpadding="6" style="border-collapse:collapse;width:100%">${items.map((i) => `<tr><td>${esc(i.title)} × ${i.qty}</td><td align="right">${money(i.price * i.qty)}</td></tr>`).join('')}</table>`;
async function emailPlaced(orderId) {
  const o = await db('orders as o').join('customers as c', 'c.id', 'o.customer_id').where('o.id', orderId).first('o.*', 'c.email', 'c.name as cname');
  if (!o) return; const items = await db('order_items').where({ order_id: orderId });
  await mailer.send(o.email, `Order ${o.order_no} confirmed — Books Junction`, `<p>Hi ${esc(o.cname)}, thanks for your order!</p><p><strong>${o.order_no}</strong></p>${itemsTable(items)}<p>Delivery: ${money(o.shipping_charge)}${o.cod_charge ? ' · COD: ' + money(o.cod_charge) : ''}${o.discount ? ' · Discount: -' + money(o.discount) : ''}<br><strong>Total: ${money(o.total)}</strong> (${o.payment_method === 'COD' ? 'Pay on delivery' : 'Paid online'})</p><p><a href="${cfg.siteUrl}/account/orders/${o.order_no}">View your order</a></p>`);
}
async function emailStatus(orderId, status) {
  const o = await db('orders as o').join('customers as c', 'c.id', 'o.customer_id').leftJoin('couriers as k', 'k.id', 'o.courier_id').where('o.id', orderId).first('o.*', 'c.email', 'c.name as cname', 'k.name as courier');
  if (!o) return;
  const body = status === 'shipped' ? `<p>Your order <strong>${o.order_no}</strong> is on its way${o.courier ? ' via <strong>' + esc(o.courier) + '</strong>' : ''}.</p>${o.tracking_no ? '<p>Tracking number: <strong>' + esc(o.tracking_no) + '</strong></p>' : ''}<p><a href="${cfg.siteUrl}/account/orders/${o.order_no}">Track your order</a></p>` : `<p>Your order <strong>${o.order_no}</strong> has been cancelled.</p>`;
  await mailer.send(o.email, `Order ${o.order_no} ${status}`, `<p>Hi ${esc(o.cname)},</p>${body}`);
}

// Online-payment orders that never got paid release their stock after 45 minutes
async function releaseStalePending() {
  const cutoff = new Date(Date.now() - 45 * 60e3).toISOString().slice(0, 19).replace('T', ' ');
  const stale = await db('orders').where({ status: 'pending_payment' }).where('created_at', '<', cutoff).select('id');
  for (const o of stale) await setStatus(o.id, 'cancelled', { by: 'System', note: 'Online payment not completed' });
}
module.exports = { create, setStatus, assignTracking, onRestock, emailPlaced, releaseStalePending, history, OPEN };
