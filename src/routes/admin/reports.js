// Reports: every report returns { cards, chart, tables } and shares one filter bar, CSV export and print view.
const router = require('express').Router();
const db = require('../../db');
const U = require('../../utils');
const { wrap, can } = require('../../middleware');

const N = (v) => +v || 0;
const pad = (n) => String(n).padStart(2, '0');
const addDays = (s, n) => { const d = new Date(s + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const monthStart = (s) => s.slice(0, 8) + '01';
const daysBetween = (a, b) => Math.round((new Date(b + 'T00:00:00Z') - new Date(a + 'T00:00:00Z')) / 864e5);

// ---------- date presets (India time; financial year = 1 Apr – 31 Mar) ----------
const PRESETS = [['today', 'Today'], ['yesterday', 'Yesterday'], ['7d', 'Last 7 days'], ['30d', 'Last 30 days'], ['month', 'This month'], ['lastmonth', 'Last month'], ['quarter', 'This quarter'], ['fy', 'This financial year'], ['lastfy', 'Last financial year'], ['year', 'This calendar year'], ['lastyear', 'Last calendar year'], ['all', 'All time'], ['custom', 'Custom range']];
function rangeFor(key) {
  const today = U.istDate(); const y = +today.slice(0, 4), m = +today.slice(5, 7);
  switch (key) {
    case 'today': return [today, today];
    case 'yesterday': return [addDays(today, -1), addDays(today, -1)];
    case '7d': return [addDays(today, -6), today];
    case '30d': return [addDays(today, -29), today];
    case 'month': return [monthStart(today), today];
    case 'lastmonth': { const end = addDays(monthStart(today), -1); return [monthStart(end), end]; }
    case 'quarter': return [`${y}-${pad(Math.floor((m - 1) / 3) * 3 + 1)}-01`, today];
    case 'fy': return [`${m >= 4 ? y : y - 1}-04-01`, today];
    case 'lastfy': { const s = (m >= 4 ? y : y - 1) - 1; return [`${s}-04-01`, `${s + 1}-03-31`]; }
    case 'year': return [`${y}-01-01`, today];
    case 'lastyear': return [`${y - 1}-01-01`, `${y - 1}-12-31`];
    case 'all': return ['2000-01-01', today];
    default: return null;
  }
}
const STATUS_OK = ['valid', 'all', ...U.ORDER_STATUSES];
function parse(q) {
  const ok = (s) => /^\d{4}-\d{2}-\d{2}$/.test(s || '');
  let range = q.range || 'month', from, to;
  if (ok(q.from) && ok(q.to)) { from = q.from; to = q.to; range = 'custom'; if (from > to) [from, to] = [to, from]; }
  else { const r = rangeFor(range); if (r) [from, to] = r; else { [from, to] = rangeFor('month'); range = 'month'; } }
  return { range, from, to, pay: ['COD', 'ONLINE'].includes(q.pay) ? q.pay : '', delivery: ['standard', 'express'].includes(q.delivery) ? q.delivery : '',
    status: STATUS_OK.includes(q.status) ? q.status : 'valid', group: ['day', 'month', 'year'].includes(q.group) ? q.group : 'auto',
    by: ['book', 'category', 'author', 'publisher', 'language'].includes(q.by) ? q.by : 'book', cat: U.int(q.cat), state: String(q.state || ''),
    sort: q.sort === 'revenue' ? 'revenue' : 'qty', view: ['all', 'low', 'out', 'dead'].includes(q.view) ? q.view : 'all', days: Math.min(730, Math.max(7, U.int(q.days, 90))) };
}
const NOT_REAL = ['cancelled', 'returned', 'pending_payment'];
function scope(q, f, a = 'o') {   // apply the common order filters to a query whose orders table alias is `a`
  q.whereNot(`${a}.status`, 'pending_payment').where(`${a}.created_date`, '>=', f.from).where(`${a}.created_date`, '<=', f.to);
  if (f.status === 'valid') q.whereNotIn(`${a}.status`, ['cancelled', 'returned']); else if (f.status !== 'all') q.where(`${a}.status`, f.status);
  if (f.pay) q.where(`${a}.payment_method`, f.pay); if (f.delivery) q.where(`${a}.delivery_type`, f.delivery); if (f.state) q.where(`${a}.ship_state`, f.state);
  return q;
}
const orders = (f) => scope(db('orders as o'), f);
const share = (v, t) => (t ? (v / t) * 100 : 0);

// ---------- reports ----------
async function sales(f) {
  const span = daysBetween(f.from, f.to) + 1;
  const group = f.group === 'auto' ? (span > 800 ? 'year' : span > 62 ? 'month' : 'day') : f.group;
  const expr = `substr(o.created_date,1,${{ day: 10, month: 7, year: 4 }[group]})`;
  const raw = await orders(f).select(db.raw(`${expr} as period`)).count({ orders: 'o.id' }).sum({ items: 'o.item_count', gross: 'o.subtotal', discount: 'o.discount', delivery: 'o.shipping_charge', cod: 'o.cod_charge', net: 'o.total' }).groupByRaw(expr).orderBy('period');
  const rows = raw.map((r) => ({ period: r.period, orders: N(r.orders), items: N(r.items), gross: N(r.gross), discount: N(r.discount), delivery: N(r.delivery), cod: N(r.cod), net: N(r.net), aov: N(r.orders) ? N(r.net) / N(r.orders) : 0 }));
  const T = rows.reduce((a, r) => { for (const k of ['orders', 'items', 'gross', 'discount', 'delivery', 'cod', 'net']) a[k] += r[k]; return a; }, { period: 'Total', orders: 0, items: 0, gross: 0, discount: 0, delivery: 0, cod: 0, net: 0 }); T.aov = T.orders ? T.net / T.orders : 0;
  const lost = await db('orders as o').whereIn('o.status', ['cancelled', 'returned']).where('o.created_date', '>=', f.from).where('o.created_date', '<=', f.to).count({ n: 'o.id' }).sum({ s: 'o.total' }).first();
  return {
    cards: [{ l: 'Orders', v: T.orders, t: 'int' }, { l: 'Books sold', v: T.items, t: 'int' }, { l: 'Books value (before discount)', v: T.gross, t: 'money' }, { l: 'Discounts / coupons', v: T.discount, t: 'money' },
      { l: 'Delivery charges collected', v: T.delivery, t: 'money' }, { l: 'COD charges collected', v: T.cod, t: 'money' }, { l: 'Net revenue (order total)', v: T.net, t: 'money', hi: true }, { l: 'Average order value', v: T.aov, t: 'money' },
      { l: 'Cancelled + returned (not counted above)', v: `${N(lost.n)} orders · ${U.money(N(lost.s))}`, t: 'text' }],
    chart: rows.length > 1 ? { title: `Net revenue by ${group}`, labels: rows.map((r) => r.period), values: rows.map((r) => r.net) } : null,
    tables: [{ title: `Sales by ${group}`, columns: [{ k: 'period', l: group === 'day' ? 'Date' : group === 'month' ? 'Month' : 'Year' }, { k: 'orders', l: 'Orders', t: 'int' }, { k: 'items', l: 'Books', t: 'int' }, { k: 'gross', l: 'Books value', t: 'money' }, { k: 'discount', l: 'Discount', t: 'money' }, { k: 'delivery', l: 'Delivery', t: 'money' }, { k: 'cod', l: 'COD charge', t: 'money' }, { k: 'net', l: 'Net revenue', t: 'money' }, { k: 'aov', l: 'Avg order', t: 'money' }], rows, totals: T }],
    note: 'Counts orders by order date. Cancelled, returned and unpaid-online orders are excluded unless you change “Order status”. Books value = book prices before coupon; Net revenue = what the customer is charged (books − discount + delivery + COD).' };
}

// For the CA: goods sold vs money received vs money still to collect vs refunds.
async function accounts(f) {
  const span = daysBetween(f.from, f.to) + 1;
  const group = f.group === 'auto' ? (span > 800 ? 'year' : span > 62 ? 'month' : 'day') : f.group;
  const len = { day: 10, month: 7, year: 4 }[group];
  const raw = await db('orders as o').whereNot('o.status', 'pending_payment').where('o.created_date', '>=', f.from).where('o.created_date', '<=', f.to).orderBy('o.created_date');
  const blank = (period) => ({ period, orders: 0, copies: 0, books: 0, discount: 0, charges: 0, invoice: 0, online: 0, cod: 0, pending: 0, refund: 0, returned: 0 });
  const map = new Map(); const T = blank('Total');
  for (const o of raw) {
    const k = o.created_date.slice(0, len); const m = map.get(k) || blank(k); map.set(k, m);
    const add = (key, v) => { m[key] += v; T[key] += v; };
    if (o.status === 'cancelled') { if (['PAID', 'REFUND_DUE', 'REFUNDED'].includes(o.payment_status) && o.payment_method === 'ONLINE') add('refund', N(o.total)); continue; }
    if (o.status === 'returned') { add('returned', N(o.total)); continue; }
    add('orders', 1); add('copies', N(o.item_count)); add('books', N(o.subtotal)); add('discount', N(o.discount)); add('charges', N(o.shipping_charge) + N(o.cod_charge)); add('invoice', N(o.total));
    if (o.payment_status === 'PAID') add(o.payment_method === 'ONLINE' ? 'online' : 'cod', N(o.total)); else add('pending', N(o.total));
  }
  const rows = [...map.values()].map((m) => ({ ...m, received: m.online + m.cod })); T.received = T.online + T.cod;
  const cats = await scope(db('order_items as i').join('orders as o', 'o.id', 'i.order_id').leftJoin('books as b', 'b.id', 'i.book_id').leftJoin('categories as c', 'c.id', 'b.category_id'), { ...f, status: 'valid', pay: '', delivery: '', state: '' })
    .select(db.raw("coalesce(c.name,'(none)') as name"), db.raw('sum(i.qty) as qty'), db.raw('sum(i.qty * i.price) as value')).groupBy('c.id', 'c.name').orderBy('value', 'desc');
  const crow = cats.map((c) => ({ name: c.name, qty: N(c.qty), value: N(c.value) }));
  return { cards: [{ l: 'Total sold — invoice value (excl. cancelled/returned)', v: T.invoice, t: 'money', hi: true }, { l: 'Books (copies) sold', v: T.copies, t: 'int' }, { l: 'Payment received', v: T.received, t: 'money', hi: true },
      { l: '   of which online (UPI/cards)', v: T.online, t: 'money' }, { l: '   of which COD collected (delivered)', v: T.cod, t: 'money' }, { l: 'Still to collect (COD not yet delivered / unpaid)', v: T.pending, t: 'money' },
      { l: 'Online refunds (cancelled after payment)', v: T.refund, t: 'money' }, { l: 'Returned orders value', v: T.returned, t: 'money' }],
    chart: rows.length > 1 ? { title: `Invoice value by ${group}`, labels: rows.map((r) => r.period), values: rows.map((r) => r.invoice) } : null,
    tables: [{ title: `Sold vs received — by ${group}`, columns: [{ k: 'period', l: group === 'day' ? 'Date' : group === 'month' ? 'Month' : 'Year' }, { k: 'orders', l: 'Orders', t: 'int' }, { k: 'copies', l: 'Copies', t: 'int' }, { k: 'books', l: 'Books value', t: 'money' }, { k: 'discount', l: 'Discount', t: 'money' }, { k: 'charges', l: 'Delivery + COD charges', t: 'money' }, { k: 'invoice', l: 'Total sold', t: 'money' }, { k: 'online', l: 'Online received', t: 'money' }, { k: 'cod', l: 'COD collected', t: 'money' }, { k: 'pending', l: 'To collect', t: 'money' }, { k: 'refund', l: 'Refunds', t: 'money' }, { k: 'returned', l: 'Returned', t: 'money' }], rows, totals: T },
      { title: 'Category-wise books sold', columns: [{ k: 'name', l: 'Category' }, { k: 'qty', l: 'Copies sold', t: 'int' }, { k: 'value', l: 'Books value', t: 'money' }], rows: crow, totals: { name: 'Total', qty: crow.reduce((a, r) => a + r.qty, 0), value: crow.reduce((a, r) => a + r.value, 0) } }],
    note: 'Based on order date. “Total sold” = books − discount + delivery + COD charge. Online payment is counted as received when paid; COD is counted as collected when the order is marked Delivered (until then it is “To collect”). The store does not record GST or purchase cost, so those are not in this report.' };
}

async function sellers(f) {
  const q = scope(db('order_items as i').join('orders as o', 'o.id', 'i.order_id').leftJoin('books as b', 'b.id', 'i.book_id'), f);
  if (f.cat) q.where('b.category_id', f.cat);
  const agg = [db.raw('count(distinct o.id) as orders'), db.raw('coalesce(sum(i.qty),0) as qty'), db.raw('coalesce(sum(i.qty * i.price),0) as revenue')];
  let rows, label;
  if (f.by === 'category') { label = 'Category'; rows = await q.leftJoin('categories as c', 'c.id', 'b.category_id').select(db.raw("coalesce(c.name,'(none)') as name")).select(agg).groupBy('c.id', 'c.name'); }
  else if (f.by === 'author') { label = 'Author'; rows = await q.leftJoin('authors as a', 'a.id', 'b.author_id').select(db.raw("coalesce(a.name,'(none)') as name")).select(agg).groupBy('a.id', 'a.name'); }
  else if (f.by === 'publisher') { label = 'Publisher'; rows = await q.leftJoin('publishers as p', 'p.id', 'b.publisher_id').select(db.raw("coalesce(p.name,'(none)') as name")).select(agg).groupBy('p.id', 'p.name'); }
  else if (f.by === 'language') { label = 'Language'; rows = await q.select(db.raw("coalesce(b.language,'(none)') as name")).select(agg).groupBy('b.language'); }
  else { label = 'Book'; rows = await q.leftJoin('authors as a', 'a.id', 'b.author_id').select('i.title as name', 'b.sku', 'a.name as author', 'i.book_id').select(agg).groupBy('i.book_id', 'i.title', 'b.sku', 'a.name'); }
  rows = rows.map((r) => ({ name: r.name, sku: r.sku, author: r.author, orders: N(r.orders), qty: N(r.qty), revenue: N(r.revenue), _href: r.book_id ? `/admin/books/${r.book_id}/edit` : null }));
  rows.sort((a, b) => b[f.sort] - a[f.sort]); rows = rows.slice(0, 300);
  const totR = rows.reduce((a, r) => a + r.revenue, 0), totQ = rows.reduce((a, r) => a + r.qty, 0);
  rows.forEach((r, i) => { r.rank = i + 1; r.share = share(r.revenue, totR); r.avg = r.qty ? r.revenue / r.qty : 0; });
  const cols = [{ k: 'rank', l: '#', t: 'int' }, { k: 'name', l: label, t: f.by === 'book' ? 'link' : 'text' }, ...(f.by === 'book' ? [{ k: 'sku', l: 'SKU' }, { k: 'author', l: 'Author' }] : []),
    { k: 'orders', l: 'Orders', t: 'int' }, { k: 'qty', l: 'Copies sold', t: 'int' }, { k: 'revenue', l: 'Sales value', t: 'money' }, { k: 'share', l: '% of sales', t: 'pct' }, { k: 'avg', l: 'Avg price', t: 'money' }];
  return { cards: [{ l: `${label}s with sales`, v: rows.length, t: 'int' }, { l: 'Copies sold', v: totQ, t: 'int' }, { l: 'Sales value (books)', v: totR, t: 'money', hi: true }],
    chart: rows.length > 1 ? { title: `Top ${Math.min(rows.length, 12)} by ${f.sort === 'revenue' ? 'sales value' : 'copies sold'}`, labels: rows.slice(0, 12).map((r) => String(r.name).slice(0, 16)), values: rows.slice(0, 12).map((r) => r[f.sort]), plain: f.sort === 'qty' } : null,
    tables: [{ title: `Sales by ${label.toLowerCase()}`, columns: cols, rows, totals: { name: 'Total', qty: totQ, revenue: totR, orders: '' } }],
    note: 'Sales value = book price × copies, before coupons, delivery and COD charges (those are order-level).' };
}

async function payments(f) {
  const [byPay, byDel, cod, refund, codFees] = await Promise.all([
    orders(f).select('o.payment_method', 'o.payment_status').count({ orders: 'o.id' }).sum({ amount: 'o.total' }).groupBy('o.payment_method', 'o.payment_status').orderBy('o.payment_method'),
    orders(f).select('o.delivery_type').count({ orders: 'o.id' }).sum({ shipping: 'o.shipping_charge', amount: 'o.total' }).groupBy('o.delivery_type'),
    db('orders').where({ payment_method: 'COD', status: 'shipped' }).count({ n: 'id' }).sum({ s: 'total' }).first(),
    db('orders').where({ payment_status: 'REFUND_DUE' }).count({ n: 'id' }).sum({ s: 'total' }).first(),
    orders(f).sum({ s: 'o.cod_charge' }).first(),
  ]);
  const p = byPay.map((r) => ({ method: r.payment_method, status: r.payment_status.replace('_', ' '), orders: N(r.orders), amount: N(r.amount) }));
  const d = byDel.map((r) => ({ type: r.delivery_type === 'express' ? 'Express' : 'Standard', orders: N(r.orders), shipping: N(r.shipping), amount: N(r.amount) }));
  const sum = (a, k) => a.reduce((x, r) => x + r[k], 0);
  return { cards: [{ l: 'COD cash in transit (shipped, to be collected) — right now', v: `${N(cod.n)} orders · ${U.money(N(cod.s))}`, t: 'text', hi: true }, { l: 'Refunds due (cancelled but paid online) — right now', v: `${N(refund.n)} orders · ${U.money(N(refund.s))}`, t: 'text' },
      { l: 'COD fees collected in period', v: N(codFees.s), t: 'money' }, { l: 'Online-paid revenue in period', v: sum(p.filter((r) => r.method === 'ONLINE' && r.status === 'PAID'), 'amount'), t: 'money' }],
    tables: [{ title: 'By payment method & status', columns: [{ k: 'method', l: 'Method' }, { k: 'status', l: 'Payment status' }, { k: 'orders', l: 'Orders', t: 'int' }, { k: 'amount', l: 'Amount', t: 'money' }], rows: p, totals: { method: 'Total', orders: sum(p, 'orders'), amount: sum(p, 'amount') } },
      { title: 'By delivery type', columns: [{ k: 'type', l: 'Delivery' }, { k: 'orders', l: 'Orders', t: 'int' }, { k: 'shipping', l: 'Delivery charges', t: 'money' }, { k: 'amount', l: 'Order value', t: 'money' }], rows: d, totals: { type: 'Total', orders: sum(d, 'orders'), shipping: sum(d, 'shipping'), amount: sum(d, 'amount') } }],
    note: 'Pending COD orders become “PAID” automatically when the order is marked Delivered.' };
}

async function shipping(f) {
  const today = U.istDate();
  const raw = await orders(f).leftJoin('couriers as k', 'k.id', 'o.courier_id').select('o.status', 'o.total', 'o.created_at', 'o.shipped_at', 'k.name as courier');
  const map = new Map();
  raw.forEach((r) => { const k = r.courier || '(not assigned)'; const m = map.get(k) || { courier: k, orders: 0, value: 0, transit: 0, delivered: 0, hours: 0, shippedN: 0 }; m.orders++; m.value += N(r.total); if (r.status === 'shipped') m.transit++; if (r.status === 'delivered') m.delivered++;
    if (r.shipped_at) { m.hours += (new Date(r.shipped_at.replace(' ', 'T') + 'Z') - new Date(r.created_at.replace(' ', 'T') + 'Z')) / 36e5; m.shippedN++; } map.set(k, m); });
  const rows = [...map.values()].map((m) => ({ courier: m.courier, orders: m.orders, value: m.value, transit: m.transit, delivered: m.delivered, avgdays: m.shippedN ? m.hours / m.shippedN / 24 : null })).sort((a, b) => b.orders - a.orders);
  const pending = await db('orders').whereIn('status', ['placed', 'confirmed', 'packed']).orderBy('id').limit(300);
  const pend = pending.map((o) => ({ no: o.order_no, _id: o.id, date: o.created_at, age: daysBetween(o.created_date, today), customer: o.ship_name, place: `${o.ship_city}, ${o.ship_state}`, pay: o.payment_method, amount: N(o.total), status: o.status }));
  const allH = [...map.values()].reduce((a, m) => ({ h: a.h + m.hours, n: a.n + m.shippedN }), { h: 0, n: 0 });
  return { cards: [{ l: 'Waiting to be shipped — right now', v: pend.length, t: 'int', hi: true }, { l: 'Oldest waiting order (days)', v: pend.length ? Math.max(...pend.map((p) => p.age)) : 0, t: 'int' }, { l: 'Avg. time to ship (period)', v: allH.n ? `${(allH.h / allH.n / 24).toFixed(1)} days` : '—', t: 'text' }, { l: 'Orders in period', v: raw.length, t: 'int' }],
    tables: [{ title: 'Courier performance (by order date)', columns: [{ k: 'courier', l: 'Courier partner' }, { k: 'orders', l: 'Orders', t: 'int' }, { k: 'value', l: 'Order value', t: 'money' }, { k: 'transit', l: 'In transit', t: 'int' }, { k: 'delivered', l: 'Delivered', t: 'int' }, { k: 'avgdays', l: 'Avg days to ship', t: 'dec' }], rows },
      { title: 'Orders waiting to be shipped (all dates, oldest first)', columns: [{ k: 'no', l: 'Order', t: 'order' }, { k: 'date', l: 'Placed', t: 'dt' }, { k: 'age', l: 'Age (days)', t: 'int' }, { k: 'customer', l: 'Customer' }, { k: 'place', l: 'Deliver to' }, { k: 'pay', l: 'Payment' }, { k: 'amount', l: 'Amount', t: 'money' }, { k: 'status', l: 'Status' }], rows: pend }] };
}

async function geography(f) {
  const [st, ct] = await Promise.all([
    orders(f).select('o.ship_state as name').count({ orders: 'o.id' }).sum({ items: 'o.item_count', revenue: 'o.total' }).groupBy('o.ship_state').orderBy('revenue', 'desc'),
    orders(f).select('o.ship_city as name', 'o.ship_state as state').count({ orders: 'o.id' }).sum({ revenue: 'o.total' }).groupBy('o.ship_city', 'o.ship_state').orderBy('revenue', 'desc').limit(25)]);
  const mk = (a) => a.map((r) => ({ ...r, orders: N(r.orders), items: N(r.items), revenue: N(r.revenue), aov: N(r.orders) ? N(r.revenue) / N(r.orders) : 0 }));
  const S = mk(st), C = mk(ct), tot = S.reduce((a, r) => a + r.revenue, 0); S.forEach((r) => (r.share = share(r.revenue, tot)));
  return { cards: [{ l: 'States reached', v: S.length, t: 'int' }, { l: 'Top state', v: S[0] ? `${S[0].name} (${S[0].share.toFixed(0)}%)` : '—', t: 'text' }, { l: 'Revenue', v: tot, t: 'money', hi: true }],
    chart: S.length > 1 ? { title: 'Revenue by state (top 12)', labels: S.slice(0, 12).map((r) => r.name.slice(0, 14)), values: S.slice(0, 12).map((r) => r.revenue) } : null,
    tables: [{ title: 'Sales by state', columns: [{ k: 'name', l: 'State' }, { k: 'orders', l: 'Orders', t: 'int' }, { k: 'items', l: 'Books', t: 'int' }, { k: 'revenue', l: 'Revenue', t: 'money' }, { k: 'share', l: '% of revenue', t: 'pct' }, { k: 'aov', l: 'Avg order', t: 'money' }], rows: S },
      { title: 'Top 25 cities', columns: [{ k: 'name', l: 'City' }, { k: 'state', l: 'State' }, { k: 'orders', l: 'Orders', t: 'int' }, { k: 'revenue', l: 'Revenue', t: 'money' }, { k: 'aov', l: 'Avg order', t: 'money' }], rows: C }] };
}

async function customers(f) {
  const nextDay = addDays(f.to, 1);
  const [newC, totalC, top, buyers] = await Promise.all([
    db('customers').where('created_at', '>=', f.from).where('created_at', '<', nextDay).count({ n: 'id' }).first(), db('customers').count({ n: 'id' }).first(),
    orders(f).join('customers as c', 'c.id', 'o.customer_id').select('c.id', 'c.name', 'c.email', 'c.phone').count({ orders: 'o.id' }).sum({ items: 'o.item_count', spent: 'o.total' }).max({ last: 'o.created_date' }).groupBy('c.id', 'c.name', 'c.email', 'c.phone').orderBy('spent', 'desc').limit(100),
    orders(f).countDistinct({ n: 'o.customer_id' }).first()]);
  const repeat = await db('orders').whereIn('customer_id', orders(f).select('o.customer_id')).where('created_date', '<', f.from).whereNotIn('status', NOT_REAL).countDistinct({ n: 'customer_id' }).first();
  const rows = top.map((r) => ({ name: r.name, _href: `/admin/customers/${r.id}`, email: r.email, phone: r.phone, orders: N(r.orders), items: N(r.items), spent: N(r.spent), last: r.last }));
  return { cards: [{ l: 'New sign-ups in period', v: N(newC.n), t: 'int' }, { l: 'Total customers', v: N(totalC.n), t: 'int' }, { l: 'Customers who ordered in period', v: N(buyers.n), t: 'int', hi: true }, { l: 'Returning customers (ordered before the period too)', v: N(repeat.n), t: 'int' }],
    tables: [{ title: 'Top customers by spend (top 100)', columns: [{ k: 'name', l: 'Customer', t: 'link' }, { k: 'email', l: 'E-mail' }, { k: 'phone', l: 'Phone' }, { k: 'orders', l: 'Orders', t: 'int' }, { k: 'items', l: 'Books', t: 'int' }, { k: 'spent', l: 'Total spent', t: 'money' }, { k: 'last', l: 'Last order', t: 'date' }], rows }] };
}

async function inventory(f) {
  const since = addDays(U.istDate(), -f.days + 1);
  const soldSql = "(select coalesce(sum(i.qty),0) from order_items i join orders o on o.id = i.order_id where i.book_id = b.id and o.created_date >= ? and o.status not in ('cancelled','returned','pending_payment'))";
  const act = () => { const x = db('books as b').where('b.is_active', true); if (f.cat) x.where('b.category_id', f.cat); return x; };
  const [sum, low, out] = await Promise.all([act().count({ titles: 'b.id' }).sum({ units: 'b.stock' }).select(db.raw('coalesce(sum(b.stock * b.price),0) as retail'), db.raw('coalesce(sum(b.stock * b.mrp),0) as mrp')).first(),
    act().where('b.stock', '>', 0).whereRaw('b.stock <= b.low_stock_at').count({ n: 'b.id' }).first(), act().where('b.stock', '<=', 0).count({ n: 'b.id' }).first()]);
  const q = act().leftJoin('categories as c', 'c.id', 'b.category_id').leftJoin('authors as a', 'a.id', 'b.author_id')
    .select('b.id', 'b.title', 'b.sku', 'b.stock', 'b.price', 'c.name as category', 'a.name as author', db.raw(`${soldSql} as sold`, [since]));
  if (f.view === 'low') q.where('b.stock', '>', 0).whereRaw('b.stock <= b.low_stock_at').orderBy('b.stock');
  else if (f.view === 'out') q.where('b.stock', '<=', 0).orderBy('b.title');
  else if (f.view === 'dead') q.where('b.stock', '>', 0).whereRaw(`${soldSql} = 0`, [since]).orderByRaw('b.stock * b.price desc');
  else q.orderBy('b.title');
  const rows = (await q.limit(1500)).map((r) => ({ title: r.title, _href: `/admin/books/${r.id}/edit`, sku: r.sku, category: r.category, author: r.author, stock: N(r.stock), price: N(r.price), value: N(r.stock) * N(r.price), sold: N(r.sold) }));
  if (f.view === 'out') rows.sort((a, b) => b.sold - a.sold);
  const lbl = { all: 'All active books', low: 'Low stock', out: 'Out of stock (most in-demand first)', dead: `Dead stock — in stock but nothing sold in ${f.days} days` }[f.view];
  return { cards: [{ l: 'Active titles', v: N(sum.titles), t: 'int' }, { l: 'Copies in stock', v: N(sum.units), t: 'int' }, { l: 'Stock value (at selling price)', v: N(sum.retail), t: 'money', hi: true }, { l: 'Stock value (at MRP)', v: N(sum.mrp), t: 'money' }, { l: 'Low stock titles', v: N(low.n), t: 'int' }, { l: 'Out of stock titles', v: N(out.n), t: 'int' }],
    tables: [{ title: lbl, columns: [{ k: 'title', l: 'Book', t: 'link' }, { k: 'sku', l: 'SKU' }, { k: 'category', l: 'Category' }, { k: 'author', l: 'Author' }, { k: 'stock', l: 'In stock', t: 'int' }, { k: 'price', l: 'Price', t: 'money' }, { k: 'value', l: 'Stock value', t: 'money' }, { k: 'sold', l: `Sold (last ${f.days} days)`, t: 'int' }], rows, totals: { title: 'Total', stock: rows.reduce((a, r) => a + r.stock, 0), value: rows.reduce((a, r) => a + r.value, 0) } }],
    note: 'Inventory is a live snapshot (today’s stock). The date range above does not apply. “Stock value” is stock × selling price — purchase cost is not recorded.' };
}

async function coupons(f) {
  const raw = await orders(f).whereNotNull('o.coupon_code').select('o.coupon_code as code').count({ orders: 'o.id' }).sum({ discount: 'o.discount', gross: 'o.subtotal', revenue: 'o.total' }).groupBy('o.coupon_code').orderBy('discount', 'desc');
  const rows = raw.map((r) => ({ code: r.code, orders: N(r.orders), discount: N(r.discount), gross: N(r.gross), revenue: N(r.revenue), avg: N(r.orders) ? N(r.discount) / N(r.orders) : 0, pct: share(N(r.discount), N(r.gross)) }));
  const T = rows.reduce((a, r) => ({ code: 'Total', orders: a.orders + r.orders, discount: a.discount + r.discount, gross: a.gross + r.gross, revenue: a.revenue + r.revenue }), { orders: 0, discount: 0, gross: 0, revenue: 0 });
  const all = await orders(f).count({ n: 'o.id' }).first();
  return { cards: [{ l: 'Orders using a coupon', v: T.orders, t: 'int' }, { l: '% of all orders', v: share(T.orders, N(all.n)), t: 'pct' }, { l: 'Total discount given', v: T.discount, t: 'money', hi: true }, { l: 'Revenue from coupon orders', v: T.revenue, t: 'money' }],
    tables: [{ title: 'Coupon usage', columns: [{ k: 'code', l: 'Coupon' }, { k: 'orders', l: 'Orders', t: 'int' }, { k: 'gross', l: 'Book value', t: 'money' }, { k: 'discount', l: 'Discount given', t: 'money' }, { k: 'pct', l: 'Discount %', t: 'pct' }, { k: 'avg', l: 'Avg discount / order', t: 'money' }, { k: 'revenue', l: 'Order revenue', t: 'money' }], rows, totals: T }] };
}

async function cancellations(f) {
  const base = () => { const x = db('orders as o').whereNot('o.status', 'pending_payment').where('o.created_date', '>=', f.from).where('o.created_date', '<=', f.to); if (f.pay) x.where('o.payment_method', f.pay); if (f.delivery) x.where('o.delivery_type', f.delivery); return x; };
  const list = await base().whereIn('o.status', ['cancelled', 'returned']).orderBy('o.id', 'desc').limit(1000);
  const all = await base().count({ n: 'o.id' }).first();
  const c = list.filter((o) => o.status === 'cancelled'), r = list.filter((o) => o.status === 'returned'), sum = (a) => a.reduce((x, o) => x + N(o.total), 0);
  const rows = list.map((o) => ({ no: o.order_no, _id: o.id, date: o.created_at, customer: o.ship_name, amount: N(o.total), pay: `${o.payment_method} · ${o.payment_status.replace('_', ' ')}`, status: o.status, note: o.admin_note || '' }));
  return { cards: [{ l: 'Cancelled orders', v: `${c.length} · ${U.money(sum(c))}`, t: 'text' }, { l: 'Returned orders', v: `${r.length} · ${U.money(sum(r))}`, t: 'text' }, { l: 'Cancellation + return rate', v: share(list.length, N(all.n)), t: 'pct', hi: true }, { l: 'Paid online, refund pending', v: list.filter((o) => o.payment_status === 'REFUND_DUE').length, t: 'int' }],
    tables: [{ title: 'Cancelled & returned orders (by order date)', columns: [{ k: 'no', l: 'Order', t: 'order' }, { k: 'date', l: 'Placed', t: 'dt' }, { k: 'customer', l: 'Customer' }, { k: 'amount', l: 'Amount', t: 'money' }, { k: 'pay', l: 'Payment' }, { k: 'status', l: 'Status' }, { k: 'note', l: 'Internal note' }], rows }] };
}

async function register(f) {
  const raw = await orders(f).join('customers as c', 'c.id', 'o.customer_id').leftJoin('couriers as k', 'k.id', 'o.courier_id').select('o.*', 'k.name as courier').orderBy('o.id', 'desc').limit(5000);
  const rows = raw.map((o) => ({ date: o.created_at, no: o.order_no, _id: o.id, customer: o.ship_name, phone: o.ship_phone, city: o.ship_city, state: o.ship_state, items: N(o.item_count), gross: N(o.subtotal), discount: N(o.discount), delivery: N(o.shipping_charge), cod: N(o.cod_charge), net: N(o.total), pay: `${o.payment_method} · ${o.payment_status.replace('_', ' ')}`, status: o.status, courier: o.courier || '', tracking: o.tracking_no || '' }));
  const T = rows.reduce((a, r) => { for (const k of ['items', 'gross', 'discount', 'delivery', 'cod', 'net']) a[k] += r[k]; return a; }, { date: 'Total', items: 0, gross: 0, discount: 0, delivery: 0, cod: 0, net: 0 });
  return { cards: [{ l: 'Orders listed', v: rows.length, t: 'int' }, { l: 'Total value', v: T.net, t: 'money', hi: true }],
    tables: [{ title: 'Sales register (one line per order)', columns: [{ k: 'date', l: 'Date', t: 'dt' }, { k: 'no', l: 'Order', t: 'order' }, { k: 'customer', l: 'Customer' }, { k: 'phone', l: 'Phone' }, { k: 'city', l: 'City' }, { k: 'state', l: 'State' }, { k: 'items', l: 'Books', t: 'int' }, { k: 'gross', l: 'Books value', t: 'money' }, { k: 'discount', l: 'Discount', t: 'money' }, { k: 'delivery', l: 'Delivery', t: 'money' }, { k: 'cod', l: 'COD', t: 'money' }, { k: 'net', l: 'Total', t: 'money' }, { k: 'pay', l: 'Payment' }, { k: 'status', l: 'Status' }, { k: 'courier', l: 'Courier' }, { k: 'tracking', l: 'Tracking ID' }], rows, totals: T }],
    note: 'Up to the latest 5,000 orders in the period. Use CSV to open in Excel.' };
}

const ALL = ['pay', 'delivery', 'status', 'state'];
const REPORTS = [
  { key: 'sales', title: 'Sales summary', icon: '📈', desc: 'Revenue, orders and average order value by day, month or year.', run: sales, filters: [...ALL, 'group'] },
  { key: 'accounts', title: 'CA / Accounts summary', icon: '🧮', desc: 'Kitna maal bika, kitna payment aaya, kitna abhi collect karna baaki hai — month-wise, for your CA.', run: accounts, filters: ['group'] },
  { key: 'sellers', title: 'Best sellers', icon: '🏆', desc: 'Best-selling books — or switch to category, author, publisher or language.', run: sellers, filters: [...ALL, 'by', 'cat', 'sort'] },
  { key: 'register', title: 'Sales register', icon: '🧾', desc: 'Every order as one line, with totals — for your accountant.', run: register, filters: ALL },
  { key: 'payments', title: 'Payments & COD', icon: '💳', desc: 'COD vs online, cash still to collect, refunds due, delivery-type split.', run: payments, filters: ALL },
  { key: 'shipping', title: 'Shipping & couriers', icon: '🚚', desc: 'Courier performance, time to ship, orders waiting to be dispatched.', run: shipping, filters: ALL },
  { key: 'geography', title: 'Sales by state & city', icon: '🗺', desc: 'Where your customers are.', run: geography, filters: ALL },
  { key: 'customers', title: 'Customers', icon: '👥', desc: 'New vs returning customers and top buyers.', run: customers, filters: ALL },
  { key: 'inventory', title: 'Inventory & stock', icon: '📦', desc: 'Stock value, low stock, out of stock, dead stock.', run: inventory, filters: ['cat', 'view', 'days'], noDates: true },
  { key: 'coupons', title: 'Coupons', icon: '🏷', desc: 'Coupon usage and discount given.', run: coupons, filters: ['pay', 'delivery', 'status', 'state'] },
  { key: 'cancellations', title: 'Cancellations & returns', icon: '↩', desc: 'Cancelled / returned orders and the rate.', run: cancellations, filters: ['pay', 'delivery'] },
];

// ---------- routes ----------
router.get('/reports', can('reports.view'), (req, res) => res.page('admin/reports_hub', { REPORTS, title: 'Reports', nav: 'reports' }));
router.get('/reports/:key', can('reports.view'), wrap(async (req, res, next) => {
  const rep = REPORTS.find((r) => r.key === req.params.key); if (!rep) return next();
  const f = parse(req.query); const R = await rep.run(f);
  const common = { rep, REPORTS, R, f, PRESETS, query: req.query, title: rep.title, nav: 'reports' };
  if (req.query.export === 'csv') {
    const out = [`${U.csvCell(rep.title)},${f.from} to ${f.to}`, ''];
    for (const t of R.tables) {
      out.push(U.csvCell(t.title)); out.push(t.columns.map((c) => U.csvCell(c.l)).join(','));
      const line = (r) => t.columns.map((c) => U.csvCell(['money', 'dec', 'pct'].includes(c.t) && typeof r[c.k] === 'number' ? Math.round(r[c.k] * 100) / 100 : (r[c.k] ?? ''))).join(',');
      t.rows.forEach((r) => out.push(line(r))); if (t.totals) out.push(line(t.totals)); out.push('');
    }
    res.set({ 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="${rep.key}-${f.from}_to_${f.to}.csv"` });
    return res.send('\ufeff' + out.join('\n'));
  }
  if (req.query.print) return res.page('admin/report_print', { ...common, bare: true });
  res.page('admin/report', { ...common, ALL_STATES: U.INDIAN_STATES, parents: await db('categories').whereNull('parent_id').orderBy('name') });
}));
module.exports = router;
