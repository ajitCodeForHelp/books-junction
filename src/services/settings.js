const db = require('../db');
const DEFAULTS = {
  store_name: 'Books Junction', tagline: 'Your one-stop junction for every book',
  email: 'hello@booksjunction.local', phone: '+91 00000 00000', address: '',
  free_shipping_above: '499', extra_per_500g: '25', cod_enabled: '1', cod_charge: '40', cod_max_order: '5000',
  online_enabled: '1', low_stock_default: '5', order_prefix: 'ORD-', whatsapp: '',
  announcement: 'Free standard delivery on orders above ₹499 • Cash on Delivery available',
  meta_description: 'Buy books online at Books Junction — fiction, academic, competitive exams, children and more in English & Hindi. Fast delivery across India.',
};
let cache = null;
async function load() { const rows = await db('settings').select(); cache = { ...DEFAULTS }; rows.forEach((r) => (cache[r.k] = r.v)); return cache; }
module.exports = {
  DEFAULTS,
  async all() { return cache || load(); },
  async get(k) { return (await this.all())[k]; },
  async set(obj) {
    for (const [k, v] of Object.entries(obj)) {
      const val = String(v ?? '');
      const upd = await db('settings').where({ k }).update({ v: val });
      if (!upd) await db('settings').insert({ k, v: val });
    }
    cache = null;
  },
  invalidate() { cache = null; },
};
