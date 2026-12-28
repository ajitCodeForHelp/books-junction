# Books Junction — online book store

Storefront + admin panel. **Node.js 22.5+ · Express · server-rendered EJS (best for SEO, tiny RAM footprint) · SQL via Knex (MySQL/MariaDB in production, SQLite for local dev).**
Idle memory is ~80–120 MB, so a 2 vCPU / 4 GB Lightsail instance has plenty of room for the app, MySQL and Nginx.

## Run locally
```bash
npm install
cp .env.example .env        # set DB_CLIENT=sqlite for local use
SEED_DEMO=1 npm start       # first start creates tables, first admin and a demo catalogue
```
Site: http://localhost:3000 · Admin: http://localhost:3000/admin (`ADMIN_EMAIL` / `ADMIN_PASSWORD` from `.env`, default `admin@booksjunction.local` / `ChangeMe@123` — change immediately).
Tests: start a fresh demo server on port 3100, then `BASE=http://localhost:3100 node test/smoke.js`.

## Deploy on Lightsail (Ubuntu 22.04)
1. `sudo apt install -y nginx mysql-server` · install Node 22 (nodesource) · `sudo npm i -g pm2`
2. MySQL: `CREATE DATABASE booksjunction CHARACTER SET utf8mb4; CREATE USER 'booksjunction'@'localhost' IDENTIFIED BY '…'; GRANT ALL ON booksjunction.* TO 'booksjunction'@'localhost';`
3. Copy the project to `/var/www/books-junction`, `npm ci --omit=dev`, create `.env` (see `.env.example`: `DB_CLIENT=mysql`, strong `SESSION_SECRET`, `SITE_URL=https://yourdomain.com`).
4. `pm2 start deploy/ecosystem.config.js && pm2 save && pm2 startup`
5. Nginx: use `deploy/nginx.conf`, then `certbot --nginx`.
6. Back up the DB nightly (`mysqldump`) and the `uploads/` folder (Lightsail snapshots work too).
Tables are created automatically on first start.

## AI assistant (optional, OFF by default)
A chat bubble on the storefront that finds books, answers delivery/payment/returns questions and tracks orders (order number + phone must both match).
The model never touches the database: it can only call 3 server-side tools that return a fixed set of fields (title, author, price, "in stock / only a few left / out of stock", link). No cost price, exact stock, customer lists or addresses are ever sent.

Try it locally **without any API key** (simple rule-based replies, good for checking the window and the database lookups):
```bash
# .env
CHATBOT_ENABLED=1
CHATBOT_MOCK=1
```
Then `npm start` and open the site. Tests: `SEED_DEMO=1 CHATBOT_ENABLED=1 CHATBOT_MOCK=1 PORT=3100 node server.js &` then `BASE=http://localhost:3100 node test/chat.js`.

Real AI replies: create an API key at console.anthropic.com (set a monthly spend limit there), then
```bash
CHATBOT_ENABLED=1
CHATBOT_MOCK=0
ANTHROPIC_API_KEY=sk-ant-...
CHATBOT_MODEL=claude-haiku-5-5   # small + cheap; change if you want
```
Limits: 12 messages/minute per visitor, `CHATBOT_PER_IP_DAILY` (60) per visitor per day, `CHATBOT_DAILY_LIMIT` (500) for the whole site per day (in memory; resets on restart). Optional extra answers: copy `deploy/chatbot-faq.example.md` to `data/chatbot-faq.md`.
Add a line to your Privacy Policy that chats are processed by an AI service. Never put the API key in front-end code or GitHub.

## What's included
**Admin** — dashboard & statistics · categories/sub-categories (with "display on home page" flag) · books (weight, pages, language, author/publisher dropdowns, ISBN, binding, edition, multi-image, stock, SEO) · orders (filters, date range, search, live refresh, bulk **Add tracking** modal with courier dropdown, bulk status, invoices, CSV/print export) · customer carts not yet ordered · customers · out-of-stock **notify requests** (auto-flagged on restock) · authors / publishers / courier partners masters (courier has a tracking-page URL) · staff, roles & per-module permissions · delivery charges by weight slot (standard/express) + COD charge + free-shipping threshold · coupons · home banners · review moderation · store settings · **Reports** (CA / accounts summary — sold vs received vs to-collect, sales by day/month/year, best sellers by book/category/author/publisher/language, sales register, payments & COD cash in transit, courier performance & orders waiting to ship, sales by state/city, customers, inventory & dead stock, coupons, cancellations) with presets (today … financial year Apr–Mar), custom range, filters, CSV and print/PDF.
**Website** — browse and add to cart without login, login required to order · home with category tiles + per-category book sections + trending/featured/new · category → sub-category → books · search with autocomplete (title/author/category/ISBN) · filters (price, language, author, stock, discount) & sorting · coupons, standard/express delivery, COD or Razorpay online payment · profile, orders, addresses, wishlist · "Track order" copies the tracking number and sends the customer to the courier's tracking page · notify-me for out-of-stock books · reviews.
**SEO/perf** — server-rendered pages, clean URLs, canonical, Open Graph, Product/Book + Breadcrumb JSON-LD, sitemap.xml, robots.txt, gzip, WebP image resizing, long-cache static files, indexed queries.

## Notes / next steps
- E-mails (order confirmation, shipped, back-in-stock) are sent only if SMTP is set in `.env`.
- Razorpay: set keys in `.env`; confirmation is via signature verification on return. Add a webhook if you want to capture payments when a customer closes the tab early (unpaid orders auto-release stock after 45 min).
- No "forgot password" yet (needs e-mail/SMS provider); admin can't reset customer passwords either — add when SMTP is ready.
