// Portable schema (MySQL/MariaDB + SQLite). Created on first start.
module.exports = async function ensureSchema(db) {
  if (await db.schema.hasTable('settings')) return false;
  const ts = (t) => { t.string('created_at', 19); t.string('updated_at', 19); };

  await db.schema.createTable('settings', (t) => { t.string('k', 80).primary(); t.text('v'); });

  await db.schema.createTable('roles', (t) => {
    t.increments('id'); t.string('name', 80).notNullable().unique(); t.text('permissions'); t.boolean('is_system').defaultTo(false); ts(t);
  });
  await db.schema.createTable('staff', (t) => {
    t.increments('id'); t.string('name', 120).notNullable(); t.string('email', 160).notNullable().unique();
    t.string('phone', 30); t.string('password_hash', 100).notNullable();
    t.integer('role_id').unsigned().references('roles.id'); t.boolean('active').defaultTo(true); t.string('last_login', 19); ts(t);
  });

  await db.schema.createTable('categories', (t) => {
    t.increments('id'); t.integer('parent_id').unsigned().nullable().index();
    t.string('name', 150).notNullable(); t.string('slug', 180).notNullable().unique();
    t.string('image', 200); t.text('description');
    t.boolean('is_active').defaultTo(true); t.boolean('show_on_home').defaultTo(false).index();
    t.integer('home_order').defaultTo(0); t.integer('sort_order').defaultTo(0);
    t.string('meta_title', 200); t.string('meta_description', 300); ts(t);
  });
  await db.schema.createTable('authors', (t) => { t.increments('id'); t.string('name', 150).notNullable(); t.string('slug', 180).notNullable().unique(); t.text('bio'); t.boolean('is_active').defaultTo(true); ts(t); });
  await db.schema.createTable('publishers', (t) => { t.increments('id'); t.string('name', 150).notNullable(); t.string('slug', 180).notNullable().unique(); t.boolean('is_active').defaultTo(true); ts(t); });
  await db.schema.createTable('couriers', (t) => {
    t.increments('id'); t.string('name', 120).notNullable(); t.string('tracking_url', 400); // may contain {tracking}
    t.boolean('is_active').defaultTo(true); ts(t);
  });

  await db.schema.createTable('books', (t) => {
    t.increments('id'); t.string('title', 250).notNullable(); t.string('slug', 280).notNullable().unique();
    t.string('sku', 60).unique(); t.string('isbn', 20).index();
    t.integer('category_id').unsigned().index(); t.integer('subcategory_id').unsigned().index();
    t.integer('author_id').unsigned().index(); t.integer('publisher_id').unsigned().index();
    t.string('language', 40).defaultTo('English').index(); t.integer('pages'); t.integer('weight_grams').defaultTo(300);
    t.string('binding', 40); t.string('edition', 60); t.integer('publish_year'); t.string('dimensions', 60);
    t.decimal('mrp', 10, 2).defaultTo(0); t.decimal('price', 10, 2).notNullable();
    t.integer('stock').defaultTo(0); t.integer('low_stock_at').defaultTo(5);
    t.text('description'); t.string('image', 200);
    t.boolean('is_active').defaultTo(true).index(); t.boolean('is_featured').defaultTo(false); t.boolean('is_trending').defaultTo(false); t.boolean('is_new').defaultTo(false);
    t.integer('sold_count').defaultTo(0); t.decimal('rating_avg', 3, 2).defaultTo(0); t.integer('rating_count').defaultTo(0);
    t.string('meta_title', 200); t.string('meta_description', 300); ts(t);
  });
  await db.schema.createTable('book_images', (t) => { t.increments('id'); t.integer('book_id').unsigned().notNullable().index(); t.string('image', 200).notNullable(); t.integer('sort_order').defaultTo(0); });

  await db.schema.createTable('customers', (t) => {
    t.increments('id'); t.string('name', 120).notNullable(); t.string('email', 160).notNullable().unique();
    t.string('phone', 30).index(); t.string('password_hash', 100).notNullable(); t.boolean('active').defaultTo(true); t.string('last_login', 19); ts(t);
  });
  await db.schema.createTable('addresses', (t) => {
    t.increments('id'); t.integer('customer_id').unsigned().notNullable().index();
    t.string('name', 120); t.string('phone', 30); t.string('line1', 250); t.string('line2', 250); t.string('landmark', 150);
    t.string('city', 100); t.string('state', 100); t.string('pincode', 12); t.boolean('is_default').defaultTo(false); ts(t);
  });
  await db.schema.createTable('cart_items', (t) => {
    t.increments('id'); t.integer('customer_id').unsigned().notNullable().index(); t.integer('book_id').unsigned().notNullable();
    t.integer('qty').defaultTo(1); ts(t); t.unique(['customer_id', 'book_id']);
  });
  await db.schema.createTable('wishlist', (t) => { t.increments('id'); t.integer('customer_id').unsigned().notNullable().index(); t.integer('book_id').unsigned().notNullable(); t.string('created_at', 19); t.unique(['customer_id', 'book_id']); });
  await db.schema.createTable('notify_requests', (t) => {
    t.increments('id'); t.integer('book_id').unsigned().notNullable().index(); t.integer('customer_id').unsigned().index();
    t.string('name', 120); t.string('email', 160); t.string('phone', 30);
    t.string('status', 20).defaultTo('waiting').index(); // waiting | available | notified
    t.string('created_at', 19); t.string('notified_at', 19);
  });
  await db.schema.createTable('reviews', (t) => {
    t.increments('id'); t.integer('book_id').unsigned().notNullable().index(); t.integer('customer_id').unsigned().notNullable();
    t.integer('rating').notNullable(); t.string('title', 150); t.text('body'); t.boolean('approved').defaultTo(false); t.string('created_at', 19);
  });

  await db.schema.createTable('weight_slots', (t) => {
    t.increments('id'); t.integer('min_g').notNullable(); t.integer('max_g').notNullable();
    t.decimal('standard_charge', 10, 2).defaultTo(0); t.decimal('express_charge', 10, 2).defaultTo(0);
  });
  await db.schema.createTable('coupons', (t) => {
    t.increments('id'); t.string('code', 40).notNullable().unique(); t.string('description', 200);
    t.string('type', 10).defaultTo('percent'); t.decimal('value', 10, 2).notNullable();
    t.decimal('min_order', 10, 2).defaultTo(0); t.decimal('max_discount', 10, 2).defaultTo(0);
    t.integer('usage_limit').defaultTo(0); t.integer('used_count').defaultTo(0);
    t.string('starts_on', 10); t.string('ends_on', 10); t.boolean('is_active').defaultTo(true); ts(t);
  });
  await db.schema.createTable('banners', (t) => {
    t.increments('id'); t.string('title', 150); t.string('subtitle', 250); t.string('image', 200); t.string('link', 250);
    t.string('button_text', 40); t.integer('sort_order').defaultTo(0); t.boolean('is_active').defaultTo(true);
  });

  await db.schema.createTable('orders', (t) => {
    t.increments('id'); t.string('order_no', 30).notNullable().unique(); t.integer('customer_id').unsigned().notNullable().index();
    t.string('status', 20).defaultTo('placed').index(); // placed confirmed packed shipped delivered cancelled returned
    t.string('payment_method', 10).notNullable(); t.string('payment_status', 12).defaultTo('PENDING');
    t.string('delivery_type', 12).defaultTo('standard');
    t.decimal('subtotal', 10, 2); t.decimal('discount', 10, 2).defaultTo(0); t.string('coupon_code', 40);
    t.decimal('shipping_charge', 10, 2).defaultTo(0); t.decimal('cod_charge', 10, 2).defaultTo(0); t.decimal('total', 10, 2);
    t.integer('total_weight').defaultTo(0); t.integer('item_count').defaultTo(0);
    t.string('ship_name', 120); t.string('ship_phone', 30); t.string('ship_line1', 250); t.string('ship_line2', 250); t.string('ship_landmark', 150);
    t.string('ship_city', 100); t.string('ship_state', 100); t.string('ship_pincode', 12);
    t.integer('courier_id').unsigned().nullable(); t.string('tracking_no', 80); t.string('shipped_at', 19);
    t.string('rzp_order_id', 60); t.string('rzp_payment_id', 60);
    t.text('customer_note'); t.text('admin_note');
    t.string('created_date', 10).index(); ts(t);
  });
  await db.schema.createTable('order_items', (t) => {
    t.increments('id'); t.integer('order_id').unsigned().notNullable().index(); t.integer('book_id').unsigned();
    t.string('title', 250); t.string('slug', 280); t.string('image', 200); t.decimal('price', 10, 2); t.decimal('mrp', 10, 2); t.integer('qty'); t.integer('weight_grams');
  });
  await db.schema.createTable('order_history', (t) => { t.increments('id'); t.integer('order_id').unsigned().notNullable().index(); t.string('status', 30); t.string('note', 300); t.string('by_name', 120); t.string('created_at', 19); });

  await db.schema.createTable('sessions', (t) => { t.string('sid', 128).primary(); t.text('sess'); t.bigInteger('expires').index(); });
  return true;
};
