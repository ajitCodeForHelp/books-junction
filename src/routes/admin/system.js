const router = require('express').Router();
const bcrypt = require('bcryptjs');
const db = require('../../db');
const U = require('../../utils');
const settings = require('../../services/settings');
const { wrap, can, flash } = require('../../middleware');

// ---------- delivery & COD charges ----------
router.get('/shipping', can('shipping.view'), wrap(async (req, res) => {
  res.page('admin/shipping', { slots: await db('weight_slots').orderBy('min_g'), title: 'Delivery & COD charges', nav: 'shipping' });
}));
router.post('/shipping/slots', can('shipping.edit'), wrap(async (req, res) => {
  const mn = [].concat(req.body.min_g || []), mx = [].concat(req.body.max_g || []), st = [].concat(req.body.standard || []), ex = [].concat(req.body.express || []);
  const slots = mn.map((_, i) => ({ min_g: U.int(mn[i]), max_g: U.int(mx[i]), standard_charge: U.num(st[i]), express_charge: U.num(ex[i]) })).filter((s) => s.max_g > 0).sort((a, b) => a.min_g - b.min_g);
  for (let i = 0; i < slots.length; i++) {
    if (slots[i].min_g > slots[i].max_g) { flash(req, 'error', `Slot ${i + 1}: “from” weight is greater than “to” weight`); return res.redirect('/admin/shipping'); }
    if (i && slots[i].min_g <= slots[i - 1].max_g) { flash(req, 'error', `Slots ${i} and ${i + 1} overlap — each slot must start after the previous one ends`); return res.redirect('/admin/shipping'); }
  }
  await db.transaction(async (trx) => { await trx('weight_slots').del(); if (slots.length) await trx('weight_slots').insert(slots); });
  flash(req, 'success', 'Weight-slot charges saved'); res.redirect('/admin/shipping');
}));
router.post('/shipping/settings', can('shipping.edit'), wrap(async (req, res) => {
  const b = req.body;
  await settings.set({ free_shipping_above: U.num(b.free_shipping_above), extra_per_500g: U.num(b.extra_per_500g), cod_enabled: U.bool(b.cod_enabled) ? '1' : '0', cod_charge: U.num(b.cod_charge), cod_max_order: U.num(b.cod_max_order), online_enabled: U.bool(b.online_enabled) ? '1' : '0' });
  flash(req, 'success', 'Delivery & COD settings saved'); res.redirect('/admin/shipping');
}));

// ---------- store settings ----------
router.get('/settings', can('settings.view'), wrap(async (req, res) => res.page('admin/settings', { title: 'Store settings', nav: 'settings' })));
router.post('/settings', can('settings.edit'), wrap(async (req, res) => {
  const keys = ['store_name', 'tagline', 'email', 'phone', 'whatsapp', 'address', 'announcement', 'meta_description', 'order_prefix', 'low_stock_default'];
  const o = {}; keys.forEach((k) => (o[k] = String(req.body[k] ?? '').trim().slice(0, 500)));
  if (!o.store_name) o.store_name = 'Books Junction';
  await settings.set(o); flash(req, 'success', 'Settings saved'); res.redirect('/admin/settings');
}));

// ---------- staff ----------
router.get('/staff', can('staff.view'), wrap(async (req, res) => {
  const rows = await db('staff as s').leftJoin('roles as r', 'r.id', 's.role_id').select('s.*', 'r.name as role').orderBy('s.id');
  res.page('admin/staff', { rows, title: 'Staff', nav: 'staff' });
}));
const staffForm = async (res, s, err) => res.page('admin/staff_form', { s, roles: await db('roles').orderBy('id'), title: s.id ? 'Edit staff' : 'Add staff', nav: 'staff' });
router.get('/staff/new', can('staff.edit'), wrap((req, res) => staffForm(res, { active: true })));
router.get('/staff/:id/edit', can('staff.edit'), wrap(async (req, res, next) => { const s = await db('staff').where({ id: U.int(req.params.id) }).first(); if (!s) return next(); staffForm(res, s); }));
router.post('/staff/save', can('staff.edit'), wrap(async (req, res) => {
  const b = req.body; const id = U.int(b.id); const ex = id ? await db('staff').where({ id }).first() : null;
  const d = { name: String(b.name || '').trim(), email: String(b.email || '').trim().toLowerCase(), phone: String(b.phone || '').trim(), role_id: U.int(b.role_id), active: U.bool(b.active) };
  const pw = String(b.password || '');
  const err = !d.name ? 'Name is required' : !/^\S+@\S+\.\S+$/.test(d.email) ? 'Enter a valid e-mail' : !(await db('roles').where({ id: d.role_id }).first()) ? 'Select a role' : (!ex && pw.length < 8) || (pw && pw.length < 8) ? 'Password must be at least 8 characters' :
    (await db('staff').where({ email: d.email }).modify((q) => ex && q.whereNot({ id })).first()) ? 'Another staff member already uses this e-mail' : null;
  if (err) { flash(req, 'error', err); return staffForm(res, { ...(ex || {}), ...b, id: id || undefined, active: d.active }); }
  if (ex && ex.id === req.staff.id && !d.active) { flash(req, 'error', 'You can’t deactivate your own account'); return res.redirect('/admin/staff'); }
  if (pw) d.password_hash = bcrypt.hashSync(pw, 10);
  d.updated_at = U.now();
  if (ex) await db('staff').where({ id }).update(d); else await db('staff').insert({ ...d, created_at: U.now() });
  flash(req, 'success', 'Staff member saved'); res.redirect('/admin/staff');
}));
router.post('/staff/:id/delete', can('staff.edit'), wrap(async (req, res) => {
  const id = U.int(req.params.id);
  if (id === req.staff.id) flash(req, 'error', 'You can’t delete your own account'); else { await db('staff').where({ id }).del(); flash(req, 'success', 'Staff member removed'); }
  res.redirect('/admin/staff');
}));

// ---------- roles & permissions ----------
router.get('/roles', can('staff.view'), wrap(async (req, res) => {
  const rows = await db('roles as r').select('r.*', db.raw('(select count(*) from staff where staff.role_id = r.id) as members')).orderBy('r.id');
  res.page('admin/roles', { rows, title: 'Roles & permissions', nav: 'staff' });
}));
const roleForm = (res, r) => res.page('admin/role_form', { r, granted: new Set(JSON.parse(r.permissions || '[]')), title: r.id ? 'Edit role' : 'Add role', nav: 'staff' });
router.get('/roles/new', can('staff.edit'), (req, res) => roleForm(res, {}));
router.get('/roles/:id/edit', can('staff.edit'), wrap(async (req, res, next) => { const r = await db('roles').where({ id: U.int(req.params.id) }).first(); if (!r) return next(); roleForm(res, r); }));
router.post('/roles/save', can('staff.edit'), wrap(async (req, res) => {
  const id = U.int(req.body.id); const ex = id ? await db('roles').where({ id }).first() : null; const name = String(req.body.name || '').trim();
  if (ex && ex.is_system) { flash(req, 'error', 'The Super Admin role can’t be changed'); return res.redirect('/admin/roles'); }
  const perms = [].concat(req.body.perm || []).filter((p) => U.ALL_PERMS.includes(p));
  for (const p of [...perms]) if (p.endsWith('.edit') && !perms.includes(p.replace('.edit', '.view')) && U.ALL_PERMS.includes(p.replace('.edit', '.view'))) perms.push(p.replace('.edit', '.view'));
  const dup = name && (await db('roles').whereRaw('lower(name) = ?', [name.toLowerCase()]).modify((q) => ex && q.whereNot({ id })).first());
  if (!name || dup) { flash(req, 'error', !name ? 'Role name is required' : 'A role with this name already exists'); return roleForm(res, { ...(ex || {}), id: id || undefined, name, permissions: JSON.stringify(perms) }); }
  if (ex) await db('roles').where({ id }).update({ name, permissions: JSON.stringify(perms), updated_at: U.now() });
  else await db('roles').insert({ name, permissions: JSON.stringify(perms), created_at: U.now(), updated_at: U.now() });
  flash(req, 'success', 'Role saved'); res.redirect('/admin/roles');
}));
router.post('/roles/:id/delete', can('staff.edit'), wrap(async (req, res) => {
  const r = await db('roles').where({ id: U.int(req.params.id) }).first();
  if (!r || r.is_system) flash(req, 'error', 'This role can’t be deleted');
  else if (await db('staff').where({ role_id: r.id }).first('id')) flash(req, 'error', 'Staff members still use this role — reassign them first');
  else { await db('roles').where({ id: r.id }).del(); flash(req, 'success', 'Role deleted'); }
  res.redirect('/admin/roles');
}));
module.exports = router;
