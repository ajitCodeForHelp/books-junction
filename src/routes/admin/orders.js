const router = require('express').Router();
const db = require('../../db');
const U = require('../../utils');
const orders = require('../../services/orders');
const { wrap, can, flash } = require('../../middleware');

const STATUSES = ['pending_payment', ...U.ORDER_STATUSES];
function filtered(req) {
  const { q = '', status = '', pay = '', pstatus = '', courier = '', from = '', to = '', delivery = '' } = req.query;
  const x = db('orders as o').join('customers as c', 'c.id', 'o.customer_id').leftJoin('couriers as k', 'k.id', 'o.courier_id');
  if (status) x.where('o.status', status); else x.whereNot('o.status', 'pending_payment');
  if (pay) x.where('o.payment_method', pay); if (pstatus) x.where('o.payment_status', pstatus); if (delivery) x.where('o.delivery_type', delivery);
  if (courier === 'none') x.whereNull('o.courier_id'); else if (courier) x.where('o.courier_id', U.int(courier));
  if (/^\d{4}-\d{2}-\d{2}$/.test(from)) x.where('o.created_date', '>=', from); if (/^\d{4}-\d{2}-\d{2}$/.test(to)) x.where('o.created_date', '<=', to);
  const t = q.trim(); if (t) x.where((w) => w.where('o.order_no', 'like', `%${t}%`).orWhere('o.tracking_no', 'like', `%${t}%`).orWhere('c.name', 'like', `%${t}%`).orWhere('c.phone', 'like', `%${t}%`).orWhere('o.ship_phone', 'like', `%${t}%`).orWhere('c.email', 'like', `%${t}%`).orWhere('o.ship_pincode', t));
  return x;
}
const COLS = ['o.*', 'c.name as cust_name', 'c.phone as cust_phone', 'c.email as cust_email', 'k.name as courier'];

router.get('/orders', can('orders.view'), wrap(async (req, res) => {
  const page = Math.max(1, U.int(req.query.page, 1)); const per = req.query.print || req.query.export ? 5000 : 25;
  const total = +(await filtered(req).count({ n: 'o.id' }).first()).n;
  const rows = await filtered(req).select(COLS).orderBy('o.id', 'desc').limit(per).offset((page - 1) * per);
  if (req.query.export === 'csv') {
    const head = ['Order ID', 'Date (IST)', 'Customer', 'Phone', 'Email', 'Items', 'Subtotal', 'Discount', 'Shipping', 'COD charge', 'Total', 'Payment', 'Payment status', 'Delivery', 'Status', 'Courier', 'Tracking ID', 'Address', 'City', 'State', 'PIN'];
    const lines = [head.join(',')].concat(rows.map((o) => [o.order_no, U.fmtDateTime(o.created_at), o.ship_name, o.ship_phone, o.cust_email, o.item_count, o.subtotal, o.discount, o.shipping_charge, o.cod_charge, o.total, o.payment_method, o.payment_status, o.delivery_type, o.status, o.courier || '', o.tracking_no || '', [o.ship_line1, o.ship_line2, o.ship_landmark].filter(Boolean).join(', '), o.ship_city, o.ship_state, o.ship_pincode].map(U.csvCell).join(',')));
    res.set({ 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="orders-${U.istDate()}.csv"` }); return res.send('\ufeff' + lines.join('\n'));
  }
  const [couriers, counts] = await Promise.all([db('couriers').where('is_active', true).orderBy('name'), db('orders').select('status').count({ n: 'id' }).groupBy('status')]);
  res.page(req.query.print ? 'admin/orders_print' : 'admin/orders', { rows, total, page, pages: Math.ceil(total / per), couriers, counts: Object.fromEntries(counts.map((c) => [c.status, c.n])), STATUSES, f: req.query, bare: !!req.query.print, title: 'Orders', nav: 'orders' });
}));

// Bulk "add tracking" — the modal with Order ID / Tracking ID / Courier partner rows
router.post('/orders/assign', can('orders.edit'), wrap(async (req, res) => {
  const ids = [].concat(req.body.order_id || []), tr = [].concat(req.body.tracking || []), co = [].concat(req.body.courier || []);
  let ok = 0; const errs = [];
  for (let i = 0; i < ids.length; i++) {
    const o = await db('orders').where({ id: U.int(ids[i]) }).first('order_no');
    const r = await orders.assignTracking(U.int(ids[i]), U.int(co[i]), tr[i], req.staff.name);
    if (r.ok) ok++; else errs.push(`${o ? o.order_no : ids[i]}: ${r.error}`);
  }
  if (ok) flash(req, errs.length ? 'info' : 'success', `Tracking assigned to ${ok} order${ok > 1 ? 's' : ''} and marked as shipped.${errs.length ? ' Problems — ' + errs.join('; ') : ''}`);
  else flash(req, 'error', errs.join('; ') || 'Nothing to save');
  res.redirect(req.body.back || '/admin/orders');
}));
router.post('/orders/bulk-status', can('orders.edit'), wrap(async (req, res) => {
  const ids = [].concat(req.body.ids || []).map(Number).filter(Boolean); let ok = 0; const errs = [];
  if (!STATUSES.includes(req.body.status)) { flash(req, 'error', 'Choose a status'); return res.redirect(req.body.back || '/admin/orders'); }
  for (const id of ids) { const r = await orders.setStatus(id, req.body.status, { by: req.staff.name }); r.error ? errs.push(r.error) : ok++; }
  flash(req, errs.length ? 'info' : 'success', `${ok} order${ok === 1 ? '' : 's'} updated${errs.length ? ' — ' + [...new Set(errs)].join('; ') : ''}`); res.redirect(req.body.back || '/admin/orders');
}));

router.get('/orders/invoices', can('orders.view'), wrap(async (req, res) => {
  const ids = String(req.query.ids || '').split(',').map(Number).filter(Boolean).slice(0, 100);
  const list = await db('orders as o').join('customers as c', 'c.id', 'o.customer_id').leftJoin('couriers as k', 'k.id', 'o.courier_id').whereIn('o.id', ids).select('o.*', 'c.email as cust_email', 'k.name as courier').orderBy('o.id');
  const items = await db('order_items').whereIn('order_id', ids); list.forEach((o) => (o.items = items.filter((i) => i.order_id === o.id)));
  res.page('admin/invoice', { list, bare: true, title: 'Invoice' });
}));

router.get('/orders/:id', can('orders.view'), wrap(async (req, res, next) => {
  const o = await db('orders as o').join('customers as c', 'c.id', 'o.customer_id').leftJoin('couriers as k', 'k.id', 'o.courier_id').where('o.id', U.int(req.params.id)).first(...COLS);
  if (!o) return next();
  const [items, hist, couriers] = await Promise.all([db('order_items').where({ order_id: o.id }), db('order_history').where({ order_id: o.id }).orderBy('id', 'desc'), db('couriers').where('is_active', true).orderBy('name')]);
  const courierRow = o.courier_id ? await db('couriers').where({ id: o.courier_id }).first() : null;
  res.page('admin/order', { o, items, hist, couriers, courierRow, STATUSES, title: o.order_no, nav: 'orders' });
}));
router.post('/orders/:id/status', can('orders.edit'), wrap(async (req, res) => {
  const r = await orders.setStatus(U.int(req.params.id), req.body.status, { by: req.staff.name, note: String(req.body.note || '').slice(0, 250) || undefined });
  flash(req, r.error ? 'error' : 'success', r.error || 'Status updated'); res.redirect('/admin/orders/' + req.params.id);
}));
router.post('/orders/:id/tracking', can('orders.edit'), wrap(async (req, res) => {
  const r = await orders.assignTracking(U.int(req.params.id), U.int(req.body.courier), req.body.tracking, req.staff.name);
  flash(req, r.error ? 'error' : 'success', r.error || 'Courier & tracking saved'); res.redirect('/admin/orders/' + req.params.id);
}));
router.post('/orders/:id/payment', can('orders.edit'), wrap(async (req, res) => {
  const ps = ['PENDING', 'PAID', 'FAILED', 'REFUND_DUE', 'REFUNDED']; const id = U.int(req.params.id);
  if (ps.includes(req.body.payment_status)) { await db('orders').where({ id }).update({ payment_status: req.body.payment_status, updated_at: U.now() }); await orders.history(id, 'payment', 'Payment marked ' + req.body.payment_status, req.staff.name); }
  res.redirect('/admin/orders/' + id);
}));
router.post('/orders/:id/note', can('orders.edit'), wrap(async (req, res) => {
  await db('orders').where({ id: U.int(req.params.id) }).update({ admin_note: String(req.body.admin_note || '').slice(0, 1000), updated_at: U.now() }); flash(req, 'success', 'Note saved'); res.redirect('/admin/orders/' + req.params.id);
}));
module.exports = router;
