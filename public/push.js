// Phone alerts: push notifications for [2/2], Look now and price alerts, even when the app is closed.
// Uses helpers from index.html: $, esc, clock, setTab. Shares the journal password.
(() => {
  const box = $('push');
  let status = null, info = null, mine = null, busy = false, msg = '';
  const supported = 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
  const device = () => /Android/i.test(navigator.userAgent) ? 'Android phone' : /iPhone|iPad/i.test(navigator.userAgent) ? 'iPhone or iPad'
    : /Windows/i.test(navigator.userAgent) ? 'Windows computer' : /Linux/i.test(navigator.userAgent) ? 'Linux computer' : /Mac/i.test(navigator.userAgent) ? 'Mac' : 'This device';

  async function api(path, method = 'GET', body) {
    const r = await fetch('/api/journal' + path, { method, cache: 'no-store', headers: body ? { 'Content-Type': 'application/json' } : {}, body: body ? JSON.stringify(body) : undefined });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(d.error || 'The app did not answer. Try again.');
    return d;
  }
  const key = b64 => { const s = atob((b64 + '='.repeat((4 - b64.length % 4) % 4)).replace(/-/g, '+').replace(/_/g, '/')); return Uint8Array.from(s, c => c.charCodeAt(0)); };
  async function currentSub() {
    if (!supported) return null;
    const reg = await navigator.serviceWorker.ready;
    return reg.pushManager.getSubscription();
  }

  async function refresh() {
    try {
      status = await api('/status');
      info = status.signedIn ? await api('/push') : null;
      const sub = await currentSub().catch(() => null);
      mine = sub && info?.devices.some(d => d.endpoint === sub.endpoint) ? sub : null;
    } catch (e) { msg = e.message; }
    draw();
  }

  function header() {
    const l = $('notify-lbl'), b = $('notify-btn');
    if (!l) return;
    l.textContent = mine ? 'Phone alerts: on' : 'Turn on phone alerts';
    b.title = l.textContent;
    b.classList.toggle('on', !!mine);
    window.__pushOn = !!mine;
  }

  function draw() {
    header();
    if (!supported) {
      box.innerHTML = `<div class="panel j-pad"><p>This browser can’t receive push alerts. On Android use Chrome. On a computer use Chrome, Edge or Firefox.${/iPhone|iPad/i.test(navigator.userAgent) ? ' On iPhone, add this page to your Home Screen first, then open it from there.' : ''}</p></div>`;
      return;
    }
    if (!status) { box.innerHTML = `<div class="none-card">${esc(msg || 'Loading…')}</div>`; return; }
    if (!status.configured) {
      box.innerHTML = '<div class="panel j-pad"><p>Phone alerts use the same password as your journal, because your dashboard link is public. In Railway, open <b>Variables</b> and add <b>JOURNAL_PASSWORD</b>.</p></div>';
      return;
    }
    if (!info) {
      box.innerHTML = `<form class="panel j-pad" id="push-login"><p>Sign in with your journal password to turn on phone alerts.</p>
        <div class="j-line"><label class="j-f">Password<input type="password" name="password" autocomplete="current-password" required></label><button class="btn j-main" type="submit">Sign in</button></div>
        <p class="j-err" role="alert" hidden></p></form>`;
      return;
    }
    const blocked = Notification.permission === 'denied';
    const n = info.devices.length;
    box.innerHTML = `<div class="panel j-pad">
      <div class="j-line" style="align-items:center">
        <span class="badge ${mine ? 'bull' : ''}">${mine ? 'On for this device' : 'Off for this device'}</span>
        <span style="color:var(--text2);font-size:13px">${n ? `Alerts go to ${n} device${n > 1 ? 's' : ''}: ${info.devices.map(d => esc(d.label || 'device')).join(', ')}` : 'No devices yet.'}</span>
      </div>
      <p>You get a notification for every <b>[2/2] Entry reached</b>, every <b>Look now</b> (1 minute) and every <b>price alert</b> you set, even when the app is closed. Emails still come too.</p>
      ${blocked ? `<p class="j-err" role="alert">Notifications are blocked for this site. Allow them in the browser’s site settings (the icon left of the address), then reload.</p>` : ''}
      <div class="j-line">
        ${mine ? `<button class="btn" type="button" data-push="off" ${busy ? 'disabled' : ''}>Turn off on this device</button>`
               : `<button class="btn j-main" type="button" data-push="on" ${busy || blocked ? 'disabled' : ''}>Turn on alerts on this device</button>`}
        <button class="btn" type="button" data-push="test" ${busy || !n ? 'disabled' : ''}>Send a test alert</button>
      </div>
      <p aria-live="polite" style="color:var(--text)">${esc(msg)}</p>
      <details class="j-fold"><summary>Make it ring loud on Android</summary>
        <ol style="margin:8px 0 0 18px;color:var(--text2);font-size:13px;line-height:1.7;max-width:70ch">
          <li>Send a test alert. When it arrives, press and hold it, then tap the settings (gear) icon.</li>
          <li>Set <b>Sound</b> to a loud tone, for example an alarm sound, and turn on <b>Pop on screen</b>.</li>
          <li>If you want it during Do Not Disturb, turn on <b>Override Do Not Disturb</b> for it.</li>
          <li>So alerts aren’t delayed: Settings → Apps → Chrome (or this app) → Battery → <b>Unrestricted</b>.</li>
        </ol>
        <p style="margin-top:6px">Menus differ a little between phone makers. On a computer, alerts arrive while the browser is running.</p>
      </details>
    </div>`;
  }

  async function act(what) {
    busy = true; msg = ''; draw();
    try {
      if (what === 'on') {
        const perm = await Notification.requestPermission();
        if (perm !== 'granted') throw new Error('Notifications were not allowed. Tap the button again and choose Allow.');
        const reg = await navigator.serviceWorker.ready;
        const late = (ms, what) => new Promise((_, no) => setTimeout(() => no(new Error(what)), ms));
        const sub = (await reg.pushManager.getSubscription()) || await Promise.race([
          reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key(info.publicKey) }),
          late(30000, 'The browser’s push service did not answer. Check the internet connection and try again. Private or incognito windows can’t get alerts.'),
        ]);
        await api('/push/subscribe', 'POST', { subscription: sub.toJSON(), label: device() });
        msg = 'Phone alerts are on for this device. Send a test to check the sound.';
      } else if (what === 'off') {
        const sub = await currentSub();
        if (sub) { await api('/push/unsubscribe', 'POST', { endpoint: sub.endpoint }); await sub.unsubscribe(); }
        msg = 'Phone alerts are off for this device.';
      } else {
        const r = await api('/push/test', 'POST');
        msg = r.sent ? `Test sent to ${r.sent} device${r.sent > 1 ? 's' : ''}. It should arrive within a few seconds.` : 'The test did not reach any device. Turn alerts off and on again on that device.';
      }
    } catch (e) { msg = e.message; }
    busy = false;
    await refresh();
  }

  box.addEventListener('click', e => { const b = e.target.closest('[data-push]'); if (b && !busy) act(b.dataset.push); });
  box.addEventListener('submit', async e => {
    e.preventDefault();
    const f = e.target, err = f.querySelector('.j-err'); err.hidden = true;
    try { await api('/login', 'POST', { password: f.password.value }); document.dispatchEvent(new Event('journal-auth')); }
    catch (x) { err.textContent = x.message; err.hidden = false; }
  });
  document.addEventListener('journal-auth', refresh);
  // Header button: open this panel
  $('notify-btn')?.addEventListener('click', () => { setTab('markets'); $('push-sec').scrollIntoView({ block: 'start' }); });
  refresh();
})();
