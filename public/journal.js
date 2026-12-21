// My journal: the trader's own record, separate from the practice trades.
// Uses helpers from index.html: $, esc, px, money, cls, clock, side, setTab, pageSlice, pagerHtml, pageRender.
(() => {
  const box = $('journal');
  let data = null, status = null, openId = null, filter = 'todo';
  const KIND = { made: ['Money I made', 1], lost: ['Money I lost', -1], deposit: ['Money I put in', 1], withdrawal: ['Money I took out', -1] };
  const OUT = { open: 'Still open', win: 'Won', loss: 'Lost', even: 'Break even' };
  const p4 = n => n.toLocaleString('en-US', { minimumFractionDigits: 4, maximumFractionDigits: 4 });

  async function api(path, method = 'GET', body) {
    const r = await fetch('/api/journal' + path, { method, cache: 'no-store', headers: body ? { 'Content-Type': 'application/json' } : {}, body: body ? JSON.stringify(body) : undefined });
    const d = await r.json().catch(() => ({}));
    if (r.status === 401 && path !== '/login') { status = { ...status, signedIn: false }; draw(); }
    if (!r.ok) throw new Error(d.error || 'The app did not answer. Try again.');
    return d;
  }
  const say = (el, text) => { if (el) { el.textContent = text; el.hidden = !text; } };

  async function refresh() {
    try {
      status = await api('/status');
      data = status.signedIn ? await api('/') : null;
      draw();
    } catch (e) { box.innerHTML = `<div class="none-card">Can’t load your journal: ${esc(e.message)}</div>`; }
  }

  function draw() {
    if (!status.configured) {
      box.innerHTML = `<div class="panel j-pad"><h3>Set a password to unlock your journal</h3>
        <p>Your dashboard link is public, so the journal stays locked until it has a password. In Railway, open your service, then <b>Variables</b>, and add <b>JOURNAL_PASSWORD</b> with a password only you know.</p></div>`;
      return;
    }
    if (!status.signedIn || !data) {
      box.innerHTML = `<form class="panel j-pad" id="j-login"><h3>Sign in to your journal</h3>
        <p>Only you can see or change what is in here.</p>
        <div class="j-line"><label class="j-f">Password<input type="password" id="j-pass" autocomplete="current-password" required></label><button class="btn j-main" type="submit">Sign in</button></div>
        <p class="j-err" role="alert" hidden></p></form>`;
      return;
    }
    const s = data.summary, t = s.took;
    const stat = (k, v, sub = '', c = '') => `<div class="j-stat"><span>${k}</span><b class="${c}">${v}</b><small>${sub}</small></div>`;
    box.innerHTML = `
      ${status.keptOnRedeploy ? '' : '<div class="warn-line" style="margin:0 0 12px">No Railway volume is attached, so your journal would be erased on the next deploy. Attach one before you rely on it.</div>'}
      <div class="panel j-stats">
        ${stat('My balance', data.start === null ? '—' : money(s.balance), data.start === null ? 'set your starting balance below' : `started with ${money(s.start)}`)}
        ${stat('Won or lost in total', money(s.pnl, true), `${money(s.tradePnl, true)} from trades below`, cls(s.pnl))}
        ${stat('Trades I took', t.n, `${t.won} won, ${t.lost} lost${t.n - t.closed ? `, ${t.n - t.closed} open` : ''}`)}
        ${stat('My win rate', t.winRate === null ? '—' : (t.winRate * 100).toFixed(0) + '%', 'break even not counted')}
      </div>
      <details class="panel j-fold" id="j-money" ${data.start === null ? 'open' : ''}><summary>Balance and money in or out</summary><div class="j-pad">
        <form class="j-line" id="j-start"><label class="j-f">Starting balance ($)<input type="number" name="amount" min="0" step="0.01" inputmode="decimal" value="${data.start ?? ''}" required></label><button class="btn" type="submit">Save balance</button></form>
        <form class="j-line" id="j-add">
          <label class="j-f">What was it?<select name="kind">${Object.entries(KIND).map(([k, v]) => `<option value="${k}">${v[0]}</option>`).join('')}</select></label>
          <label class="j-f">Amount ($)<input type="number" name="amount" min="0.01" step="0.01" inputmode="decimal" required></label>
          <label class="j-f j-wide">Reason<input type="text" name="reason" maxlength="1000" placeholder="For example: moved my stop loss"></label>
          <button class="btn" type="submit">Add</button>
        </form>
        <p class="j-err" role="alert" hidden></p>
        <p class="j-note">Use this for trades that didn’t come from an alert, and for deposits and withdrawals. Trades you mark below are added for you.</p>
        <ul class="j-list">${data.money.map(m => `<li><div><b class="${KIND[m.kind][1] > 0 ? 'pos' : 'neg'}">${money(KIND[m.kind][1] * m.amount, true)}</b> ${KIND[m.kind][0]}<small>${esc(clock(m.time))}${m.reason ? '. ' + esc(m.reason) : ''}</small></div><button type="button" class="j-x" data-del="${m.id}" aria-label="Remove this entry">Remove</button></li>`).join('')}</ul>
      </div></details>
      <div class="chips j-chips">${[['todo', 'Not marked yet'], ['took', 'Trades I took'], ['skipped', 'Skipped'], ['all', 'All']].map(([k, l]) => `<button type="button" class="chip ${filter === k ? 'on' : ''}" data-jf="${k}">${l} (${data.signals.filter(x => match(x, k)).length})</button>`).join('')}</div>
      <div class="panel"><ul class="j-sigs" id="j-sigs"></ul><div class="pager" id="j-pager"></div></div>
      ${learn(s)}
      <p class="j-note"><button type="button" class="j-x" id="j-out">Sign out of the journal</button></p>`;
    drawList();
  }

  const match = (x, f) => f === 'all' || (f === 'todo' ? !x.journal : x.journal?.decision === f);
  function drawList() {
    const list = data.signals.filter(x => match(x, filter) || x.id === openId);
    if (openId) { const i = list.findIndex(x => x.id === openId); if (i >= 0) pages.journal = Math.floor(i / PAGE); }
    $('j-sigs').innerHTML = list.length ? pageSlice('journal', list).map(sig).join('')
      : `<li class="empty">${filter === 'todo' ? 'Every signal is marked. New ones appear here when an entry is reached.' : 'Nothing here yet.'}</li>`;
    $('j-pager').innerHTML = pagerHtml('journal', list.length);
    if (openId) preview();
  }
  pageRender.journal = () => { openId = null; drawList(); };

  function sig(x) {
    const j = x.journal, bull = x.direction === 'bullish';
    const state = !j ? '' : j.decision === 'skipped' ? '<span class="badge">Skipped</span>'
      : `<span class="badge ${j.outcome === 'win' ? 'bull' : j.outcome === 'loss' ? 'bear' : 'blue'}">${OUT[j.outcome]}${j.outcome === 'win' || j.outcome === 'loss' ? ' ' + money(j.pnl, true) : ''}</span>`;
    return `<li data-id="${esc(x.id)}">
      <div class="j-top"><b>${esc(x.symbol)}</b><span class="badge ${bull ? 'bull' : 'bear'}">${side(x.direction)}</span>${state}<small>${esc(clock(x.time))}</small></div>
      <div class="j-sub">Entry ${p4(x.entry)}, stop loss ${p4(x.stop)}${j?.decision === 'took' ? `, target ${j.rr}R` : ''}</div>
      ${j?.note && openId !== x.id ? `<div class="j-sub">“${esc(j.note)}”</div>` : ''}
      ${openId === x.id ? form(x) : `<div class="j-acts">${j ? '<button type="button" class="btn" data-act="open">Edit</button><button type="button" class="j-x" data-act="clear">Clear my mark</button>'
        : '<button type="button" class="btn j-main" data-act="open">I took this trade</button><button type="button" class="btn" data-act="skip">Skipped it</button>'}</div>`}</li>`;
  }

  function form(x) {
    const j = x.journal?.decision === 'took' ? x.journal : null;
    const risk = j?.risk ?? (x.size.belowMin ? +x.size.minRisk.toFixed(2) : x.size.risk);
    return `<form class="j-form">
      <fieldset><legend>What I checked before entering</legend>${data.checks.map(c => {
        const h = x.hints.find(k => k.id === c.id);
        return `<label class="j-check"><input type="checkbox" name="checks" value="${c.id}" ${j?.checks.includes(c.id) ? 'checked' : ''}><span>${c.label}${h ? `<small>App: ${h.ok === null ? '' : h.ok ? 'Yes. ' : 'No. '}${esc(h.text)}</small>` : ''}</span></label>`;
      }).join('')}</fieldset>
      <div class="j-line">
        <label class="j-f">I risked ($)<input type="number" name="risk" min="0.01" step="0.01" inputmode="decimal" value="${risk}" required></label>
        <label class="j-f">My target (RR)<input type="number" name="rr" min="0.1" step="0.1" inputmode="decimal" value="${j?.rr ?? 2}" list="j-rrs" required></label>
        <label class="j-f">How it ended<select name="outcome">${Object.entries(OUT).map(([k, l]) => `<option value="${k}" ${(j?.outcome ?? 'open') === k ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
        <label class="j-f" data-real>Real amount in MT5 ($)<input type="number" name="amount" min="0" step="0.01" inputmode="decimal" value="${j?.amount ?? ''}" placeholder="only if different"></label>
      </div>
      <p class="j-pre" aria-live="polite"></p>
      <label class="j-f j-wide"><span data-why>Note</span><textarea name="note" rows="2" maxlength="1000">${esc(j?.note ?? '')}</textarea></label>
      <p class="j-err" role="alert" hidden></p>
      <div class="j-acts"><button class="btn j-main" type="submit">Save trade</button><button type="button" class="btn" data-act="close">Close</button></div>
    </form>`;
  }

  // Works out the take profit price and the money as you type
  function preview() {
    const f = box.querySelector('.j-form'); if (!f) return;
    const x = data.signals.find(k => k.id === openId), risk = +f.risk.value, rr = +f.rr.value, o = f.outcome.value;
    const closed = o === 'win' || o === 'loss';
    f.querySelector('[data-real]').hidden = !closed;
    f.querySelector('[data-why]').textContent = o === 'loss' ? 'Why did I lose?' : o === 'win' ? 'What worked?' : 'Note';
    const real = f.amount.value === '' ? null : +f.amount.value;
    const tp = x.entry + (x.direction === 'bullish' ? 1 : -1) * rr * Math.abs(x.entry - x.stop);
    f.querySelector('.j-pre').innerHTML = !(risk > 0 && rr > 0) ? '' : `Take profit at <b>${p4(tp)}</b>. ` + (
      o === 'win' ? `You made <b class="pos">${money(real ?? risk * rr, true)}</b>.`
      : o === 'loss' ? `You lost <b class="neg">${money(-(real ?? risk), true)}</b>.`
      : o === 'even' ? 'No money won or lost.' : `A win pays <b>${money(risk * rr)}</b>, a loss costs <b>${money(risk)}</b>.`);
  }

  function learn(s) {
    const t = s.took;
    const wr = g => g.winRate === null ? '—' : (g.winRate * 100).toFixed(0) + '%';
    if (!t.closed) return '<div class="panel j-pad" style="margin-top:14px"><h3>What your trades show</h3><p>This fills in once you mark how your trades ended.</p></div>';
    const cell = g => `${wr(g)}<span class="sub">${g.won} won, ${g.lost} lost</span>`;
    return `<div class="panel" style="margin-top:14px"><div class="panel-head pad"><h3>What your trades show</h3></div>
      ${t.closed < 50 ? `<div class="warn-line">Only ${t.closed} finished trade${t.closed === 1 ? '' : 's'}. Treat this as a clue until you have at least 50.</div>` : ''}
      <table class="rtable"><thead><tr><th>Check</th><th>Win rate when ticked</th><th>Win rate when not ticked</th></tr></thead><tbody>
      ${s.byCheck.map(c => `<tr><td class="lead">${c.label}</td><td data-label="Ticked">${cell(c.yes)}</td><td data-label="Not ticked">${cell(c.no)}</td></tr>`).join('')}</tbody></table>
      <table class="rtable"><thead><tr><th>Market</th><th>Trades finished</th><th>Win rate</th><th>Won or lost</th></tr></thead><tbody>
      ${s.bySymbol.map(m => `<tr><td class="lead">${esc(m.symbol)}</td><td data-label="Finished">${m.closed}</td><td data-label="Win rate">${wr(m)}</td><td data-label="Won or lost" class="${cls(m.pnl)}">${money(m.pnl, true)}</td></tr>`).join('')}</tbody></table>
      ${s.paperTook.n && s.paperSkipped.n ? `<p class="j-note" style="padding:0 16px 14px">Same yardstick for both, the app’s practice result at 2:1: signals you took won ${wr(s.paperTook)} of ${s.paperTook.n}, and signals you skipped won ${wr(s.paperSkipped)} of ${s.paperSkipped.n}.</p>` : ''}</div>`;
  }

  // Runs a change, then reloads. Keeps what was typed if it fails.
  async function change(errBox, fn) {
    say(errBox, '');
    try { await fn(); await refresh(); return true; } catch (e) { say(errBox, e.message); if (!errBox) alert(e.message); return false; }
  }

  box.addEventListener('submit', async e => {
    e.preventDefault();
    const f = e.target, err = f.querySelector('.j-err') || box.querySelector('#j-money .j-err'), num = v => v === '' ? null : +v;
    if (f.id === 'j-login') return change(err, async () => { await api('/login', 'POST', { password: $('j-pass').value }); document.dispatchEvent(new Event('journal-auth')); });
    if (f.id === 'j-start') return change(err, () => api('/start', 'PUT', { amount: +f.amount.value }));
    if (f.id === 'j-add') { if (await change(err, () => api('/money', 'POST', { kind: f.kind.value, amount: +f.amount.value, reason: f.reason.value }))) $('j-money').open = true; return; }
    if (f.classList.contains('j-form')) {
      const id = openId, body = { decision: 'took', checks: [...f.querySelectorAll('[name=checks]:checked')].map(c => c.value), risk: +f.risk.value, rr: +f.rr.value, outcome: f.outcome.value, amount: num(f.amount.value), note: f.note.value };
      await change(err, async () => { await api('/trade/' + encodeURIComponent(id), 'PUT', body); openId = null; });
    }
  });
  box.addEventListener('input', preview);
  box.addEventListener('click', e => {
    const b = e.target.closest('button'); if (!b) return;
    if (b.dataset.jf) { filter = b.dataset.jf; openId = null; pages.journal = 0; return draw(); }
    if (b.dataset.del) { if (confirm('Remove this entry? This cannot be undone.')) change(null, () => api('/money/' + b.dataset.del, 'DELETE')).then(() => { $('j-money').open = true; }); return; }
    if (b.id === 'j-out') return change(null, async () => { await api('/logout', 'POST', {}); document.dispatchEvent(new Event('journal-auth')); });
    const act = b.dataset.act, id = b.closest('li')?.dataset.id; if (!act) return;
    if (act === 'open') { openId = id; drawList(); }
    if (act === 'close') { openId = null; drawList(); }
    if (act === 'skip') change(null, () => api('/trade/' + encodeURIComponent(id), 'PUT', { decision: 'skipped' }));
    if (act === 'clear' && confirm('Clear your mark and notes for this signal? This cannot be undone.')) change(null, () => api('/trade/' + encodeURIComponent(id), 'DELETE'));
  });

  // "I took this trade" in the email opens that signal
  const want = new URLSearchParams(location.search).get('trade');
  if (want) { openId = want; filter = 'all'; setTab('journal'); history.replaceState(null, '', '/'); }
  document.addEventListener('journal-auth', refresh); // signed in or out from the price alerts
  let jumped = !want;
  const jump = () => { if (jumped || !data) return; jumped = true; ([...box.querySelectorAll('li[data-id]')].find(li => li.dataset.id === want) || box).scrollIntoView({ block: 'start' }); };
  box.addEventListener('submit', () => { if (!jumped) setTimeout(jump, 800); });
  refresh().then(jump);
  // New signals appear on their own, but never while you are typing
  setInterval(() => { if (data && !openId && !box.contains(document.activeElement) && !$('j-money')?.open) refresh(); }, 60000);
})();
