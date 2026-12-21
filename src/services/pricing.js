// Shipping, COD, coupon and cart totals — one place so cart, checkout and order creation agree.
const db = require('../db');
const settings = require('./settings');
const { round2 } = require('../utils');

async function shippingFor(weightG, type, subtotal) {
  const s = await settings.all();
  const slots = await db('weight_slots').orderBy('min_g');
  if (!slots.length || weightG <= 0) return { charge: 0, free: false };
  let slot = slots.find((x) => weightG >= x.min_g && weightG <= x.max_g);
  const key = type === 'express' ? 'express_charge' : 'standard_charge';
  let charge;
  if (slot) charge = slot[key];
  else { // heavier than the last slot: last slot price + extra for each further 500 g
    const last = slots[slots.length - 1];
    charge = last[key] + Math.ceil((weightG - last.max_g) / 500) * (+s.extra_per_500g || 0);
  }
  const freeAbove = +s.free_shipping_above || 0;
  if (type !== 'express' && freeAbove > 0 && subtotal >= freeAbove) return { charge: 0, free: true, base: charge };
  return { charge: round2(charge), free: false, base: charge };
}

async function validateCoupon(code, subtotal) {
  if (!code) return { error: 'Enter a coupon code' };
  const c = await db('coupons').whereRaw('upper(code) = ?', [String(code).trim().toUpperCase()]).first();
  const today = require('../utils').istDate();
  if (!c || !c.is_active) return { error: 'Invalid coupon code' };
  if (c.starts_on && today < c.starts_on) return { error: 'This coupon is not active yet' };
  if (c.ends_on && today > c.ends_on) return { error: 'This coupon has expired' };
  if (c.usage_limit && c.used_count >= c.usage_limit) return { error: 'This coupon has been fully redeemed' };
  if (subtotal < c.min_order) return { error: `Add items worth ₹${c.min_order} or more to use this coupon` };
  let discount = c.type === 'flat' ? c.value : (subtotal * c.value) / 100;
  if (c.type !== 'flat' && c.max_discount > 0) discount = Math.min(discount, c.max_discount);
  discount = round2(Math.min(discount, subtotal));
  return { coupon: c, discount };
}

// lines: [{book, qty}] ; opts: {delivery, coupon, payment}
async function totals(lines, opts = {}) {
  const s = await settings.all();
  const subtotal = round2(lines.reduce((a, l) => a + l.book.price * l.qty, 0));
  const mrpTotal = round2(lines.reduce((a, l) => a + (l.book.mrp || l.book.price) * l.qty, 0));
  const weight = lines.reduce((a, l) => a + (l.book.weight_grams || 0) * l.qty, 0);
  const itemCount = lines.reduce((a, l) => a + l.qty, 0);
  let discount = 0, couponError = null, coupon = null;
  if (opts.coupon) {
    const r = await validateCoupon(opts.coupon, subtotal);
    if (r.error) couponError = r.error; else { discount = r.discount; coupon = r.coupon; }
  }
  const delivery = opts.delivery === 'express' ? 'express' : 'standard';
  const ship = lines.length ? await shippingFor(weight, delivery, subtotal - discount) : { charge: 0 };
  const codOk = s.cod_enabled === '1' && (!+s.cod_max_order || subtotal - discount <= +s.cod_max_order);
  const cod = opts.payment === 'COD' && codOk ? round2(+s.cod_charge || 0) : 0;
  const total = round2(subtotal - discount + ship.charge + cod);
  return { subtotal, mrpTotal, savings: round2(mrpTotal - subtotal + discount), weight, itemCount, discount, coupon, couponError,
    delivery, shipping: ship.charge, freeShipping: !!ship.free, cod, codOk, codCharge: round2(+s.cod_charge || 0), total };
}
module.exports = { shippingFor, validateCoupon, totals };
