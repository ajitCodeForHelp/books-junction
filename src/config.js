require('dotenv').config();
const path = require('path');
const root = path.join(__dirname, '..');
const isProd = process.env.NODE_ENV === 'production';
module.exports = {
  root, isProd,
  port: +process.env.PORT || 3000,
  siteUrl: (process.env.SITE_URL || 'http://localhost:' + (process.env.PORT || 3000)).replace(/\/$/, ''),
  sessionSecret: process.env.SESSION_SECRET || 'dev-only-secret-change-me',
  uploadDir: path.join(root, 'uploads'),
  db: {
    client: (process.env.DB_CLIENT || 'sqlite').startsWith('mysql') ? 'mysql2' : 'node:sqlite',
    host: process.env.DB_HOST || '127.0.0.1', port: +process.env.DB_PORT || 3306,
    user: process.env.DB_USER, password: process.env.DB_PASSWORD, name: process.env.DB_NAME,
    allowPublicKey: process.env.DB_ALLOW_PUBLIC_KEY === '1',
    file: process.env.DB_FILE || path.join(root, 'data', 'books.db'),
  },
  admin: { email: process.env.ADMIN_EMAIL || 'admin@booksjunction.local', password: process.env.ADMIN_PASSWORD || 'ChangeMe@123' },
  smtp: { host: process.env.SMTP_HOST, port: +process.env.SMTP_PORT || 587, user: process.env.SMTP_USER, pass: process.env.SMTP_PASS, from: process.env.MAIL_FROM || 'Books Junction <no-reply@localhost>' },
  chatbot: { enabled: process.env.CHATBOT_ENABLED === '1', mock: process.env.CHATBOT_MOCK === '1', apiKey: process.env.ANTHROPIC_API_KEY, model: process.env.CHATBOT_MODEL || 'claude-haiku-5-5', maxTokens: +process.env.CHATBOT_MAX_TOKENS || 600, dailyLimit: +process.env.CHATBOT_DAILY_LIMIT || 500, perIpDaily: +process.env.CHATBOT_PER_IP_DAILY || 60 },
  razorpay: { keyId: process.env.RAZORPAY_KEY_ID, keySecret: process.env.RAZORPAY_KEY_SECRET },
};
