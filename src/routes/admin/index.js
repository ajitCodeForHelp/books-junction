const router = require('express').Router();
const bcrypt = require('bcryptjs');
const { rateLimit } = require('express-rate-limit');
const db = require('../../db');
const U = require('../../utils');
const { wrap, can, flash, requireStaff } = require('../../middleware');

router.use((req, res, next) => { res.set('Cache-Control', 'no-store'); res.locals.nav = ''; next(); });

const limiter = rateLimit({ windowMs: 15 * 60e3, limit: 10, standardHeaders: true, legacyHeaders: false, message: 'Too many login attempts. Try again in 15 minutes.' });
router.get('/login', (req, res) => { if (req.staff) return res.redirect('/admin'); res.page('admin/login', { bare: true, title: 'Admin login' }); });
router.post('/login', limiter, wrap(async (req, res) => {
  const email = String(req.body.email || '').trim().toLowerCase();
  const s = await db('staff').where({ email, active: true }).first();
  if (!s || !bcrypt.compareSync(String(req.body.password || ''), s.password_hash)) { flash(req, 'error', 'Incorrect e-mail or password'); return res.status(401).page('admin/login', { bare: true, title: 'Admin login', email }); }
  const csrf = req.session.csrf; const back = req.session.adminReturn;
  await new Promise((r) => req.session.regenerate(r)); req.session.csrf = csrf; req.session.staffId = s.id;
  await db('staff').where({ id: s.id }).update({ last_login: U.now() });
  res.redirect(back && back.startsWith('/admin') ? back : '/admin');
}));
router.post('/logout', (req, res) => { delete req.session.staffId; res.redirect('/admin/login'); });

router.use(requireStaff);

// ---------- dashboard ----------
router.get('/', can('dashboard.view'), wrap(async (req, res) => {
  const today = U.istDate(), month = today.slice(0, 8) + '01', from14 = U.istDate(-13), from30 = U.istDate(-29);
  const live = (q) => q.whereNotIn('status', ['cancelled', 'returned', 'pending_payment']);
  const agg = async (from, to) => { const r = await live(db('orders').where('created_date', '>=', from).where('created_date', '<=', to)).count({ n: 'id' }).sum({ s: 'total' }).first(); return { n: +r.n, s: +r.s || 0 }; };
  const lastMonthStart = (() => { const d = new Date(month + 'T00:00:00Z'); d.setUTCMonth(d.getUTCMonth() - 1); return d.toISOString().slice(0, 10); })();
  const lastMonthEnd = (() => { const d = new Date(month + 'T00:00:00Z'); d.setUTCDate(0); return d.toISOString().slice(0, 10); })();
  const [td, mo, lm, series, statusRows, pay, lowStock, outStock, custTotal, custMonth, carts, notifyN, top, recent, pending, unshipped, books] = await Promise.all([
    agg(today, today), agg(month, today), agg(lastMonthStart, lastMonthEnd),
    live(db('orders').where('created_date', '>=', from14)).select('created_date').count({ n: 'id' }).sum({ s: 'total' }).groupBy('created_date'),
    db('orders').whereNot('status', 'pending_payment').select('status').count({ n: 'id' }).groupBy('status'),
    live(db('orders').where('created_date', '>=', from30)).select('payment_method').count({ n: 'id' }).sum({ s: 'total' }).groupBy('payment_method'),
    db('books').where('is_active', true).where('stock', '>', 0).whereRaw('stock <= low_stock_at').count({ n: 'id' }).first(),
    db('books').where('is_active', true).where('stock', '<=', 0).count({ n: 'id' }).first(),
    db('customers').count({ n: 'id' }).first(), db('customers').where('created_at', '>=', month).count({ n: 'id' }).first(),
    db('cart_items as ci').join('books as b', 'b.id', 'ci.book_id').select(db.raw('count(distinct ci.customer_id) as customers'), db.raw('coalesce(sum(ci.qty * b.price),0) as value')).first(),
    db('notify_requests').whereIn('status', ['waiting', 'available']).count({ n: 'id' }).first(),
    db('order_items as i').join('orders as o', 'o.id', 'i.order_id').whereNotIn('o.status', ['cancelled', 'returned', 'pending_payment']).where('o.created_date', '>=', from30).groupBy('i.book_id', 'i.title').select('i.title').sum({ qty: 'i.qty' }).select(db.raw('sum(i.qty * i.price) as rev')).orderBy('qty', 'desc').limit(6),
    db('orders as o').join('customers as c', 'c.id', 'o.customer_id').whereNot('o.status', 'pending_payment').select('o.id', 'o.order_no', 'o.created_at', 'o.total', 'o.status', 'o.payment_status', 'o.payment_method', 'c.name').orderBy('o.id', 'desc').limit(8),
    db('orders').whereIn('status', ['placed', 'confirmed', 'packed']).count({ n: 'id' }).first(),
    db('orders').whereIn('status', ['placed', 'confirmed', 'packed']).whereNull('tracking_no').count({ n: 'id' }).first(),
    db('books').count({ n: 'id' }).first(),
  ]);
  const byDay = new Map(series.map((r) => [r.created_date, r])); const days = [];
  for (let i = 13; i >= 0; i--) { const d = U.istDate(-i); const r = byDay.get(d); days.push({ d, n: r ? +r.n : 0, s: r ? +r.s : 0 }); }
  res.page('admin/dashboard', { today: td, month: mo, lastMonth: lm, days, statusRows, pay, lowStock: +lowStock.n, outStock: +outStock.n, custTotal: +custTotal.n, custMonth: +custMonth.n, carts, notifyN: +notifyN.n, top, recent, pending: +pending.n, unshipped: +unshipped.n, bookCount: +books.n, title: 'Dashboard', nav: 'dashboard' });
}));

router.get('/profile', wrap(async (req, res) => res.page('admin/profile', { title: 'My account', nav: '' })));
router.post('/profile/password', limiter, wrap(async (req, res) => {
  const s = await db('staff').where({ id: req.staff.id }).first(); const pw = String(req.body.password || '');
  if (!bcrypt.compareSync(String(req.body.current || ''), s.password_hash)) flash(req, 'error', 'Current password is incorrect');
  else if (pw.length < 8) flash(req, 'error', 'New password must be at least 8 characters');
  else { await db('staff').where({ id: s.id }).update({ password_hash: bcrypt.hashSync(pw, 10) }); flash(req, 'success', 'Password changed'); }
  res.redirect('/admin/profile');
}));

router.use(require('./books'));
router.use(require('./masters'));
router.use(require('./orders'));
router.use(require('./people'));
router.use(require('./system'));
router.use(require('./reports'));
module.exports = router;
