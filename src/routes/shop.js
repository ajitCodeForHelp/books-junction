const router = require('express').Router();
const db = require('../db');
const cfg = require('../config');
const catalog = require('../services/catalog');
const settings = require('../services/settings');
const U = require('../utils');
const { wrap, requireCustomer, flash } = require('../middleware');

const arr = (v) => (v === undefined || v === '' ? [] : Array.isArray(v) ? v : [v]);
const parseFilters = (q) => ({ lang: arr(q.lang), authors: arr(q.author), price: q.price || '', instock: q.instock === '1', discount: q.discount === '1', sort: q.sort || 'relevance' });
const qs = (query, over = {}) => { const p = new URLSearchParams(); const m = { ...query, ...over }; for (const [k, v] of Object.entries(m)) for (const x of arr(v)) if (x !== undefined && x !== null && x !== '' && !(k === 'page' && +x === 1)) p.append(k, x); const s = p.toString(); return s ? '?' + s : ''; };

// ---------------- Home ----------------
router.get('/', wrap(async (req, res) => {
  const t = await catalog.tree();
  const [banners, trending, featured, fresh] = await Promise.all([
    db('banners').where('is_active', true).orderBy('sort_order'),
    catalog.cards((q) => q.where('b.is_trending', true).where('b.stock', '>', 0).orderBy('b.sold_count', 'desc').limit(10)),
    catalog.cards((q) => q.where('b.is_featured', true).orderBy('b.id', 'desc').limit(10)),
    catalog.cards((q) => q.where('b.stock', '>', 0).orderBy('b.id', 'desc').limit(10)),
  ]);
  const homeCats = [...t.byId.values()].filter((c) => c.show_on_home).sort((a, b) => a.home_order - b.home_order);
  const sections = [];
  for (const c of homeCats.slice(0, 8)) {
    const items = await catalog.cards((q) => q.where(c.parent_id ? 'b.subcategory_id' : 'b.category_id', c.id).orderBy([{ column: 'b.stock', order: 'desc' }, { column: 'b.sold_count', order: 'desc' }]).limit(8));
    if (items.length) sections.push({ cat: c, items });
  }
  res.page('shop/home', { banners, trending, featured, fresh, homeCats, sections, title: 'Home',
    seo: { title: `${res.locals.S.store_name} — Buy Books Online in India`, description: res.locals.S.meta_description, jsonld: [
      { '@context': 'https://schema.org', '@type': 'WebSite', name: res.locals.S.store_name, url: cfg.siteUrl, potentialAction: { '@type': 'SearchAction', target: `${cfg.siteUrl}/search?q={q}`, 'query-input': 'required name=q' } },
      { '@context': 'https://schema.org', '@type': 'BookStore', name: res.locals.S.store_name, url: cfg.siteUrl, image: cfg.siteUrl + '/img/logo.png', telephone: res.locals.S.phone }] } });
}));

// ---------------- Listing pages (category / search / author / publisher) ----------------
async function listingPage(req, res, { scope, heading, seo, crumbs, extra = {} }) {
  const f = parseFilters(req.query); const page = Math.max(1, U.int(req.query.page, 1));
  const [result, facets] = await Promise.all([catalog.list(scope, f, page), catalog.facets(scope)]);
  res.page('shop/listing', { heading, result, facets, f, crumbs, qs: (o) => qs(req.query, o), seo: { ...seo, canonical: cfg.siteUrl + req.path + (page > 1 ? `?page=${page}` : ''), prev: page > 1 ? cfg.siteUrl + req.path + qs({ page: page - 1 }) : null, next: page < result.pages ? cfg.siteUrl + req.path + qs({ page: page + 1 }) : null,
    noindex: Object.keys(req.query).some((k) => k !== 'page') && !!(req.query.q === undefined) }, title: heading, ...extra });
}
router.get('/category/:slug', wrap(async (req, res, next) => {
  const t = await catalog.tree(); const cat = t.bySlug.get(req.params.slug);
  if (!cat) return next();
  const parent = cat.parent_id ? t.byId.get(cat.parent_id) : null;
  const top = t.parents.find((p) => p.id === (parent ? parent.id : cat.id));
  const subs = top ? top.children : [];
  const crumbs = [{ n: 'Home', u: '/' }, ...(parent ? [{ n: parent.name, u: '/category/' + parent.slug }] : []), { n: cat.name }];
  await listingPage(req, res, { scope: { cat }, heading: cat.name, crumbs, extra: { cat, subs, parent, intro: cat.description },
    seo: { title: cat.meta_title || `${cat.name} Books — Buy Online`, description: cat.meta_description || `Shop ${cat.name} books online at ${res.locals.S.store_name}. Best prices, fast delivery across India.`, jsonld: [{ '@context': 'https://schema.org', '@type': 'BreadcrumbList', itemListElement: crumbs.map((c, i) => ({ '@type': 'ListItem', position: i + 1, name: c.n, ...(c.u ? { item: cfg.siteUrl + c.u } : {}) })) }] } });
}));
router.get('/search', wrap(async (req, res) => {
  const text = String(req.query.q || '').trim().slice(0, 100);
  await listingPage(req, res, { scope: { text }, heading: text ? `Results for “${text}”` : 'All books', crumbs: [{ n: 'Home', u: '/' }, { n: 'Search' }],
    extra: { searchText: text }, seo: { title: text ? `${text} — Search` : 'All books', description: `Search results for ${text} at ${res.locals.S.store_name}`, noindex: true } });
}));
router.get('/author/:slug', wrap(async (req, res, next) => {
  const author = await db('authors').where({ slug: req.params.slug, is_active: true }).first(); if (!author) return next();
  await listingPage(req, res, { scope: { author }, heading: author.name, crumbs: [{ n: 'Home', u: '/' }, { n: 'Authors' }, { n: author.name }], extra: { intro: author.bio },
    seo: { title: `Books by ${author.name}`, description: `Buy books by ${author.name} online at ${res.locals.S.store_name}.` } });
}));
router.get('/publisher/:slug', wrap(async (req, res, next) => {
  const publisher = await db('publishers').where({ slug: req.params.slug, is_active: true }).first(); if (!publisher) return next();
  await listingPage(req, res, { scope: { publisher }, heading: publisher.name, crumbs: [{ n: 'Home', u: '/' }, { n: 'Publishers' }, { n: publisher.name }],
    seo: { title: `${publisher.name} Books`, description: `Books published by ${publisher.name}, available at ${res.locals.S.store_name}.` } });
}));
router.get('/api/suggest', wrap(async (req, res) => {
  const text = String(req.query.q || '').trim().slice(0, 60);
  if (text.length < 2) return res.json({ books: [], cats: [] });
  const books = await catalog.cards((q) => { q.where((w) => w.where('b.title', 'like', `%${text}%`).orWhere('a.name', 'like', `%${text}%`)).orderBy('b.sold_count', 'desc').limit(6); });
  const cats = await db('categories').where('is_active', true).where('name', 'like', `%${text}%`).limit(3).select('name', 'slug');
  res.set('Cache-Control', 'public, max-age=30');
  res.json({ books: books.map((b) => ({ title: b.title, slug: b.slug, author: b.author_name, price: b.price, img: U.cover(b) })), cats });
}));

// ---------------- Book detail ----------------
router.get('/book/:slug', wrap(async (req, res, next) => {
  const b = await db('books as b').leftJoin('authors as a', 'a.id', 'b.author_id').leftJoin('publishers as p', 'p.id', 'b.publisher_id')
    .where('b.slug', req.params.slug).where('b.is_active', true).first('b.*', 'a.name as author_name', 'a.slug as author_slug', 'p.name as publisher_name', 'p.slug as publisher_slug');
  if (!b) return next();
  const t = await catalog.tree();
  const cat = t.byId.get(b.category_id), sub = t.byId.get(b.subcategory_id);
  const [images, reviews, related] = await Promise.all([
    db('book_images').where({ book_id: b.id }).orderBy('sort_order'),
    db('reviews as r').join('customers as c', 'c.id', 'r.customer_id').where({ 'r.book_id': b.id, 'r.approved': true }).orderBy('r.id', 'desc').limit(20).select('r.*', 'c.name'),
    catalog.cards((q) => { q.whereNot('b.id', b.id).where((w) => { if (b.subcategory_id) w.where('b.subcategory_id', b.subcategory_id); else w.where('b.category_id', b.category_id); if (b.author_id) w.orWhere('b.author_id', b.author_id); }).orderBy('b.sold_count', 'desc').limit(8); }),
  ]);
  let inWishlist = false, notifyDone = false, canReview = false;
  if (req.cust) {
    inWishlist = !!(await db('wishlist').where({ customer_id: req.cust.id, book_id: b.id }).first());
    notifyDone = !!(await db('notify_requests').where({ customer_id: req.cust.id, book_id: b.id, status: 'waiting' }).first());
    canReview = !(await db('reviews').where({ customer_id: req.cust.id, book_id: b.id }).first());
  }
  const crumbs = [{ n: 'Home', u: '/' }, ...(cat ? [{ n: cat.name, u: '/category/' + cat.slug }] : []), ...(sub ? [{ n: sub.name, u: '/category/' + sub.slug }] : []), { n: b.title }];
  const img = cfg.siteUrl + U.cover(b, false);
  const plain = String(b.description || '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
  res.page('shop/book', { b, images, reviews, related, crumbs, inWishlist, notifyDone, canReview, title: b.title,
    seo: { title: b.meta_title || `${b.title}${b.author_name ? ' by ' + b.author_name : ''} — Buy Online`, description: b.meta_description || (plain.slice(0, 155) || `Buy ${b.title} online at ${res.locals.S.store_name}`), image: img, type: 'book', jsonld: [
      { '@context': 'https://schema.org', '@type': ['Product', 'Book'], name: b.title, image: [img], description: plain.slice(0, 500) || b.title, sku: b.sku || String(b.id), ...(b.isbn ? { isbn: b.isbn, gtin13: b.isbn.length === 13 ? b.isbn : undefined } : {}),
        ...(b.author_name ? { author: { '@type': 'Person', name: b.author_name } } : {}), ...(b.publisher_name ? { brand: { '@type': 'Brand', name: b.publisher_name }, publisher: { '@type': 'Organization', name: b.publisher_name } } : {}),
        ...(b.pages ? { numberOfPages: b.pages } : {}), inLanguage: b.language, bookFormat: b.binding === 'Hardcover' ? 'https://schema.org/Hardcover' : 'https://schema.org/Paperback',
        offers: { '@type': 'Offer', url: `${cfg.siteUrl}/book/${b.slug}`, priceCurrency: 'INR', price: b.price, itemCondition: 'https://schema.org/NewCondition', availability: b.stock > 0 ? 'https://schema.org/InStock' : 'https://schema.org/OutOfStock' },
        ...(b.rating_count ? { aggregateRating: { '@type': 'AggregateRating', ratingValue: b.rating_avg, reviewCount: b.rating_count } } : {}) },
      { '@context': 'https://schema.org', '@type': 'BreadcrumbList', itemListElement: crumbs.map((c, i) => ({ '@type': 'ListItem', position: i + 1, name: c.n, ...(c.u ? { item: cfg.siteUrl + c.u } : {}) })) }] } });
}));

router.post('/book/:id/review', requireCustomer, wrap(async (req, res) => {
  const b = await db('books').where({ id: +req.params.id }).first('id', 'slug'); if (!b) return res.redirect('/');
  const rating = Math.min(5, Math.max(1, U.int(req.body.rating, 5)));
  if (!(await db('reviews').where({ customer_id: req.cust.id, book_id: b.id }).first()))
    await db('reviews').insert({ book_id: b.id, customer_id: req.cust.id, rating, title: String(req.body.title || '').slice(0, 150), body: String(req.body.body || '').slice(0, 2000), approved: false, created_at: U.now() });
  flash(req, 'success', 'Thanks! Your review will appear once approved.'); res.redirect(`/book/${b.slug}#reviews`);
}));

// out-of-stock "notify me"
router.post('/notify/:id', wrap(async (req, res) => {
  const b = await db('books').where({ id: +req.params.id }).first('id', 'slug', 'stock'); if (!b) return res.redirect('/');
  const email = (req.cust ? req.cust.email : String(req.body.email || '')).trim().toLowerCase();
  if (!/^\S+@\S+\.\S+$/.test(email)) { flash(req, 'error', 'Enter a valid e-mail so we can tell you when it is back'); return res.redirect(`/book/${b.slug}`); }
  const dup = await db('notify_requests').where({ book_id: b.id, email, status: 'waiting' }).first();
  if (!dup) await db('notify_requests').insert({ book_id: b.id, customer_id: req.cust ? req.cust.id : null, name: req.cust ? req.cust.name : String(req.body.name || '').slice(0, 100), email, phone: req.cust ? req.cust.phone : String(req.body.phone || '').slice(0, 20), status: 'waiting', created_at: U.now() });
  const msg = 'We’ll let you know as soon as this book is back in stock.';
  if (req.accepts(['html', 'json']) === 'json') return res.json({ ok: true, message: msg });
  flash(req, 'success', msg); res.redirect(`/book/${b.slug}`);
}));

router.post('/wishlist/:id', requireCustomer, wrap(async (req, res) => {
  const where = { customer_id: req.cust.id, book_id: +req.params.id };
  const ex = await db('wishlist').where(where).first(); let on;
  if (ex) { await db('wishlist').where(where).del(); on = false; } else { await db('wishlist').insert({ ...where, created_at: U.now() }); on = true; }
  if (req.accepts(['html', 'json']) === 'json') return res.json({ ok: true, on });
  res.redirect(req.get('referer') || '/account/wishlist');
}));

// ---------------- cart / checkout / account ----------------
router.use(require('./cart'));
router.use(require('./account'));

// ---------------- static pages ----------------
const PAGES = { about: 'About us', contact: 'Contact us', 'shipping-policy': 'Shipping & delivery', 'return-policy': 'Returns & refunds', privacy: 'Privacy policy', terms: 'Terms & conditions' };
for (const [slug, title] of Object.entries(PAGES)) router.get('/' + slug, (req, res) => res.page('shop/page', { slug, title, seo: { title, description: `${title} — ${res.locals.S.store_name}` }, crumbs: [{ n: 'Home', u: '/' }, { n: title }] }));

// ---------------- SEO + generated cover ----------------
let sitemap = null, sitemapAt = 0;
router.get('/sitemap.xml', wrap(async (req, res) => {
  if (!sitemap || Date.now() - sitemapAt > 36e5) {
    const urls = [['/', 'daily', '1.0'], ...Object.keys(PAGES).map((p) => ['/' + p, 'yearly', '0.3'])];
    (await db('categories').where('is_active', true).select('slug')).forEach((c) => urls.push([`/category/${c.slug}`, 'daily', '0.8']));
    (await db('authors').where('is_active', true).select('slug')).forEach((a) => urls.push([`/author/${a.slug}`, 'weekly', '0.4']));
    (await db('books').where('is_active', true).select('slug', 'updated_at').limit(45000)).forEach((b) => urls.push([`/book/${b.slug}`, 'weekly', '0.7', (b.updated_at || '').slice(0, 10)]));
    sitemap = `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n` + urls.map(([u, f, p, m]) => `<url><loc>${U.esc(cfg.siteUrl + u)}</loc>${m ? `<lastmod>${m}</lastmod>` : ''}<changefreq>${f}</changefreq><priority>${p}</priority></url>`).join('\n') + '\n</urlset>';
    sitemapAt = Date.now();
  }
  res.type('application/xml').send(sitemap);
}));
router.get('/robots.txt', (req, res) => res.type('text/plain').send(`User-agent: *\nDisallow: /admin\nDisallow: /cart\nDisallow: /checkout\nDisallow: /account\nDisallow: /search\nDisallow: /api/\nSitemap: ${cfg.siteUrl}/sitemap.xml\n`));

const PALETTE = [['#12255c', '#e8c547'], ['#9b111e', '#fbe9d0'], ['#0e5a4a', '#f6e7b4'], ['#3b2a63', '#f1d4ff'], ['#b45309', '#fff3d6'], ['#0f4c81', '#ffe7a3'], ['#4a1d1d', '#f3d9b1']];
router.get('/cover/:id.svg', wrap(async (req, res, next) => {
  const b = await db('books as b').leftJoin('authors as a', 'a.id', 'b.author_id').where('b.id', +req.params.id).first('b.id', 'b.title', 'a.name as author');
  if (!b) return next();
  const [bg, fg] = PALETTE[b.id % PALETTE.length];
  const words = b.title.split(/\s+/); const lines = []; let cur = '';
  for (const w of words) { if ((cur + ' ' + w).trim().length > 15 && cur) { lines.push(cur); cur = w; } else cur = (cur + ' ' + w).trim(); }
  if (cur) lines.push(cur);
  const ls = lines.slice(0, 5); const y0 = 190 - (ls.length - 1) * 20;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 300 450"><rect width="300" height="450" fill="${bg}"/><rect x="14" y="14" width="272" height="422" fill="none" stroke="${fg}" stroke-width="2" opacity=".7"/><rect x="0" y="0" width="14" height="450" fill="#000" opacity=".25"/>
<text x="157" y="${y0}" text-anchor="middle" font-family="Georgia,serif" font-size="30" font-weight="700" fill="${fg}">${ls.map((l, i) => `<tspan x="157" dy="${i ? 38 : 0}">${U.esc(l)}</tspan>`).join('')}</text>
<line x1="100" y1="330" x2="214" y2="330" stroke="${fg}" stroke-width="2" opacity=".8"/><text x="157" y="365" text-anchor="middle" font-family="Georgia,serif" font-size="18" fill="${fg}" opacity=".9">${U.esc((b.author || '').slice(0, 26))}</text>
<text x="157" y="420" text-anchor="middle" font-family="Georgia,serif" font-size="12" letter-spacing="3" fill="${fg}" opacity=".6">BOOKS JUNCTION</text></svg>`;
  res.set('Cache-Control', 'public, max-age=86400').type('image/svg+xml').send(svg);
}));

module.exports = router;
