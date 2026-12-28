(function () {
  var s = document.querySelector('script[data-csrf]'); if (!s) return;
  var CSRF = s.getAttribute('data-csrf'), NAME = s.getAttribute('data-name') || 'Shop assistant';
  var KEY = 'bvchat-history', history = [];
  try { history = JSON.parse(sessionStorage.getItem(KEY) || '[]'); } catch (e) { history = []; }
  var el = function (t, c, x) { var n = document.createElement(t); if (c) n.className = c; if (x) n.textContent = x; return n; };

  var btn = el('button'); btn.id = 'bvchat-btn'; btn.type = 'button'; btn.setAttribute('aria-label', 'Chat with us');
  btn.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12a8 8 0 0 1-11.6 7.1L4 20l1-4.6A8 8 0 1 1 21 12z"/></svg><span>Ask us</span>';
  var box = el('section'); box.id = 'bvchat'; box.setAttribute('role', 'dialog'); box.setAttribute('aria-label', 'Chat assistant');
  var head = el('header'), hl = el('div'); hl.appendChild(el('b', '', NAME + ' assistant')); hl.appendChild(el('small', '', 'Books, orders, delivery & more'));
  var close = el('button', '', '×'); close.type = 'button'; close.setAttribute('aria-label', 'Close chat'); head.appendChild(hl); head.appendChild(close);
  var msgs = el('div', 'msgs'); msgs.setAttribute('aria-live', 'polite');
  var form = el('form'), input = el('input'), send = el('button', '', 'Send');
  input.type = 'text'; input.maxLength = 500; input.placeholder = 'Type your question…'; input.setAttribute('aria-label', 'Your message'); input.autocomplete = 'off';
  send.type = 'submit'; form.appendChild(input); form.appendChild(send);
  var note = el('div', 'note', 'AI assistant. Please do not share card numbers, OTPs or passwords.');
  box.appendChild(head); box.appendChild(msgs); box.appendChild(form); box.appendChild(note);
  document.body.appendChild(btn); document.body.appendChild(box);

  // text -> safe DOM; only links to this site are made clickable
  function render(node, text) {
    var re = /(https?:\/\/[^\s)]+)/g, last = 0, m;
    while ((m = re.exec(text))) {
      node.appendChild(document.createTextNode(text.slice(last, m.index)));
      var u = m[1].replace(/[.,;]+$/, '');
      if (u.indexOf(location.origin) === 0) { var a = el('a', '', u.replace(location.origin, '') || '/'); a.href = u; node.appendChild(a); }
      else if (/^https:\/\//.test(u)) { var b = el('a', '', u); b.href = u; b.target = '_blank'; b.rel = 'noopener nofollow'; node.appendChild(b); }
      else node.appendChild(document.createTextNode(u));
      last = m.index + u.length;
    }
    node.appendChild(document.createTextNode(text.slice(last)));
  }
  function add(who, text) { var d = el('div', 'm ' + who); render(d, text); msgs.appendChild(d); msgs.scrollTop = msgs.scrollHeight; return d; }
  function save() { try { sessionStorage.setItem(KEY, JSON.stringify(history.slice(-8))); } catch (e) {} }

  function welcome() {
    add('bot', 'Hi! I can help you find books, check delivery and payment options, or track an order. What are you looking for?');
    var c = el('div', 'chips');
    ['NCERT Class 10 books', 'Delivery & COD', 'Track my order'].forEach(function (t) { var b = el('button', '', t); b.type = 'button'; b.onclick = function () { c.remove(); ask(t); }; c.appendChild(b); });
    msgs.appendChild(c);
  }
  history.forEach(function (m) { add(m.role === 'user' ? 'me' : 'bot', m.content); });
  if (!history.length) welcome();

  var busy = false;
  function ask(text) {
    if (busy || !text.trim()) return;
    busy = true; send.disabled = true; input.value = '';
    add('me', text); history.push({ role: 'user', content: text }); save();
    var t = add('bot typing', 'Typing…');
    fetch('/api/chat', { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-csrf-token': CSRF, Accept: 'application/json' }, body: JSON.stringify({ messages: history.slice(-8) }) })
      .then(function (r) { return r.json().then(function (j) { return { ok: r.ok, j: j }; }); })
      .then(function (x) { t.remove(); var reply = x.ok ? x.j.reply : (x.j.error || 'Something went wrong. Please try again.'); add('bot', reply); if (x.ok) { history.push({ role: 'assistant', content: reply }); save(); } else history.pop(); })
      .catch(function () { t.remove(); add('bot', 'Network problem. Please try again.'); history.pop(); })
      .then(function () { busy = false; send.disabled = false; input.focus(); });
  }
  form.addEventListener('submit', function (e) { e.preventDefault(); ask(input.value); });
  function open(o) { box.classList.toggle('open', o); btn.style.display = o ? 'none' : 'flex'; if (o) { input.focus(); msgs.scrollTop = msgs.scrollHeight; } }
  btn.onclick = function () { open(true); }; close.onclick = function () { open(false); };
  document.addEventListener('keydown', function (e) { if (e.key === 'Escape') open(false); });
})();
