const router = require('express').Router();
const db = require('../../db');
const U = require('../../utils');
const mount = require('./crud');
const used = async (table, col, id) => +(await db(table).where(col, id).count({ n: 'id' }).first()).n;

mount(router, { key: 'authors', table: 'authors', title: 'Authors', singular: 'Author', perm: 'masters', slug: 'name', search: ['name'], order: ['name asc'],
  extraSelect: '(select count(*) from books where books.author_id = authors.id) as books',
  columns: [{ k: 'name', l: 'Author' }, { k: 'books', l: 'Books', type: 'num' }, { k: 'is_active', l: 'Active', type: 'bool' }],
  fields: [{ k: 'name', l: 'Author name', type: 'text', required: true }, { k: 'bio', l: 'About the author', type: 'textarea' }, { k: 'is_active', l: 'Active', type: 'checkbox' }],
  defaults: { is_active: true }, canDelete: async (r) => ((await used('books', 'author_id', r.id)) ? 'This author has books — deactivate instead of deleting.' : null) });

mount(router, { key: 'publishers', table: 'publishers', title: 'Publishers', singular: 'Publisher', perm: 'masters', slug: 'name', search: ['name'], order: ['name asc'],
  extraSelect: '(select count(*) from books where books.publisher_id = publishers.id) as books',
  columns: [{ k: 'name', l: 'Publisher' }, { k: 'books', l: 'Books', type: 'num' }, { k: 'is_active', l: 'Active', type: 'bool' }],
  fields: [{ k: 'name', l: 'Publisher name', type: 'text', required: true }, { k: 'is_active', l: 'Active', type: 'checkbox' }],
  defaults: { is_active: true }, canDelete: async (r) => ((await used('books', 'publisher_id', r.id)) ? 'This publisher has books — deactivate instead of deleting.' : null) });

mount(router, { key: 'couriers', table: 'couriers', title: 'Courier partners', singular: 'Courier partner', perm: 'masters', search: ['name'], order: ['name asc'],
  extraSelect: '(select count(*) from orders where orders.courier_id = couriers.id) as orders_count',
  columns: [{ k: 'name', l: 'Courier partner' }, { k: 'tracking_url', l: 'Tracking page URL', type: 'url' }, { k: 'orders_count', l: 'Orders', type: 'num' }, { k: 'is_active', l: 'Active', type: 'bool' }],
  fields: [{ k: 'name', l: 'Courier name', type: 'text', required: true, help: 'e.g. India Post, DTDC, Trackon' },
    { k: 'tracking_url', l: 'Tracking page URL', type: 'url', help: 'The courier’s public “track consignment” page. Customers who tap “Track order” are sent here and paste their tracking number. If the courier supports it, you may include {tracking} in the URL to pre-fill the number (e.g. https://example.com/track?id={tracking}).' },
    { k: 'is_active', l: 'Active', type: 'checkbox' }],
  defaults: { is_active: true },
  validate: (d) => { if (d.tracking_url && !/^https?:\/\//i.test(d.tracking_url)) throw Object.assign(new Error('Tracking URL must start with http:// or https://'), { user: true }); },
  canDelete: async (r) => ((await used('orders', 'courier_id', r.id)) ? 'Orders were shipped with this courier — deactivate instead of deleting.' : null) });

mount(router, { key: 'categories', table: 'categories', title: 'Categories', singular: 'Category', perm: 'catalog', slug: 'name', search: ['name'], order: ['coalesce(parent_id, id) asc', 'parent_id is not null', 'sort_order asc', 'name asc'],
  extraSelect: '(select name from categories p where p.id = categories.parent_id) as parent_name, (select count(*) from books where books.category_id = categories.id or books.subcategory_id = categories.id) as books',
  columns: [{ k: 'name', l: 'Category', type: 'catname' }, { k: 'books', l: 'Books', type: 'num' }, { k: 'show_on_home', l: 'On home page', type: 'bool' }, { k: 'is_active', l: 'Active', type: 'bool' }],
  fields: [
    { k: 'name', l: 'Name', type: 'text', required: true },
    { k: 'parent_id', l: 'Parent category', type: 'select', nullable: true, int: true, help: 'Leave empty to create a main category; choose one to create a sub-category.', options: async () => [['', '— Main category —'], ...(await db('categories').whereNull('parent_id').orderBy('name')).map((c) => [c.id, c.name])] },
    { k: 'image', l: 'Image', type: 'image', size: { width: 600, thumb: 300 }, help: 'Shown as the category tile on the home page.' },
    { k: 'description', l: 'Description (shown on category page)', type: 'textarea' },
    { k: 'show_on_home', l: 'Display on home page', type: 'checkbox', help: 'Shows this category as a tile and as a book section on the home page.' },
    { k: 'home_order', l: 'Home page order', type: 'number', help: 'Lower numbers appear first.' },
    { k: 'sort_order', l: 'Menu order', type: 'number' },
    { k: 'is_active', l: 'Active', type: 'checkbox' },
    { k: 'meta_title', l: 'SEO title', type: 'text', help: 'Optional. Defaults to “<name> Books — Buy Online”.' },
    { k: 'meta_description', l: 'SEO description', type: 'text' }],
  defaults: { is_active: true, home_order: 0, sort_order: 0 },
  validate: async (d, ex) => {
    if (ex && d.parent_id === ex.id) throw Object.assign(new Error('A category cannot be its own parent'), { user: true });
    if (ex && d.parent_id && (await used('categories', 'parent_id', ex.id))) throw Object.assign(new Error('This category has sub-categories, so it cannot become a sub-category itself'), { user: true });
  },
  canDelete: async (r) => ((await used('categories', 'parent_id', r.id)) ? 'Delete or move its sub-categories first.' : (await db('books').where('category_id', r.id).orWhere('subcategory_id', r.id).first('id')) ? 'This category has books — move them or deactivate the category instead.' : null) });

mount(router, { key: 'coupons', table: 'coupons', title: 'Coupons', singular: 'Coupon', perm: 'coupons', search: ['code', 'description'],
  columns: [{ k: 'code', l: 'Code' }, { k: 'description', l: 'Description' }, { k: 'value', l: 'Discount', type: 'coupon' }, { k: 'min_order', l: 'Min order', type: 'money' }, { k: 'used_count', l: 'Used', type: 'num' }, { k: 'ends_on', l: 'Valid till', type: 'text' }, { k: 'is_active', l: 'Active', type: 'bool' }],
  fields: [{ k: 'code', l: 'Coupon code', type: 'text', required: true, upper: true }, { k: 'description', l: 'Description', type: 'text' },
    { k: 'type', l: 'Discount type', type: 'select', options: [['percent', 'Percentage (%)'], ['flat', 'Flat amount (₹)']] },
    { k: 'value', l: 'Discount value', type: 'number', step: '0.01', required: true }, { k: 'max_discount', l: 'Maximum discount (₹, for % coupons; 0 = no cap)', type: 'number', step: '0.01' },
    { k: 'min_order', l: 'Minimum order value (₹)', type: 'number', step: '0.01' }, { k: 'usage_limit', l: 'Total usage limit (0 = unlimited)', type: 'number' },
    { k: 'starts_on', l: 'Starts on', type: 'date', nullable: true }, { k: 'ends_on', l: 'Ends on', type: 'date', nullable: true }, { k: 'is_active', l: 'Active', type: 'checkbox' }],
  defaults: { type: 'percent', is_active: true },
  validate: async (d, ex) => {
    if (d.type === 'percent' && (d.value <= 0 || d.value > 100)) throw Object.assign(new Error('Percentage must be between 1 and 100'), { user: true });
    if (d.value <= 0) throw Object.assign(new Error('Discount value must be above zero'), { user: true });
    const dup = await db('coupons').where({ code: d.code }).modify((q) => ex && q.whereNot({ id: ex.id })).first();
    if (dup) throw Object.assign(new Error('A coupon with this code already exists'), { user: true });
  } });

mount(router, { key: 'banners', table: 'banners', title: 'Home banners', singular: 'Banner', perm: 'content', timestamps: false, nav: 'banners', order: ['sort_order asc', 'id asc'],
  columns: [{ k: 'image', l: 'Image', type: 'img' }, { k: 'title', l: 'Title' }, { k: 'link', l: 'Link' }, { k: 'sort_order', l: 'Order', type: 'num' }, { k: 'is_active', l: 'Active', type: 'bool' }],
  fields: [{ k: 'title', l: 'Heading', type: 'text', required: true }, { k: 'subtitle', l: 'Sub-heading', type: 'text' },
    { k: 'image', l: 'Banner image (wide, ~1600×600)', type: 'image', size: { width: 1600, thumb: 400 }, help: 'Optional — without an image a brand-coloured banner is shown.' },
    { k: 'link', l: 'Link (e.g. /category/fiction)', type: 'text' }, { k: 'button_text', l: 'Button text', type: 'text' }, { k: 'sort_order', l: 'Order', type: 'number' }, { k: 'is_active', l: 'Active', type: 'checkbox' }],
  defaults: { is_active: true, button_text: 'Shop now', sort_order: 0 } });
module.exports = router;
