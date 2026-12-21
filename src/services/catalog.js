const db = require('../db');

// ---- category tree, cached for 60s (invalidate() after admin edits) ----
let treeCache = null, treeAt = 0;
async function tree() {
  if (treeCache && Date.now() - treeAt < 60e3) return treeCache;
  const rows = await db('categories').where('is_active', true).orderBy(['sort_order', 'name']);
  const parents = rows.filter((r) => !r.parent_id).map((p) => ({ ...p, children: rows.filter((c) => c.parent_id === p.id) }));
  treeCache = { parents, byId: new Map(rows.map((r) => [r.id, r])), bySlug: new Map(rows.map((r) => [r.slug, r])) }; treeAt = Date.now();
  return treeCache;
}
const invalidate = () => { treeCache = null; };

const CARD_COLS = ['b.id', 'b.title', 'b.slug', 'b.price', 'b.mrp', 'b.stock', 'b.image', 'b.language', 'b.rating_avg', 'b.rating_count', 'b.is_new', 'a.name as author_name', 'a.slug as author_slug'];
const PRICE_BUCKETS = { '0-200': [0, 200], '200-500': [200, 500], '500-1000': [500, 1000], '1000-': [1000, 1e9] };

function base() {
  return db('books as b').leftJoin('authors as a', 'a.id', 'b.author_id').leftJoin('publishers as p', 'p.id', 'b.publisher_id').where('b.is_active', true);
}
// scope = filters that define the "universe" (search text, category, author, publisher); filters = refinements
function applyScope(q, { text, cat, author, publisher }) {
  if (cat) q.where(cat.parent_id ? 'b.subcategory_id' : 'b.category_id', cat.id);
  if (author) q.where('b.author_id', author.id);
  if (publisher) q.where('b.publisher_id', publisher.id);
  if (text) {
    for (const term of text.trim().split(/\s+/).slice(0, 6)) {
      const like = `%${term.replace(/[%_]/g, '')}%`;
      q.where((w) => w.where('b.title', 'like', like).orWhere('a.name', 'like', like).orWhere('p.name', 'like', like).orWhere('b.isbn', 'like', like).orWhere('b.sku', 'like', like)
        .orWhereIn('b.category_id', db('categories').select('id').where('name', 'like', like)).orWhereIn('b.subcategory_id', db('categories').select('id').where('name', 'like', like)));
    }
  }
  return q;
}
function applyFilters(q, f) {
  if (f.lang && f.lang.length) q.whereIn('b.language', f.lang);
  if (f.authors && f.authors.length) q.whereIn('a.slug', f.authors);
  if (f.price && PRICE_BUCKETS[f.price]) { const [lo, hi] = PRICE_BUCKETS[f.price]; q.where('b.price', '>=', lo).where('b.price', '<', hi); }
  if (f.instock) q.where('b.stock', '>', 0);
  if (f.discount) q.whereRaw('b.mrp > b.price');
  return q;
}
const SORTS = {
  relevance: (q) => q.orderBy([{ column: 'b.stock', order: 'desc' }, { column: 'b.sold_count', order: 'desc' }, { column: 'b.id', order: 'desc' }]),
  new: (q) => q.orderBy('b.id', 'desc'),
  popular: (q) => q.orderBy([{ column: 'b.sold_count', order: 'desc' }, { column: 'b.id', order: 'desc' }]),
  price_asc: (q) => q.orderBy('b.price', 'asc'), price_desc: (q) => q.orderBy('b.price', 'desc'),
  discount: (q) => q.orderByRaw('(b.mrp - b.price) / nullif(b.mrp, 0) desc'),
  rating: (q) => q.orderBy([{ column: 'b.rating_avg', order: 'desc' }, { column: 'b.rating_count', order: 'desc' }]),
};

async function list(scope, f = {}, page = 1, per = 24) {
  const countQ = applyFilters(applyScope(base(), scope), f).clone().clearSelect().count({ n: 'b.id' }).first();
  const total = +(await countQ).n;
  const q = applyFilters(applyScope(base(), scope), f).select(CARD_COLS);
  (SORTS[f.sort] || SORTS.relevance)(q);
  const items = await q.limit(per).offset((page - 1) * per);
  return { items, total, pages: Math.max(1, Math.ceil(total / per)), page };
}
async function facets(scope) {
  const q = () => applyScope(base(), scope);
  const [languages, authors] = await Promise.all([
    q().select('b.language').count({ n: 'b.id' }).groupBy('b.language').orderBy('n', 'desc').limit(10),
    q().whereNotNull('a.id').select('a.name', 'a.slug').count({ n: 'b.id' }).groupBy('a.id', 'a.name', 'a.slug').orderBy('n', 'desc').limit(12),
  ]);
  return { languages: languages.filter((l) => l.language), authors };
}
const cards = (extra) => base().select(CARD_COLS).modify(extra);

module.exports = { tree, invalidate, list, facets, cards, base, CARD_COLS, PRICE_BUCKETS };
