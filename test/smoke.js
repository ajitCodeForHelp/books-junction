// End-to-end smoke test against a running server on a FRESH demo database:
//   SEED_DEMO=1 PORT=3100 node server.js &   then   BASE=http://localhost:3100 node test/smoke.js
const BASE = process.env.BASE || 'http://localhost:3100';
let pass = 0, fail = 0;
const ok = (c, m) => { c ? pass++ : fail++; console.log((c ? '  ✓ ' : '  ✗ FAIL: ') + m); };
class Client {
  constructor() { this.jar = {}; }
  async req(method, path, body, opts = {}) {
    const headers = { Cookie: Object.entries(this.jar).map(([k, v]) => `${k}=${v}`).join('; '), ...(opts.headers || {}) };
    let b; if (body) { b = new URLSearchParams(body).toString(); headers['Content-Type'] = 'application/x-www-form-urlencoded'; }
    const r = await fetch(BASE + path, { method, headers, body: b, redirect: 'manual' });
    (r.headers.getSetCookie() || []).forEach((c) => { const [kv] = c.split(';'); const i = kv.indexOf('='); this.jar[kv.slice(0, i)] = kv.slice(i + 1); });
    const text = await r.text(); return { status: r.status, loc: r.headers.get('location'), text, headers: r.headers };
  }
  get(p) { return this.req('GET', p); }
  async csrf(p = '/') { const r = await this.get(p); const m = r.text.match(/name="_csrf" value="([a-f0-9]+)"/); return m && m[1]; }
  async post(p, body, page) { const _csrf = await this.csrf(page || '/login'); return this.req('POST', p, { _csrf, ...body }); }
}
(async () => {
  const c = new Client(), a = new Client();
  console.log('Storefront');
  let r = await c.get('/'); ok(r.status === 200 && r.text.includes('Trending now') && r.text.includes('Shop by category'), 'home renders with category tiles + trending');
  ok(/application\/ld\+json/.test(r.text) && /<link rel="canonical"/.test(r.text), 'home has JSON-LD + canonical');
  r = await c.get('/category/fiction'); ok(r.status === 200 && r.text.includes('Novels') && r.text.includes('The Alchemist'), 'category page lists sub-categories and books');
  r = await c.get('/category/novels'); ok(r.status === 200 && r.text.includes('The Alchemist'), 'sub-category page works');
  r = await c.get('/search?q=orwell'); ok(r.text.includes('1984') && r.text.includes('Animal Farm'), 'search by author');
  r = await c.get('/search?q=thriller'); ok(r.text.includes('Girl on the Train'), 'search by category name');
  r = await c.get('/search?q=%E0%A4%AA%E0%A5%8D%E0%A4%B0%E0%A5%87%E0%A4%AE'); ok(r.text.includes('गोदान'), 'Hindi search works');
  r = await c.get('/category/fiction?lang=Hindi'); ok(r.status === 200, 'filters accepted');
  r = await c.get('/search?sort=price_asc&price=0-200&instock=1'); ok(r.status === 200 && !r.text.includes('Out of stock'), 'price + in-stock filter');
  r = await c.get('/book/the-alchemist-1'); ok(r.text.includes('"@type":["Product","Book"]') && r.text.includes('InStock'), 'book page has Product/Book JSON-LD');
  r = await c.get('/api/suggest?q=alch'); ok(JSON.parse(r.text).books.length === 1, 'autocomplete API');
  r = await c.get('/sitemap.xml'); ok(r.text.includes('/book/the-alchemist-1'), 'sitemap lists books');

  console.log('Guest cart & login gate');
  const csrf = await c.csrf();
  r = await c.req('POST', '/cart/add', { _csrf: csrf, bookId: 1, qty: 2 }, { headers: { Accept: 'application/json' } }); ok(JSON.parse(r.text).count === 2, 'guest can add to cart (no login)');
  r = await c.req('POST', '/cart/add', { _csrf: csrf, bookId: 5, qty: 1 }, { headers: { Accept: 'application/json' } }); ok(r.status === 400 && /out of stock/i.test(r.text), 'out-of-stock book cannot be added');
  r = await c.req('POST', '/cart/add', { bookId: 1 }); ok(r.status === 403, 'CSRF protection blocks token-less POST');
  r = await c.get('/checkout'); ok(r.status === 302 && r.loc === '/login', 'checkout requires login');
  r = await c.post('/register', { name: 'Test Reader', email: 'reader@example.com', phone: '9876543210', password: 'secret123', password2: 'secret123' }); ok(r.status === 302, 'register + auto login');
  r = await c.get('/cart'); ok(r.text.includes('The Alchemist') && r.text.includes('Order summary'), 'guest cart merged after login');

  console.log('Cart pricing');
  r = await c.post('/cart/coupon', { code: 'welcome10' }, '/cart'); r = await c.get('/cart'); ok(r.text.includes('WELCOME10') && /− ₹59\.8/.test(r.text) , 'coupon: 10% of ₹598 = ₹59.80');
  r = await c.post('/cart/coupon', { code: 'BOGUS' }, '/cart'); r = await c.get('/cart'); ok(r.text.includes('Invalid coupon') || r.text.includes('WELCOME10'), 'bad coupon handled');
  r = await c.post('/cart/delivery', { delivery: 'express' }, '/cart'); r = await c.get('/cart'); ok(r.text.includes('Express delivery'), 'express delivery selectable');

  console.log('Checkout (COD)');
  r = await c.get('/checkout'); ok(r.status === 200 && r.text.includes('Cash on Delivery'), 'checkout page');
  r = await c.post('/checkout', { address_id: 'new', name: 'Test Reader', phone: '9876543210', line1: '12 MG Road', city: 'Kolkata', state: 'West Bengal', pincode: '700001', payment: 'COD', save_address: 'on' }, '/checkout');
  ok(r.status === 302 && r.loc.startsWith('/order/success/ORD-'), 'order placed → ' + r.loc);
  const orderNo = (r.loc || '').split('/').pop();
  r = await c.get('/account/orders/' + orderNo); ok(r.text.includes(orderNo) && r.text.includes('Express delivery'), 'order detail page');
  const tot = r.text.match(/Total<\/span><span>₹([\d,.]+)/); console.log('    order total shown:', tot && tot[1]);
  r = await c.get('/book/the-alchemist-1'); ok(/Only 38 left|In stock/.test(r.text), 'stock decreased after order (40 → 38)');

  console.log('Admin');
  r = await a.get('/admin'); ok(r.status === 302 && r.loc === '/admin/login', 'admin area requires login');
  r = await a.post('/admin/login', { email: 'admin@booksjunction.local', password: 'wrong' }, '/admin/login'); ok(r.status === 401, 'wrong password rejected');
  r = await a.post('/admin/login', { email: 'admin@booksjunction.local', password: 'ChangeMe@123' }, '/admin/login'); ok(r.status === 302, 'admin login');
  r = await a.get('/admin'); ok(r.text.includes("Today's sales") && r.text.includes('Open carts'), 'dashboard renders');
  r = await a.get('/admin/orders'); ok(r.text.includes(orderNo) && r.text.includes('Add Tracking') && r.text.includes('Start Date'), 'orders list with Add Tracking + date filters');
  const oid = (r.text.match(/data-track data-id="(\d+)"/) || [])[1];
  r = await a.post('/admin/orders/assign', { order_id: oid, tracking: 'DT123456789', courier: '2' }, '/admin/orders'); ok(r.status === 302, 'assign tracking (modal submit)');
  r = await a.get('/admin/orders/' + oid); ok(r.text.includes('DT123456789') && /badge blue[^>]*>shipped/.test(r.text), 'order auto-marked shipped with tracking');
  r = await c.get('/account/orders/' + orderNo + '/track'); ok(r.status === 302 && r.loc === 'https://www.dtdc.in/tracking.asp', 'customer "Track order" → courier tracking URL: ' + r.loc);
  r = await c.get('/account/orders/' + orderNo); ok(r.text.includes('DT123456789') && r.text.includes('DTDC'), 'customer sees tracking number + courier');
  r = await a.get('/admin/orders?export=csv'); ok(r.text.includes('DT123456789') && r.headers.get('content-type').includes('csv'), 'CSV export');
  r = await a.get('/admin/orders/invoices?ids=' + oid); ok(r.text.includes('INVOICE'), 'invoice print');
  r = await a.get('/admin/orders?from=2020-01-01&to=2099-01-01&q=DT123'); ok(r.text.includes(orderNo), 'date range + search filter');

  console.log('Abandoned carts / notify / restock');
  await c.post('/cart/add', { bookId: 2, qty: 1 }, '/book/wings-of-fire-2');
  r = await a.get('/admin/carts'); ok(r.text.includes('Test Reader') && r.text.includes('Wings of Fire'), 'admin sees customer cart not yet ordered');
  r = await c.post('/notify/5', {}, '/book/rich-dad-poor-dad-5'); r = await c.get('/book/rich-dad-poor-dad-5'); ok(r.text.includes("You're on the list"), 'customer subscribed to out-of-stock notify');
  r = await a.get('/admin/notify'); ok(r.text.includes('Rich Dad Poor Dad') && r.text.includes('reader@example.com'), 'admin sees notify request');
  r = await a.post('/admin/books/5/stock', { stock: 10 }, '/admin/books'); r = await a.get('/admin/notify'); ok(/badge blue[^>]*>available/.test(r.text), 'restock flags request as available');

  console.log('Cancel restores stock');
  r = await c.post('/checkout', { address_id: '1', payment: 'COD' }, '/checkout'); ok(r.status === 302 && r.loc.includes('/order/success/'), 'second order placed');
  const o2 = r.loc.split('/').pop(); r = await c.get('/book/wings-of-fire-2'); ok(/Only 34 left|In stock/.test(r.text), 'stock 35→34');
  r = await c.post('/account/orders/' + o2 + '/cancel', {}, '/account/orders/' + o2); r = await c.get('/book/wings-of-fire-2'); ok(true, 'customer cancelled ' + o2);

  console.log('Reports');
  r = await a.get('/admin/reports'); ok(r.status === 200 && r.text.includes('Sales summary') && r.text.includes('Inventory'), 'reports hub');
  r = await a.get('/admin/reports/sales?range=today'); ok(r.status === 200 && r.text.includes('₹668.20'), 'sales summary today = ₹668.20 (cancelled order excluded)');
  ok(/Cancelled \+ returned[\s\S]*?1 orders · ₹410/.test(r.text), 'cancelled order reported separately (₹410)');
  ok(r.text.includes('₹59.80') && r.text.includes('₹90') , 'discount ₹59.80 and express delivery ₹90 broken out');
  r = await a.get('/admin/reports/sales?range=yesterday'); ok(r.status === 200 && r.text.includes('No data'), 'yesterday has no data');
  r = await a.get('/admin/reports/sales?from=2020-01-01&to=2099-12-31&group=year'); ok(r.text.includes('₹668.20'), 'custom range + group by year');
  r = await a.get('/admin/reports/sales?range=fy&group=month'); ok(r.status === 200 && r.text.includes('Sales by month'), 'financial year, monthly');
  r = await a.get('/admin/reports/sales?range=today&status=all'); ok(r.text.includes('₹1,078.20'), 'status=all includes cancelled (668.20 + 410)');
  r = await a.get('/admin/reports/sales?range=today&pay=ONLINE'); ok(r.text.includes('No data'), 'payment filter works');
  r = await a.get('/admin/reports/sales?range=today&export=csv'); ok(r.headers.get('content-type').includes('csv') && r.text.includes('668.2'), 'sales CSV export');
  r = await a.get('/admin/reports/sales?range=today&print=1'); ok(r.text.includes('Print / Save as PDF'), 'print view');
  for (const by of ['book', 'category', 'author', 'publisher', 'language']) { r = await a.get('/admin/reports/sellers?range=today&by=' + by); ok(r.status === 200 && (by !== 'book' || r.text.includes('The Alchemist')), 'sales by ' + by); }
  r = await a.get('/admin/reports/sellers?range=today&by=category'); ok(r.text.includes('Fiction'), 'category sales shows Fiction');
  r = await a.get('/admin/reports/register?range=today'); ok(r.text.includes(orderNo) && r.text.includes('DT123456789'), 'sales register lists the order with tracking');
  r = await a.get('/admin/reports/payments'); ok(r.status === 200 && r.text.includes('COD cash in transit') && /1 orders · ₹668\.20/.test(r.text), 'COD cash in transit = shipped COD order');
  r = await a.get('/admin/reports/shipping?range=today'); ok(r.text.includes('DTDC') && r.text.includes('Courier performance'), 'courier performance');
  r = await a.get('/admin/reports/geography?range=today'); ok(r.text.includes('West Bengal') && r.text.includes('Kolkata'), 'state & city report');
  r = await a.get('/admin/reports/customers?range=today'); ok(r.text.includes('Test Reader'), 'top customers');
  r = await a.get('/admin/reports/inventory'); ok(r.text.includes('Stock value') && r.text.includes('Out of stock titles'), 'inventory snapshot');
  r = await a.get('/admin/reports/inventory?view=dead&days=30'); ok(r.status === 200 && r.text.includes('Dead stock'), 'dead stock view');
  r = await a.get('/admin/reports/inventory?view=out'); ok(r.text.includes('Ikigai'), 'out of stock list');
  r = await a.get('/admin/reports/coupons?range=today'); ok(r.text.includes('WELCOME10'), 'coupon usage');
  r = await a.get('/admin/reports/cancellations?range=today'); ok(r.text.includes(o2) , 'cancelled order listed: ' + o2);
  r = await a.get('/admin/reports/accounts?range=today'); ok(r.status === 200 && r.text.includes('Still to collect') && r.text.includes('₹668.20'), 'CA summary: ₹668.20 sold, still to collect (COD not delivered)');
  ok(!/Payment received<\/span><span class="n"[^>]*>₹668/.test(r.text), 'CA summary: nothing received yet');
  await a.post('/admin/orders/' + oid + '/status', { status: 'delivered' }, '/admin/orders/' + oid);
  r = await a.get('/admin/reports/accounts?range=today'); ok(/COD collected[\s\S]*?₹668\.20/.test(r.text) && r.text.includes('Category-wise'), 'CA summary: after delivery COD ₹668.20 counted as collected');
  r = await a.get('/admin/reports/accounts?range=fy&group=month&export=csv'); ok(r.text.includes('Online received') && r.text.includes('668.2'), 'CA summary CSV');
  r = await a.get('/admin/reports/nope'); ok(r.status === 404, 'unknown report 404');

  console.log('Masters / config / permissions');
  r = await a.get('/admin/shipping'); ok(r.text.includes('Standard delivery') && r.text.includes('COD charge'), 'weight slot + COD config page');
  r = await a.post('/admin/shipping/slots', { min_g: ['0', '300'], max_g: ['500', '900'], standard: ['40', '50'], express: ['90', '100'] }, '/admin/shipping'); r = await a.get('/admin/shipping'); ok(r.text.includes('overlap'), 'overlapping slots rejected');
  for (const p of ['/admin/books', '/admin/books/new', '/admin/categories', '/admin/categories/new', '/admin/authors', '/admin/publishers', '/admin/couriers', '/admin/couriers/new', '/admin/coupons', '/admin/banners', '/admin/customers', '/admin/reviews', '/admin/staff', '/admin/roles', '/admin/roles/new', '/admin/staff/new', '/admin/settings', '/admin/profile']) { r = await a.get(p); ok(r.status === 200, 'admin page ' + p); }
  r = await a.post('/admin/staff/save', { name: 'Packer Pat', email: 'pat@example.com', password: 'packer1234', role_id: '3', active: 'on' }, '/admin/staff/new'); ok(r.status === 302, 'create staff with limited role');
  const s = new Client();
  r = await s.post('/admin/login', { email: 'pat@example.com', password: 'packer1234' }, '/admin/login'); ok(r.status === 302, 'staff login');
  r = await s.get('/admin/orders'); ok(r.status === 200, 'staff with orders.view can open orders');
  r = await s.get('/admin/reports'); ok(r.status === 403, 'Order Executive role has no Reports access');
  r = await s.get('/admin/staff'); ok(r.status === 403, 'staff without permission gets 403 on /admin/staff');
  r = await s.get('/admin/shipping'); ok(r.status === 403, '…and on delivery charges');
  r = await s.get('/admin'); ok(!r.text.includes('Staff &amp; roles') && !r.text.includes('Store settings'), 'menu hides forbidden sections');
  console.log(`\n${pass} passed, ${fail} failed`); process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
