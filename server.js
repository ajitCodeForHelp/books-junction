const express = require('express');
const path = require('path');
const helmet = require('helmet');
const compression = require('compression');
const session = require('express-session');
const { rateLimit } = require('express-rate-limit');
const cfg = require('./src/config');
const db = require('./src/db');
const mw = require('./src/middleware');
const KnexStore = require('./src/services/sessionStore');
const catalog = require('./src/services/catalog');

async function ensureMysqlDatabase() {
  if (!db.isMysql) return;
  const c = cfg.db;
  if (!/^[A-Za-z0-9_]+$/.test(c.name || '')) throw new Error('DB_NAME must contain only letters, numbers and underscores');
  try {
    const conn = await require('mysql2/promise').createConnection({ host: c.host, port: c.port, user: c.user, password: c.password, ...(c.allowPublicKey ? { allowPublicKeyRetrieval: true } : {}) });
    await conn.query(`CREATE DATABASE IF NOT EXISTS \`${c.name}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`);
    await conn.end();
  } catch (e) { console.warn('Could not auto-create database (' + e.message + '). Create it manually if it does not exist.'); }
}

async function boot() {
  await ensureMysqlDatabase();
  const created = await require('./src/schema')(db);
  await require('./src/seed').seedBase();
  if (created && process.env.SEED_DEMO === '1') await require('./src/seed').seedDemo();

  const app = express();
  app.set('trust proxy', 1);
  app.set('view engine', 'ejs');
  app.set('views', path.join(__dirname, 'views'));
  app.disable('x-powered-by');
  if (cfg.isProd) app.set('view cache', true);

  app.use(helmet({
    contentSecurityPolicy: { directives: {
      defaultSrc: ["'self'"], scriptSrc: ["'self'", 'https://checkout.razorpay.com'], styleSrc: ["'self'", "'unsafe-inline'"],
      imgSrc: ["'self'", 'data:', 'https:'], frameSrc: ["'self'", 'https://api.razorpay.com', 'https://checkout.razorpay.com'],
      connectSrc: ["'self'", 'https://lumberjack.razorpay.com', 'https://api.razorpay.com'], formAction: ["'self'"], objectSrc: ["'none'"], upgradeInsecureRequests: null },
    },
    crossOriginEmbedderPolicy: false,
  }));
  app.use(compression());
  const year = cfg.isProd ? '30d' : 0;
  app.use('/uploads', express.static(cfg.uploadDir, { maxAge: year, immutable: cfg.isProd, fallthrough: false }));
  app.use(express.static(path.join(__dirname, 'public'), { maxAge: cfg.isProd ? '7d' : 0 }));

  app.use(express.urlencoded({ extended: true, limit: '1mb' }));
  app.use(express.json({ limit: '1mb' }));
  app.use(session({
    name: 'bj.sid', secret: cfg.sessionSecret, resave: false, saveUninitialized: false, store: new KnexStore(),
    cookie: { httpOnly: true, sameSite: 'lax', secure: 'auto', maxAge: 14 * 864e5 },
  }));

  // res.page(view, data): renders view inside the site or admin layout
  app.use((req, res, next) => {
    res.page = (view, data = {}) => {
      if (data.bare) return res.render(view, data);
      const layout = view.startsWith('admin/') ? 'admin/layout' : 'layout';
      app.render(view, { ...res.locals, ...data }, (err, html) => (err ? next(err) : res.render(layout, { ...data, body: html })));
    };
    next();
  });
  app.use(mw.csrf);
  app.use(mw.locals);
  app.use(async (req, res, next) => { // header menu
    if (req.path.startsWith('/admin') || req.path.startsWith('/uploads')) return next();
    try { res.locals.menu = (await catalog.tree()).parents; next(); } catch (e) { next(e); }
  });

  if (cfg.chatbot.enabled) app.use('/api/chat', require('./src/routes/chat'));
  app.use('/admin', mw.loadStaff, require('./src/routes/admin'));
  app.use('/', require('./src/routes/shop'));

  app.use((req, res) => res.status(404).page(req.path.startsWith('/admin') ? 'admin/error' : 'shop/error', { code: 404, message: 'We couldn\'t find that page.', seo: { title: 'Page not found', noindex: true }, title: 'Not found' }));
  // eslint-disable-next-line no-unused-vars
  app.use((err, req, res, next) => {
    console.error(err);
    if (res.headersSent) return;
    const code = err.status || (err.code === 'LIMIT_FILE_SIZE' ? 400 : 500);
    const message = code === 500 ? 'Something went wrong on our side. Please try again.' : err.message;
    if (req.accepts(['html', 'json']) === 'json') return res.status(code).json({ error: message });
    res.status(code).page(req.path.startsWith('/admin') ? 'admin/error' : 'shop/error', { code, message, seo: { title: 'Error', noindex: true }, title: 'Error' });
  });

  setInterval(() => require('./src/services/orders').releaseStalePending().catch((e) => console.error(e)), 10 * 60e3).unref();
  app.listen(cfg.port, () => console.log(`Books Junction running on ${cfg.siteUrl} (port ${cfg.port}, ${cfg.db.client})`));
  return app;
}
boot().catch((e) => { console.error(e); process.exit(1); });
