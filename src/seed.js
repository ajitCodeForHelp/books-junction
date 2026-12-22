// Base data runs automatically on first start. Demo catalogue: `node src/seed.js --demo`
const bcrypt = require('bcryptjs');
const db = require('./db');
const cfg = require('./config');
const { now, slugify, ALL_PERMS } = require('./utils');

async function seedBase() {
  const t = now();
  if (!(await db('roles').first())) {
    const view = ALL_PERMS.filter((p) => p.endsWith('.view'));
    await db('roles').insert([
      { name: 'Super Admin', permissions: JSON.stringify(['*']), is_system: true, created_at: t, updated_at: t },
      { name: 'Manager', permissions: JSON.stringify(ALL_PERMS.filter((p) => !p.startsWith('staff.') && p !== 'settings.edit')), created_at: t, updated_at: t },
      { name: 'Order Executive', permissions: JSON.stringify(['dashboard.view', 'orders.view', 'orders.edit', 'customers.view', 'notify.view', 'catalog.view']), created_at: t, updated_at: t },
      { name: 'Catalog Editor', permissions: JSON.stringify(['catalog.view', 'catalog.edit', 'masters.view', 'masters.edit', 'notify.view']), created_at: t, updated_at: t },
      { name: 'Viewer', permissions: JSON.stringify(view), created_at: t, updated_at: t },
    ]);
  }
  if (!(await db('settings').where({ k: 'migr_reports' }).first())) {   // one-time: existing Manager roles get Reports access
    const mgr = await db('roles').where({ name: 'Manager' }).first();
    if (mgr) { const p = JSON.parse(mgr.permissions || '[]'); if (!p.includes('reports.view')) await db('roles').where({ id: mgr.id }).update({ permissions: JSON.stringify([...p, 'reports.view']) }); }
    await db('settings').insert({ k: 'migr_reports', v: '1' });
  }
  if (!(await db('staff').first())) {
    const role = await db('roles').where({ name: 'Super Admin' }).first();
    await db('staff').insert({ name: 'Store Owner', email: cfg.admin.email.toLowerCase(), password_hash: bcrypt.hashSync(cfg.admin.password, 10), role_id: role.id, active: true, created_at: t, updated_at: t });
    console.log(`Created first admin: ${cfg.admin.email} (password from ADMIN_PASSWORD / default ChangeMe@123) — change it after login.`);
  }
  if (!(await db('couriers').first())) {
    await db('couriers').insert([
      { name: 'India Post', tracking_url: 'https://www.indiapost.gov.in/_layouts/15/dop.portal.tracking/trackconsignment.aspx', is_active: true },
      { name: 'DTDC', tracking_url: 'https://www.dtdc.in/tracking.asp', is_active: true },
      { name: 'Pushpak Courier', tracking_url: '', is_active: true },
      { name: 'Trackon', tracking_url: 'https://www.trackoncourier.com/', is_active: true },
      { name: 'Uber Bikes', tracking_url: '', is_active: true },
    ].map((c) => ({ ...c, created_at: t, updated_at: t })));
  }
  if (!(await db('weight_slots').first())) {
    await db('weight_slots').insert([
      { min_g: 0, max_g: 500, standard_charge: 40, express_charge: 90 },
      { min_g: 501, max_g: 1000, standard_charge: 60, express_charge: 130 },
      { min_g: 1001, max_g: 2000, standard_charge: 90, express_charge: 190 },
      { min_g: 2001, max_g: 5000, standard_charge: 150, express_charge: 320 },
    ]);
  }
}

async function seedDemo() {
  if (await db('books').first()) return console.log('Catalogue already has books — demo skipped.');
  const t = now();
  const cat = async (name, parent = null, o = {}) => (await db('categories').insert({ name, slug: slugify(name) + (parent ? '' : ''), parent_id: parent, is_active: true, created_at: t, updated_at: t, ...o }))[0];
  const tree = {
    'Fiction': ['Novels', 'Classics', 'Thriller & Mystery'], 'Self-Help & Business': ['Self Improvement', 'Business & Finance'],
    'Academic': ['School (Class 6-12)', 'Engineering', 'Medical'], 'Competitive Exams': ['UPSC / Civil Services', 'SSC & Banking'],
    'Children': ['Story Books', 'Activity & Colouring'], 'Hindi Literature': ['Hindi Novels', 'Hindi Poetry'], 'Religion & Spirituality': ['Gita & Scriptures'],
  };
  const ids = {}; let ord = 1;
  for (const [p, subs] of Object.entries(tree)) {
    const pid = await cat(p, null, { show_on_home: ['Fiction', 'Self-Help & Business', 'Competitive Exams', 'Children'].includes(p), home_order: ord++, sort_order: ord });
    ids[p] = pid; for (const s of subs) ids[s] = await cat(s, pid);
  }
  const mkA = async (n) => (await db('authors').insert({ name: n, slug: slugify(n), is_active: true, created_at: t, updated_at: t }))[0];
  const mkP = async (n) => (await db('publishers').insert({ name: n, slug: slugify(n), is_active: true, created_at: t, updated_at: t }))[0];
  const A = {}, P = {};
  const rows = [
    // title, author, publisher, sub, lang, pages, grams, mrp, price, stock, flags
    ['The Alchemist', 'Paulo Coelho', 'HarperCollins', 'Novels', 'English', 208, 220, 399, 299, 40, 'ft'],
    ['Wings of Fire', 'A. P. J. Abdul Kalam', 'Universities Press', 'Self Improvement', 'English', 180, 200, 350, 280, 35, 'ft'],
    ['Atomic Habits', 'James Clear', 'Penguin Random House', 'Self Improvement', 'English', 320, 380, 799, 549, 60, 'ftn'],
    ['The Psychology of Money', 'Morgan Housel', 'Jaico Publishing', 'Business & Finance', 'English', 252, 280, 399, 319, 50, 't'],
    ['Rich Dad Poor Dad', 'Robert Kiyosaki', 'Manjul Publishing', 'Business & Finance', 'English', 336, 300, 399, 299, 0, 't'],
    ['Think and Grow Rich', 'Napoleon Hill', 'Fingerprint Publishing', 'Self Improvement', 'English', 238, 250, 250, 175, 70, ''],
    ['Pride and Prejudice', 'Jane Austen', 'Penguin Classics', 'Classics', 'English', 432, 330, 350, 249, 25, ''],
    ['1984', 'George Orwell', 'Penguin Classics', 'Classics', 'English', 328, 280, 299, 229, 30, 'n'],
    ['Animal Farm', 'George Orwell', 'Penguin Classics', 'Classics', 'English', 112, 120, 199, 149, 45, ''],
    ['The Girl on the Train', 'Paula Hawkins', 'Penguin Random House', 'Thriller & Mystery', 'English', 336, 300, 399, 289, 18, 'n'],
    ['Sherlock Holmes: The Complete Novels', 'Arthur Conan Doyle', 'Fingerprint Publishing', 'Thriller & Mystery', 'English', 1100, 780, 599, 399, 12, ''],
    ['Indian Polity', 'M. Laxmikanth', 'McGraw Hill', 'UPSC / Civil Services', 'English', 900, 1100, 1195, 995, 80, 'ft'],
    ['Indian Polity (Hindi)', 'M. Laxmikanth', 'McGraw Hill', 'UPSC / Civil Services', 'Hindi', 900, 1100, 1195, 995, 40, ''],
    ['Quantitative Aptitude for Competitive Exams', 'R. S. Aggarwal', 'S. Chand', 'SSC & Banking', 'English', 780, 900, 780, 640, 100, 't'],
    ['Objective General English', 'S. P. Bakshi', 'Arihant', 'SSC & Banking', 'English', 656, 700, 450, 390, 55, ''],
    ['NCERT Mathematics Class 10', 'NCERT', 'NCERT', 'School (Class 6-12)', 'English', 360, 420, 100, 90, 200, ''],
    ['NCERT Science Class 10', 'NCERT', 'NCERT', 'School (Class 6-12)', 'Hindi', 280, 340, 90, 80, 150, ''],
    ['Concepts of Physics Vol. 1', 'H. C. Verma', 'Bharati Bhawan', 'Engineering', 'English', 450, 600, 590, 520, 45, 't'],
    ['Gray\'s Anatomy for Students', 'Richard Drake', 'Elsevier', 'Medical', 'English', 1100, 1700, 2800, 2450, 6, ''],
    ['The Jungle Book', 'Rudyard Kipling', 'Om Books', 'Story Books', 'English', 160, 180, 199, 149, 60, 'n'],
    ['Panchatantra Stories', 'Vishnu Sharma', 'Om Books', 'Story Books', 'Bilingual (Hindi-English)', 144, 200, 250, 199, 75, ''],
    ['Big Colouring Book for Kids', 'Wonder House', 'Wonder House Books', 'Activity & Colouring', 'English', 96, 260, 199, 129, 90, 'n'],
    ['गोदान', 'प्रेमचंद', 'Rajkamal Prakashan', 'Hindi Novels', 'Hindi', 328, 300, 250, 199, 35, 't'],
    ['मधुशाला', 'हरिवंश राय बच्चन', 'Hind Pocket Books', 'Hindi Poetry', 'Hindi', 120, 110, 150, 120, 50, ''],
    ['Srimad Bhagavad Gita', 'Gita Press', 'Gita Press Gorakhpur', 'Gita & Scriptures', 'Hindi', 600, 520, 120, 100, 120, 'f'],
    ['Ikigai', 'Héctor García', 'Penguin Random House', 'Self Improvement', 'English', 208, 200, 399, 299, 0, ''],
  ];
  let i = 0;
  for (const [title, au, pub, sub, lang, pages, g, mrp, price, stock, fl] of rows) {
    A[au] = A[au] || (await mkA(au)); P[pub] = P[pub] || (await mkP(pub));
    const subRow = await db('categories').where({ id: ids[sub] }).first();
    await db('books').insert({ title, slug: slugify(title) + '-' + (++i), sku: 'BJ' + String(1000 + i), isbn: '97' + String(8100000000 + i * 7919).padStart(11, '0'),
      category_id: subRow.parent_id, subcategory_id: subRow.id, author_id: A[au], publisher_id: P[pub], language: lang, pages, weight_grams: g,
      binding: g > 700 ? 'Hardcover' : 'Paperback', edition: '2024', publish_year: 2024, mrp, price, stock, low_stock_at: 5,
      description: `${title} by ${au}. A popular title from ${pub}.\nThis is demo catalogue data — replace it from the admin panel with your real stock.`,
      is_active: true, is_featured: fl.includes('f'), is_trending: fl.includes('t'), is_new: fl.includes('n'), sold_count: Math.floor(Math.random() * 200), created_at: t, updated_at: t });
  }
  await db('banners').insert([
    { title: 'Read more, pay less', subtitle: 'Up to 40% off on bestsellers & new arrivals', link: '/search?sort=discount', button_text: 'Shop deals', sort_order: 1, is_active: true },
    { title: 'Crack your next exam', subtitle: 'UPSC, SSC, Banking & school textbooks in English and Hindi', link: '/category/competitive-exams', button_text: 'Explore exam books', sort_order: 2, is_active: true },
  ]);
  await db('coupons').insert({ code: 'WELCOME10', description: '10% off your order (max ₹100)', type: 'percent', value: 10, min_order: 299, max_discount: 100, is_active: true, created_at: t, updated_at: t });
  console.log('Demo catalogue created (26 books, 7 categories, 1 coupon WELCOME10).');
}
module.exports = { seedBase, seedDemo };
if (require.main === module) (async () => {
  await require('./schema')(db); await seedBase();
  if (process.argv.includes('--demo')) await seedDemo();
  await db.destroy();
})();
