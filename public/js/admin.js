(function () {
  var $ = function (s, r) { return (r || document).querySelector(s); }, $$ = function (s, r) { return [].slice.call((r || document).querySelectorAll(s)); };
  var csrf = (document.querySelector('input[name=_csrf]') || {}).value;
  var bg = $('#burger'); if (bg) bg.onclick = function () { $('#side').classList.toggle('open'); };
  document.addEventListener('submit', function (e) { var f = e.target; if (f.dataset.confirm && !confirm(f.dataset.confirm)) e.preventDefault(); });

  // ---- bulk selection on orders ----
  var all = $('#selall'), checks = function () { return $$('.rowchk'); };
  function sel() { return checks().filter(function (c) { return c.checked; }); }
  function upd() { var n = sel().length; $$('[data-needsel]').forEach(function (b) { b.disabled = !n; }); var c = $('#selcount'); if (c) c.textContent = n ? n + ' selected' : ''; }
  if (all) all.onchange = function () { checks().forEach(function (c) { c.checked = all.checked; }); upd(); };
  document.addEventListener('change', function (e) { if (e.target.classList.contains('rowchk')) upd(); });
  upd();

  // ---- "Add tracking" modal (matches Order ID | Tracking ID | Courier partner | Remove) ----
  var modal = $('#trkmodal');
  if (modal) {
    var tb = $('#trkbody'), couriers = JSON.parse($('#couriers-json').textContent);
    function row(id, no, tracking, courier) {
      var tr = document.createElement('tr');
      tr.innerHTML = '<td>' + no + '<input type="hidden" name="order_id" value="' + id + '"></td>' +
        '<td><input type="text" name="tracking" placeholder="Enter Tracking ID" value="' + (tracking || '') + '" required></td>' +
        '<td><select name="courier" required><option value=""></option>' + couriers.map(function (c) { return '<option value="' + c.id + '"' + (c.id == courier ? ' selected' : '') + '>' + c.name + '</option>'; }).join('') + '</select></td>' +
        '<td><button type="button" class="x" title="Remove">X</button></td>';
      tr.querySelector('.x').onclick = function () { tr.remove(); if (!tb.children.length) modal.classList.remove('open'); };
      tb.appendChild(tr);
    }
    function openFor(list) { tb.innerHTML = ''; list.forEach(function (o) { row(o.id, o.no, o.tracking, o.courier); }); if (list.length) { modal.classList.add('open'); var f = tb.querySelector('input[name=tracking]'); if (f) f.focus(); } }
    document.addEventListener('click', function (e) { var b = e.target.closest('[data-track]'); if (b) openFor([{ id: b.dataset.id, no: b.dataset.no, tracking: b.dataset.tracking, courier: b.dataset.courier }]); });
    var bulk = $('#bulktrack'); if (bulk) bulk.onclick = function () { openFor(sel().map(function (c) { return { id: c.value, no: c.dataset.no, tracking: c.dataset.tracking, courier: c.dataset.courier }; })); };
    $('#trkcancel').onclick = function () { modal.classList.remove('open'); };
    modal.addEventListener('click', function (e) { if (e.target === modal) modal.classList.remove('open'); });
  }
  // bulk status / invoices
  var bs = $('#bulkstatus'); if (bs) bs.onsubmit = function (e) { var s = sel(); if (!s.length) { e.preventDefault(); return; } $$('input[name=ids]', bs).forEach(function (i) { i.remove(); }); s.forEach(function (c) { var i = document.createElement('input'); i.type = 'hidden'; i.name = 'ids'; i.value = c.value; bs.appendChild(i); }); };
  var inv = $('#bulkinv'); if (inv) inv.onclick = function () { window.open('/admin/orders/invoices?ids=' + sel().map(function (c) { return c.value; }).join(','), '_blank'); };
  var dl = $('#dlbtn'); if (dl) dl.onclick = function () { var f = $('#dlfmt').value; var p = new URLSearchParams(location.search); p.delete('page'); if (f === 'csv') p.set('export', 'csv'); else p.set('print', '1'); window.open('/admin/orders?' + p.toString(), '_blank'); };

  // ---- Live mode: refresh orders every 30s and beep on a new order ----
  var lv = $('#live'); if (lv) {
    var on = sessionStorage.getItem('live') === '1', t, lastTop = lv.dataset.top;
    function paint() { lv.classList.toggle('on', on); }
    function tick() {
      fetch(location.href, { headers: { Accept: 'text/html' } }).then(function (r) { return r.text(); }).then(function (h) {
        var d = new DOMParser().parseFromString(h, 'text/html'), nl = d.getElementById('live'), tbl = d.getElementById('ordtable');
        if (nl && tbl && !$('#trkmodal').classList.contains('open') && !sel().length) { if (nl.dataset.top !== lastTop) { document.title = '🔔 New order · ' + document.title.replace(/^🔔 New order · /, ''); } lastTop = nl.dataset.top; $('#ordtable').innerHTML = tbl.innerHTML; upd(); }
      });
    }
    lv.onclick = function () { on = !on; sessionStorage.setItem('live', on ? '1' : '0'); paint(); clearInterval(t); if (on) t = setInterval(tick, 30000); };
    paint(); if (on) t = setInterval(tick, 30000);
  }

  // ---- category → sub-category dependent select on the book form ----
  var cat = $('#cat'), sub = $('#sub'); if (cat && sub) {
    var all2 = $$('option[data-parent]', sub).map(function (o) { return o.cloneNode(true); }), cur = sub.dataset.cur;
    function fill() { sub.innerHTML = '<option value="">— None —</option>'; all2.forEach(function (o) { if (o.dataset.parent === cat.value) { var c = o.cloneNode(true); if (c.value === cur) c.selected = true; sub.appendChild(c); } }); }
    cat.onchange = function () { cur = ''; fill(); }; fill();
  }
  // report filters: preset -> submit with fresh dates; manual date -> "Custom range"
  var rs = $('#rangesel'); if (rs) {
    rs.onchange = function () { if (rs.value !== 'custom') { $$('.rdate').forEach(function (i) { i.disabled = true; }); rs.form.submit(); } };
    $$('.rdate').forEach(function (i) { i.addEventListener('change', function () { rs.value = 'custom'; }); });
  }
  // image preview
  $$('input[type=file][data-preview]').forEach(function (i) { i.onchange = function () { var p = $(i.dataset.preview); if (p && i.files[0]) { p.src = URL.createObjectURL(i.files[0]); p.classList.remove('hide'); } }; });
})();
