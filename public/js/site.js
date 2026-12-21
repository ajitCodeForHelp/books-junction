(function () {
  var $ = function (s, r) { return (r || document).querySelector(s); }, $$ = function (s, r) { return [].slice.call((r || document).querySelectorAll(s)); };
  var csrf = (document.querySelector('input[name=_csrf]') || {}).value;
  function toast(msg, err) { var t = $('#toast'); t.textContent = msg; t.className = 'toast show' + (err ? ' err' : ''); clearTimeout(t._h); t._h = setTimeout(function () { t.className = 'toast'; }, 2600); }
  function setCount(n) { var c = $('#cartN'); if (!c) return; c.textContent = n; c.classList.toggle('hide', !n); }

  // mobile menu
  var mb = $('#menubtn'); if (mb) mb.onclick = function () { $('#nav').classList.toggle('open'); };

  // hero slider
  var slides = $('#slides'), dots = $$('#dots button');
  if (slides && slides.children.length > 1) {
    var idx = 0, go = function (i) { idx = (i + slides.children.length) % slides.children.length; slides.scrollTo({ left: slides.clientWidth * idx, behavior: 'smooth' }); dots.forEach(function (d, k) { d.classList.toggle('on', k === idx); }); };
    dots.forEach(function (d, i) { d.onclick = function () { go(i); }; });
    var timer = setInterval(function () { go(idx + 1); }, 5500);
    slides.addEventListener('pointerdown', function () { clearInterval(timer); });
    slides.addEventListener('scroll', function () { var i = Math.round(slides.scrollLeft / slides.clientWidth); if (i !== idx) { idx = i; dots.forEach(function (d, k) { d.classList.toggle('on', k === idx); }); } }, { passive: true });
  }

  // search suggestions
  var q = $('#q'), box = $('#suggest'), tm, cur = -1;
  function esc(s) { return String(s).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); }
  if (q) {
    q.addEventListener('input', function () {
      clearTimeout(tm); var v = q.value.trim();
      if (v.length < 2) { box.style.display = 'none'; return; }
      tm = setTimeout(function () {
        fetch('/api/suggest?q=' + encodeURIComponent(v), { headers: { Accept: 'application/json' } }).then(function (r) { return r.json(); }).then(function (d) {
          var h = '';
          if (d.cats.length) h += '<div class="h">Categories</div>' + d.cats.map(function (c) { return '<a href="/category/' + esc(c.slug) + '">📚 ' + esc(c.name) + '</a>'; }).join('');
          if (d.books.length) h += '<div class="h">Books</div>' + d.books.map(function (b) { return '<a href="/book/' + esc(b.slug) + '"><img src="' + esc(b.img) + '" alt="" width="34" height="48"><span>' + esc(b.title) + '<small>' + esc(b.author || '') + ' · ₹' + b.price + '</small></span></a>'; }).join('');
          if (!h) h = '<div class="h">No matches — press Enter to search</div>';
          box.innerHTML = h; box.style.display = 'block'; cur = -1;
        }).catch(function () {});
      }, 180);
    });
    q.addEventListener('keydown', function (e) {
      var items = $$('a', box); if (!items.length || box.style.display === 'none') return;
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); cur = (cur + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length; items.forEach(function (a, i) { a.classList.toggle('on', i === cur); }); }
      else if (e.key === 'Enter' && cur >= 0) { e.preventDefault(); location = items[cur].href; }
    });
    document.addEventListener('click', function (e) { if (!e.target.closest('.search')) box.style.display = 'none'; });
  }

  // quantity steppers
  document.addEventListener('click', function (e) {
    var b = e.target.closest('[data-q]'); if (!b) return;
    var inp = b.parentNode.querySelector('input'); var v = (+inp.value || 1) + (+b.dataset.q), mx = +inp.max || 20;
    inp.value = Math.max(+inp.min || 1, Math.min(mx, v));
    if (b.hasAttribute('data-submit')) b.closest('form').submit();
  });
  $$('.qty input').forEach(function (i) { if (i.closest('form[action="/cart/update"]')) i.addEventListener('change', function () { i.form.submit(); }); });

  function syncCard(id, qty) {
    $$('.cact[data-id="' + id + '"]').forEach(function (c) {
      c.querySelector('form').classList.toggle('hide', qty > 0);
      var st = c.querySelector('.cstep'); st.classList.toggle('hide', !qty); st.querySelector('span').textContent = qty;
    });
  }
  document.addEventListener('click', function (e) {
    var b = e.target.closest('[data-cs]'); if (!b) return;
    var c = b.closest('.cact'), id = c.dataset.id, next = (+c.querySelector('.cstep span').textContent) + (+b.dataset.cs);
    b.disabled = true;
    fetch('/cart/update', { method: 'POST', headers: { Accept: 'application/json', 'Content-Type': 'application/x-www-form-urlencoded', 'X-CSRF-Token': csrf }, body: new URLSearchParams({ bookId: id, qty: Math.max(0, next) }) })
      .then(function (r) { return r.json(); }).then(function (d) {
        if (d.error) return toast(d.error, true);
        if (next > d.qty && b.dataset.cs === '1') toast('Only ' + d.qty + ' in stock', true);
        syncCard(id, d.qty); setCount(d.count);
      }).catch(function () { toast('Could not update cart', true); }).then(function () { b.disabled = false; });
  });

  // ajax add to cart (cards + product page)
  document.addEventListener('submit', function (e) {
    var f = e.target;
    if (f.hasAttribute('data-confirm') && !confirm(f.getAttribute('data-confirm'))) { e.preventDefault(); return; }
    if (!f.hasAttribute('data-ajax-cart')) return;
    var sub = e.submitter; if (sub && (sub.name === 'buy_now' || sub.formAction.indexOf('/wishlist/') > -1)) return; // normal submit
    e.preventDefault();
    var btn = f.querySelector('button[type=submit]'); if (btn) btn.disabled = true;
    fetch('/cart/add', { method: 'POST', headers: { Accept: 'application/json', 'Content-Type': 'application/x-www-form-urlencoded', 'X-CSRF-Token': csrf }, body: new URLSearchParams(new FormData(f)) })
      .then(function (r) { return r.json(); }).then(function (d) {
        if (d.error) toast(d.error, true); else { toast(d.capped ? 'Added — limited stock available' : '✓ Added to cart'); }
        if (typeof d.count === 'number') setCount(d.count);
        if (!d.error && typeof d.qty === 'number') syncCard(f.bookId.value, d.qty);
      }).catch(function () { toast('Could not add to cart — please try again', true); }).then(function () { if (btn) btn.disabled = false; });
  });

  // filters
  var ff = $('#ff'); if (ff) {
    $$('input', ff).forEach(function (i) { i.addEventListener('change', function () { ff.submit(); }); });
    var fb = $('#fbtn'), fl = $('#filters'); if (fb) fb.onclick = function () { fl.classList.toggle('open'); };
    document.addEventListener('click', function (e) { if (fl.classList.contains('open') && !e.target.closest('#filters') && !e.target.closest('#fbtn')) fl.classList.remove('open'); });
  }
  var dl = $('#delf'); if (dl) $$('input', dl).forEach(function (i) { i.addEventListener('change', function () { dl.submit(); }); });

  // product gallery
  $$('.thumbs img').forEach(function (t) { t.onclick = function () { $('#mainimg').src = t.dataset.full; $$('.thumbs img').forEach(function (x) { x.classList.remove('on'); }); t.classList.add('on'); }; });

  // checkout: address toggle + COD total
  var co = $('#co'); if (co) {
    var na = $('#newaddr'), sync = function () { var v = (co.querySelector('input[name=address_id]:checked') || {}).value; na.classList.toggle('hide', v !== 'new'); };
    $$('input[name=address_id]', co).forEach(function (r) { r.addEventListener('change', sync); }); sync();
    var g = $('#grand'), pay = function () {
      var p = (co.querySelector('input[name=payment]:checked') || {}).value, cod = p === 'COD' ? +g.dataset.cod : 0;
      $('#codline').hidden = !cod; $('#codamt').textContent = '₹' + g.dataset.cod; g.textContent = '₹' + (+g.dataset.base + cod).toLocaleString('en-IN');
      $('#placebtn').textContent = p === 'ONLINE' ? 'Continue to payment' : 'Place order';
    };
    $$('input[name=payment]', co).forEach(function (r) { r.addEventListener('change', pay); }); pay();
    co.addEventListener('submit', function () { var b = $('#placebtn'); setTimeout(function () { b.disabled = true; b.textContent = 'Please wait…'; }, 0); });
  }

  // copy tracking number (then the browser follows the link to the courier site)
  function copy(t) { if (navigator.clipboard) navigator.clipboard.writeText(t).catch(function () {}); }
  document.addEventListener('click', function (e) {
    var a = e.target.closest('[data-copy]'); if (a) copy(a.dataset.copy);
    var c = e.target.closest('[data-copy-text]'); if (c) { copy(c.dataset.copyText); toast('Tracking number copied'); }
  });

  // Razorpay
  var pb = $('#paybtn'); if (pb && window.Razorpay) {
    var msg = $('#paymsg');
    var open = function () {
      var rz = new Razorpay({ key: pb.dataset.key, order_id: pb.dataset.rzp, amount: pb.dataset.amount, currency: 'INR', name: pb.dataset.name, description: 'Order ' + pb.dataset.no,
        prefill: { name: pb.dataset.cname, email: pb.dataset.cemail, contact: pb.dataset.cphone }, theme: { color: '#12255c' },
        handler: function (r) {
          msg.textContent = 'Verifying payment…';
          fetch('/payment/razorpay/verify', { method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json', 'X-CSRF-Token': csrf }, body: JSON.stringify({ order_no: pb.dataset.no, razorpay_order_id: r.razorpay_order_id, razorpay_payment_id: r.razorpay_payment_id, razorpay_signature: r.razorpay_signature }) })
            .then(function (x) { return x.json(); }).then(function (d) { if (d.ok) location = d.redirect; else { msg.style.color = '#a30d25'; msg.textContent = d.error; } });
        }, modal: { ondismiss: function () { msg.textContent = 'Payment not completed. You can try again.'; } } });
      rz.on('payment.failed', function (r) { msg.style.color = '#a30d25'; msg.textContent = 'Payment failed: ' + (r.error && r.error.description || 'please retry'); });
      rz.open();
    };
    pb.onclick = open; open();
  }
  if (document.querySelector('.flash.success') && !document.querySelector('.auth')) { var fl2 = $('.flash.success'); if (fl2 && fl2.textContent.length < 70) { toast(fl2.textContent); fl2.classList.add('hide'); } }
})();
