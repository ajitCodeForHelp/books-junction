const nodemailer = require('nodemailer');
const { smtp } = require('../config');
let tx = null;
if (smtp.host) tx = nodemailer.createTransport({ host: smtp.host, port: smtp.port, secure: smtp.port === 465, auth: smtp.user ? { user: smtp.user, pass: smtp.pass } : undefined });
// Never throws: mail problems must not break an order.
exports.send = async (to, subject, html) => {
  if (!tx || !to) return false;
  try { await tx.sendMail({ from: smtp.from, to, subject, html }); return true; } catch (e) { console.error('mail failed:', e.message); return false; }
};
exports.enabled = !!tx;
