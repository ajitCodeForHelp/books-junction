const crypto = require('crypto');
const db = require('./db');
const settings = require('./services/settings');
const cart = require('./services/cart');
const U = require('./utils');
const cfg = require('./config');

// ---------- CSRF (session token; accepted in body, query string or header) ----------
exports.csrf = (req, res, next) => {
  if (!req.session.csrf) req.session.csrf = crypto.randomBytes(24).toString('hex');
  res.locals.csrf = req.session.csrf;
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next();
  if (req.path === '/payment/razorpay/webhook') return next();
  const t = (req.body && req.body._csrf) || req.query._csrf || req.get('x-csrf-token');
  if (t && t.length === req.session.csrf.length && crypto.timingSafeEqual(Buffer.from(t), Buffer.from(req.session.csrf))) return next();
  if (req.accepts(['html', 'json']) === 'json' || req.xhr) return res.status(403).json({ error: 'Session expired. Please refresh the page.' });
  return res.status(403).send('Security token expired — go back, refresh the page and try again.');
};

// ---------- common template locals ----------
exports.locals = async (req, res, next) => {
  try {
    const s = await settings.all();
    res.locals.S = s; res.locals.U = U; res.locals.cfg = cfg;
    res.locals.flash = req.session.flash || null; delete req.session.flash;
    res.locals.path = req.path; res.locals.query = req.query;
    res.locals.canonical = cfg.siteUrl + req.path;
    res.locals.cust = null;
    if (req.session.customerId) {
      const c = await db('customers').where({ id: req.session.customerId, active: true }).first('id', 'name', 'email', 'phone');
      if (c) res.locals.cust = c; else delete req.session.customerId;
    }
    req.cust = res.locals.cust;
    const qm = req.path.startsWith('/admin') ? {} : await cart.qtyMap(req);
    res.locals.inCart = qm; res.locals.cartCount = Object.values(qm).reduce((a, b) => a + b, 0);
    next();
  } catch (e) { next(e); }
};
exports.flash = (req, type, msg) => { req.session.flash = { type, msg }; };

// ---------- customer auth ----------
exports.requireCustomer = (req, res, next) => {
  if (req.cust) return next();
  req.session.returnTo = req.originalUrl; exports.flash(req, 'info', 'Please log in to continue');
  res.redirect('/login');
};

// ---------- staff auth / permissions ----------
exports.loadStaff = async (req, res, next) => {
  req.staff = null; res.locals.staff = null; res.locals.can = () => false;
  if (req.session.staffId) {
    const st = await db('staff as s').leftJoin('roles as r', 'r.id', 's.role_id').where('s.id', req.session.staffId).where('s.active', true)
      .first('s.id', 's.name', 's.email', 'r.name as role', 'r.permissions');
    if (st) {
      const perms = new Set(JSON.parse(st.permissions || '[]')); const all = perms.has('*');
      st.can = (p) => all || perms.has(p); req.staff = st; res.locals.staff = st; res.locals.can = st.can;
    } else delete req.session.staffId;
  }
  next();
};
exports.requireStaff = (req, res, next) => (req.staff ? next() : (req.session.adminReturn = req.originalUrl, res.redirect('/admin/login')));
exports.can = (perm) => (req, res, next) => {
  if (req.staff && req.staff.can(perm)) return next();
  res.status(403).page('admin/forbidden', { perm, title: 'No access' });
};
// wraps async route handlers
exports.wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
