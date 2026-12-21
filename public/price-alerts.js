// My price alerts: pick a pair and a price, get one email when price reaches it.
// Uses helpers from index.html: $, esc, clock, setTab. Shares the journal password.
(() => {
  const box = $('palerts');
  let data = null, status = null, pair = '', prices = {};
  const p4 = n => n.toLocaleString('en-US', { minimumFractionDigits: 4, maximumFractionDigits: 4 });
  const live = s => prices[s] ?? null;
  const toNum = v => { const n = Number(String(v).replace(/[,\s]/g, '')); return v !== '' && Number.isFinite(n) && n > 0 ? n : null; };

  async function api(path, method = 'GET', body) {
    const r = await fetch('/api/journal' + path, { method, cache: 'no-store', headers: body ? { 'Content-Type': 'application/json' } : {}, body: body ? JSON.stringify(body) : undefined });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(d.error || 'The app did not answer. Try again.');
    return d;
  }

  async function refresh() {
    try {
      status = await api('/status');
      data = status.signedIn ? await api('/price-alerts') : null;
      if (data) prices = data.prices;
      draw();
    } catch (e) { box.innerHTML = `<div class="none-card">Can’t load your price alerts: ${esc(e.message)}</div>`; }
  }

  function draw() {
    if (!status.configured) {
      box.innerHTML = '<div class="panel j-pad"><p>Price alerts use the same password as your journal, because your dashboard link is public. In Railway, open <b>Variables</b> and add <b>JOURNAL_PASSWORD</b>.</p></div>';
      return;
    }
    if (!data) {
      box.innerHTML = `<form class="panel j-pad" id="pa-login"><p>Sign in with your journal password to set price alerts.</p>
        <div class="j-line"><label class="j-f">Password<input type="password" name="password" autocomplete="current-password" required></label><button class="btn j-main" type="submit">Sign in</button></div>
        <p class="j-err" role="alert" hidden></p></form>`;
      return;
    }
    const waiting = data.alerts.filter(a => !a.hit_at), done = data.alerts.filter(a => a.hit_at);
    if (!data.symbols.includes(pair)) pair = data.symbols[0];
    box.innerHTML = `<div class="panel"><form class="j-pad" id="pa-add">
        <div class="j-line">
          <label class="j-f">Pair<select name="symbol">${data.symbols.map(s => `<option ${s === pair ? 'selected' : ''}>${esc(s)}</option>`).join('')}</select></label>
          <label class="j-f">Email me at this price<input type="text" name="price" inputmode="decimal" autocomplete="off" required></label>
          <label class="j-f j-wide">Note to myself<input type="text" name="note" maxlength="500" placeholder="For example: order block here, look for a buy"></label>
          <button class="btn j-main" type="submit">Set alert</button>
        </div>
        <p class="j-pre" id="pa-pre" aria-live="polite"></p>
        <p class="j-err" role="alert" hidden></p></form>
      <ul class="j-sigs">${waiting.map(item).join('') || '<li class="empty">No alerts waiting.</li>'}</ul></div>
      ${done.length ? `<details class="panel j-fold" id="pa-done" style="margin-top:12px"><summary>Alerts already reached (${done.length})</summary><ul class="j-sigs">${done.map(item).join('')}</ul></details>` : ''}`;
    preview();
  }

  function item(a) {
    const state = !a.hit_at ? '<span class="badge blue">Waiting</span>' : a.email === 'sent' ? '<span class="badge bull">Email sent</span>' : a.email === 'failed' ? '<span class="badge bear">Email failed</span>' : '<span class="badge">Sending</span>';
    return `<li><div class="j-top"><b>${esc(a.symbol)}</b><span>${a.side === 'up' ? 'rises' : 'falls'} to <b>${p4(a.price)}</b></span>${state}<small>${a.hit_at ? 'Reached' : 'Set'} ${esc(clock(a.hit_at || a.created_at))}</small></div>
      ${a.hit_at ? '' : `<div class="j-sub" data-dist="${a.id}">${dist(a)}</div>`}
      ${a.note ? `<div class="j-sub">“${esc(a.note)}”</div>` : ''}
      <div class="j-acts" style="margin-top:4px"><button type="button" class="j-x" data-rm="${a.id}">${a.hit_at ? 'Remove from list' : 'Cancel alert'}</button></div></li>`;
  }
  const dist = a => { const n = live(a.symbol); return n === null ? '' : `Now ${p4(n)}, ${(Math.abs(a.price - n) / n * 100).toFixed(2)}% away`; };

  function preview() {
    const f = $('pa-add'), el = $('pa-pre'); if (!f) return;
    const now = live(f.symbol.value), v = toNum(f.price.value);
    el.textContent = now === null ? 'Waiting for a live price.'
      : v === null ? `${f.symbol.value} is at ${p4(now)} now.`
      : `${f.symbol.value} is at ${p4(now)} now. You get one email when it ${v > now ? 'rises' : 'falls'} to ${p4(v)}, ${(Math.abs(v - now) / now * 100).toFixed(2)}% away.`;
  }

  box.addEventListener('submit', async e => {
    e.preventDefault();
    const f = e.target, err = f.querySelector('.j-err'); err.hidden = true;
    try {
      if (f.id === 'pa-login') { await api('/login', 'POST', { password: f.password.value }); document.dispatchEvent(new Event('journal-auth')); return; }
      const price = toNum(f.price.value);
      if (price === null) throw new Error('Enter the price as a number, for example 42,646.3685.');
      const now = live(f.symbol.value);
      await api('/price-alerts', 'POST', { symbol: f.symbol.value, price, note: f.note.value, side: now === null ? undefined : price > now ? 'up' : 'down' });
      await refresh();
    } catch (x) { await latest(); err.textContent = x.message; err.hidden = false; }
  });
  box.addEventListener('input', e => { if (e.target.name === 'symbol') pair = e.target.value; preview(); });
  box.addEventListener('click', async e => {
    const id = e.target.closest('[data-rm]')?.dataset.rm; if (!id) return;
    try { await api('/price-alerts/' + id, 'DELETE'); await refresh(); } catch (x) { alert(x.message); }
  });

  function open(symbol) {
    setTab('markets');
    $('palerts-sec').scrollIntoView({ block: 'start' });
    if (symbol) pair = symbol;
    const f = $('pa-add'); if (!f) return;
    if (symbol) { f.symbol.value = symbol; f.price.value = ''; }
    preview(); f.price.focus({ preventScroll: true });
  }
  // "Set a price alert" on a trade idea card
  document.addEventListener('click', e => { const b = e.target.closest('[data-pa]'); if (b) open(b.dataset.pa); });
  document.addEventListener('journal-auth', refresh);

  const want = new URLSearchParams(location.search).has('alerts');
  if (want) history.replaceState(null, '', '/');
  refresh().then(() => { if (want) setTimeout(() => open(), 600); });
  // Prices every 5 seconds while the page is open; the list is redrawn only when you are not typing
  async function latest() {
    if (!data || document.hidden) return;
    try { prices = (await api('/price-alerts')).prices; } catch { return; }
    preview();
    for (const a of data.alerts) { const el = box.querySelector(`[data-dist="${a.id}"]`); if (el) el.textContent = dist(a); }
  }
  setInterval(latest, 5000);
  setInterval(() => { const f = $('pa-add'); if (data && f && !f.price.value && !f.note.value && !box.contains(document.activeElement) && !$('pa-done')?.open) refresh(); }, 30000);
})();
