// Generic admin CRUD driven by a config object (list + form + save + delete).
const db = require('../../db');
const U = require('../../utils');
const { wrap, can, flash } = require('../../middleware');
const { upload, saveImage, removeImage } = require('../../services/upload');
const catalog = require('../../services/catalog');

module.exports = function mount(router, cfg) {
  const base = '/' + cfg.key;
  const imgField = cfg.fields.find((f) => f.type === 'image');
  const loadOptions = async (fields) => { for (const f of fields) if (typeof f.options === 'function') f.opts = await f.options(); else f.opts = f.options; };

  router.get(base, can(cfg.perm + '.view'), wrap(async (req, res) => {
    const page = Math.max(1, U.int(req.query.page, 1)), per = 30, q = String(req.query.q || '').trim();
    const mk = () => { const x = db(cfg.table); if (q && cfg.search) x.where((w) => cfg.search.forEach((c) => w.orWhere(c, 'like', `%${q}%`))); return x; };
    const total = +(await mk().count({ n: 'id' }).first()).n;
    const sel = mk().select(`${cfg.table}.*`); if (cfg.extraSelect) sel.select(db.raw(cfg.extraSelect));
    (cfg.order || ['id desc']).forEach((o) => sel.orderByRaw(o));
    const rows = await sel.limit(per).offset((page - 1) * per);
    res.page('admin/crud_list', { cfg, rows, q, page, pages: Math.ceil(total / per), total, title: cfg.title, nav: cfg.nav || cfg.key });
  }));
  const form = async (req, res, row, errMsg) => {
    await loadOptions(cfg.fields);
    res.page('admin/crud_form', { cfg, row, title: (row.id ? 'Edit ' : 'Add ') + cfg.singular, nav: cfg.nav || cfg.key, errMsg });
  };
  router.get(`${base}/new`, can(cfg.perm + '.edit'), wrap((req, res) => form(req, res, { ...(cfg.defaults || {}) })));
  router.get(`${base}/:id/edit`, can(cfg.perm + '.edit'), wrap(async (req, res, next) => {
    const row = await db(cfg.table).where({ id: U.int(req.params.id) }).first(); if (!row) return next();
    form(req, res, row);
  }));
  router.post(`${base}/save`, can(cfg.perm + '.edit'), imgField ? upload.single(imgField.k) : (req, res, next) => next(), wrap(async (req, res) => {
    const id = U.int(req.body.id); const existing = id ? await db(cfg.table).where({ id }).first() : null;
    const data = {};
    for (const f of cfg.fields) {
      if (f.type === 'image') continue; const v = req.body[f.k];
      if (f.type === 'checkbox') data[f.k] = U.bool(v);
      else if (f.type === 'number') data[f.k] = v === '' || v === undefined ? (f.nullable ? null : 0) : U.num(v);
      else if (f.type === 'select' && f.nullable) data[f.k] = v ? (f.int ? U.int(v) : v) : null;
      else data[f.k] = f.upper ? String(v || '').trim().toUpperCase() : String(v ?? '').trim() || (f.nullable ? null : '');
    }
    try {
      for (const f of cfg.fields) if (f.required && (data[f.k] === '' || data[f.k] === null || data[f.k] === undefined)) throw Object.assign(new Error(`${f.l} is required`), { user: true });
      if (cfg.validate) await cfg.validate(data, existing, req);
      if (cfg.slug) data.slug = await U.uniqueSlug(db, cfg.table, data[cfg.slug], id);
      if (imgField) {
        if (req.file) { data[imgField.k] = await saveImage(req.file, imgField.size); if (existing) removeImage(existing[imgField.k]); }
        else if (existing && U.bool(req.body.remove_image)) { removeImage(existing[imgField.k]); data[imgField.k] = null; }
      }
      if (cfg.timestamps !== false) data.updated_at = U.now();
      if (existing) await db(cfg.table).where({ id }).update(data); else { if (cfg.timestamps !== false) data.created_at = U.now(); await db(cfg.table).insert(data); }
    } catch (e) {
      if (!e.user) throw e; flash(req, 'error', e.message);
      return form(req, res, { ...(existing || {}), ...req.body, id: id || undefined, ...(existing && imgField ? { [imgField.k]: existing[imgField.k] } : {}) });
    }
    catalog.invalidate();
    flash(req, 'success', `${cfg.singular} saved`); res.redirect('/admin' + base);
  }));
  router.post(`${base}/:id/delete`, can(cfg.perm + '.edit'), wrap(async (req, res) => {
    const row = await db(cfg.table).where({ id: U.int(req.params.id) }).first();
    if (row) {
      const block = cfg.canDelete ? await cfg.canDelete(row) : null;
      if (block) flash(req, 'error', block);
      else { await db(cfg.table).where({ id: row.id }).del(); if (imgField) removeImage(row[imgField.k]); catalog.invalidate(); flash(req, 'success', `${cfg.singular} deleted`); }
    }
    res.redirect('/admin' + base);
  }));
};
