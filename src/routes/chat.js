const express = require('express');
const { rateLimit } = require('express-rate-limit');
const cfg = require('../config');
const bot = require('../services/chatbot');
const router = express.Router();

const FALLBACK = 'Sorry, the assistant is not available right now. Please use the Contact page or WhatsApp and we will help you.';
const minuteLimit = rateLimit({ windowMs: 60e3, limit: 12, standardHeaders: true, legacyHeaders: false, message: { error: 'You are sending messages too fast. Please wait a moment.' } });

// simple in-memory daily caps (reset each day / on restart): one per visitor IP, one for the whole site
let day = '', globalCount = 0; const perIp = new Map();
function allowToday(ip) {
  const d = new Date().toISOString().slice(0, 10);
  if (d !== day) { day = d; globalCount = 0; perIp.clear(); }
  if (globalCount >= cfg.chatbot.dailyLimit) return 'site';
  if ((perIp.get(ip) || 0) >= cfg.chatbot.perIpDaily) return 'ip';
  globalCount++; perIp.set(ip, (perIp.get(ip) || 0) + 1);
  return true;
}
// only plain user/assistant text from the browser is accepted; tool data can never come from the client
function clean(body) {
  const arr = Array.isArray(body && body.messages) ? body.messages.slice(-8) : [];
  const out = arr.filter((m) => m && (m.role === 'user' || m.role === 'assistant') && typeof m.content === 'string')
    .map((m) => ({ role: m.role, content: m.content.replace(/[\u0000-\u001f]+/g, ' ').trim().slice(0, 500) })).filter((m) => m.content);
  while (out.length && out[0].role !== 'user') out.shift();
  const merged = []; // keep roles strictly alternating
  for (const m of out) { if (merged.length && merged[merged.length - 1].role === m.role) merged[merged.length - 1] = m; else merged.push(m); }
  return merged.length && merged[merged.length - 1].role === 'user' ? merged : null;
}

router.post('/', minuteLimit, async (req, res) => {
  const messages = clean(req.body);
  if (!messages) return res.status(400).json({ error: 'Please type a message.' });
  const ok = allowToday(req.ip);
  if (ok !== true) return res.status(429).json({ error: ok === 'ip' ? 'Daily chat limit reached. Please contact us directly.' : FALLBACK });
  try {
    const reply = cfg.chatbot.mock || !cfg.chatbot.apiKey ? await bot.runMock(messages) : await bot.runModel(messages);
    res.json({ reply });
  } catch (e) {
    console.error('chat error:', e.status || '', e.message);
    res.json({ reply: FALLBACK });
  }
});
module.exports = router;
