const pad = (n) => String(n).padStart(2, '0');
const fmt = (d) => `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())}`;
const IST_MS = 5.5 * 3600e3;
exports.now = () => fmt(new Date());                         // UTC "YYYY-MM-DD HH:MM:SS"
exports.istDate = (offsetDays = 0) => fmt(new Date(Date.now() + IST_MS + offsetDays * 864e5)).slice(0, 10); // IST calendar date
exports.fmtDateTime = (s) => { if (!s) return '—'; const d = new Date(s.replace(' ', 'T') + 'Z'); return d.toLocaleString('en-GB', { timeZone: 'Asia/Kolkata', day: '2-digit', month: '2-digit', year: 'numeric', hour: 'numeric', minute: '2-digit', hour12: true }).replace(',', ','); };
exports.fmtDate = (s) => { if (!s) return '—'; const d = new Date(s.length > 10 ? s.replace(' ', 'T') + 'Z' : s + 'T00:00:00Z'); return d.toLocaleDateString('en-GB', { timeZone: s.length > 10 ? 'Asia/Kolkata' : 'UTC', day: '2-digit', month: 'short', year: 'numeric' }); };
exports.money = (n) => '₹' + (Math.round((+n || 0) * 100) / 100).toLocaleString('en-IN', { minimumFractionDigits: Number.isInteger(+n) ? 0 : 2, maximumFractionDigits: 2 });
exports.round2 = (n) => Math.round((+n || 0) * 100) / 100;
exports.slugify = (s) => String(s || '').toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9\u0900-\u097f]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 120) || 'item';
exports.uniqueSlug = async (db, table, base, ignoreId) => {
  let slug = exports.slugify(base), i = 1;
  for (;;) {
    const q = db(table).where({ slug }); if (ignoreId) q.whereNot({ id: ignoreId });
    if (!(await q.first('id'))) return slug;
    slug = `${exports.slugify(base)}-${++i}`;
  }
};
exports.esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
exports.int = (v, d = 0) => { const n = parseInt(v, 10); return Number.isFinite(n) ? n : d; };
exports.num = (v, d = 0) => { const n = parseFloat(v); return Number.isFinite(n) ? n : d; };
exports.bool = (v) => v === 'on' || v === '1' || v === 'true' || v === true || v === 1;
exports.weightLabel = (g) => (g >= 1000 ? (g / 1000).toFixed(g % 1000 ? 2 : 0).replace(/\.?0+$/, '') + ' kg' : g + ' g');
exports.csvCell = (v) => { v = String(v ?? ''); return /[",\n]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; };

// ---- permissions ----
exports.MODULES = [
  ['dashboard', 'Dashboard & statistics', ['view']],
  ['catalog', 'Books, categories', ['view', 'edit']],
  ['masters', 'Masters (author, publisher, courier)', ['view', 'edit']],
  ['orders', 'Orders & shipping assignment', ['view', 'edit']],
  ['customers', 'Customers', ['view', 'edit']],
  ['reports', 'Reports', ['view']],
  ['carts', 'Abandoned carts', ['view']],
  ['notify', 'Out-of-stock notify requests', ['view', 'edit']],
  ['shipping', 'Delivery & COD charges', ['view', 'edit']],
  ['coupons', 'Coupons', ['view', 'edit']],
  ['content', 'Banners & reviews', ['view', 'edit']],
  ['staff', 'Staff & roles', ['view', 'edit']],
  ['settings', 'Store settings', ['view', 'edit']],
];
exports.ALL_PERMS = exports.MODULES.flatMap(([m, , acts]) => acts.map((a) => `${m}.${a}`));
exports.ORDER_STATUSES = ['placed', 'confirmed', 'packed', 'shipped', 'delivered', 'cancelled', 'returned'];
exports.LANGUAGES = ['English', 'Hindi', 'Bilingual (Hindi-English)', 'Bengali', 'Marathi', 'Gujarati', 'Tamil', 'Telugu', 'Sanskrit', 'Other'];
exports.BINDINGS = ['Paperback', 'Hardcover', 'Spiral', 'Board book'];
exports.INDIAN_STATES = ['Andhra Pradesh','Arunachal Pradesh','Assam','Bihar','Chhattisgarh','Goa','Gujarat','Haryana','Himachal Pradesh','Jharkhand','Karnataka','Kerala','Madhya Pradesh','Maharashtra','Manipur','Meghalaya','Mizoram','Nagaland','Odisha','Punjab','Rajasthan','Sikkim','Tamil Nadu','Telangana','Tripura','Uttar Pradesh','Uttarakhand','West Bengal','Andaman and Nicobar Islands','Chandigarh','Dadra and Nagar Haveli and Daman and Diu','Delhi','Jammu and Kashmir','Ladakh','Lakshadweep','Puducherry'];
exports.cover = (b, thumb = true) => (b && b.image ? `/uploads/${thumb ? 't_' : ''}${b.image}` : `/cover/${b.id}.svg`);
exports.discountPct = (b) => (b.mrp > b.price ? Math.round(((b.mrp - b.price) / b.mrp) * 100) : 0);
