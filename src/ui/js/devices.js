// Smackr · 📱 devices: pairing with a QR code, list, revoke.
import { t, locale } from './i18n.js';
import { $, S, ago, esc, post, toast } from './core.js';
import { renderNav } from './nav.js';
import { render } from './render.js';
import { closeSheet, sheetSmall } from './sheets.js';
export async function loadDevices() {
  try {
    S.devs = await (await fetch('/api/devices')).json();
    if (S.view === 'devices' || S.view === 'session') render();
    else renderNav();
  } catch {
    /* offline */
  }
}
// step-by-step Tailscale setup, shown until Smackr is reachable over Tailscale
function tsGuide(D) {
  const s = D.ts || {},
    st = s.state || 'missing',
    dl = esc(s.download || 'https://tailscale.com/download');
  const step = (done, txt) => `<li class="${done ? 'ok' : ''}">${done ? '✓ ' : ''}${txt}</li>`;
  const pcInstalled = st !== 'missing',
    pcOn = pcInstalled && st !== 'stopped',
    serving = st === 'ok';
  let h = `<div class="tsg"><div class="tsgt"><b>${t('Set up phone access (one time)')}</b><small>${t('Tailscale is a free private network between your devices. Smackr stays invisible to the internet.')}</small></div><div class="tsgb"><ol>`;
  h += step(
    pcInstalled,
    t('On this computer: install Tailscale') +
      (pcInstalled ? '' : ` — <a href="${dl}" target="_blank" rel="noopener">${t('download')}</a>`),
  );
  h += step(pcOn, t('Sign in to Tailscale on this computer') + (pcOn && s.user ? ` — <b>${esc(s.user)}</b>` : ''));
  if (st === 'approve' && s.approveUrl)
    h += step(
      false,
      `${t('Allow HTTPS for Smackr once')} — <a href="${esc(s.approveUrl)}" target="_blank" rel="noopener">${t('open the Tailscale page')}</a>`,
    );
  else if (st === 'error') h += step(false, esc(s.note || ''));
  else h += step(serving, t('Smackr turns on Tailscale Serve by itself'));
  h += step(
    false,
    t('On the phone: scan the QR code, install the Tailscale app') +
      (s.user ? ' ' + t('and sign in as {user}', { user: `<b>${esc(s.user)}</b>` }) : ' ' + t('and sign in with the same account')),
  );
  h += step(false, t('Come back here and pair the phone'));
  h += `</ol>${D.local ? `<button class="abtn send" data-act="ts-check">${t('Check again')}</button> <small class="tsgw">${t('Checks by itself every few seconds while this page is open.')}</small>` : ''}</div>`;
  h += `<div class="tsgq">${D.tsAppQr || ''}<small>${t('Tailscale for the phone')}</small></div></div>`;
  return h;
}
let tsTimer = null;
function tsPoll() {
  const need = S.view === 'devices' && S.devs && S.devs.local && !S.devs.tsUrl;
  if (need && !tsTimer)
    tsTimer = setInterval(async () => {
      if (S.view !== 'devices' || !S.devs || S.devs.tsUrl) {
        clearInterval(tsTimer);
        tsTimer = null;
        return;
      }
      await post('/api/tailscale/check', {});
      loadDevices();
    }, 6000);
}
const DICO = { iPhone: '📱', iPad: '📲', Android: '📱', 'Android tablet': '📲', Mac: '💻', Windows: '🖥️', Linux: '🐧', Chromebook: '💻' };
export function renderDevices() {
  const D = S.devs;
  if (!D) {
    loadDevices();
    return '<div class="empty">' + t('Loading…') + '</div>';
  }
  const ts = D.tsUrl;
  tsPoll();
  let h = `<div class="dv"><div class="dvconn"><span class="dot ${ts ? '' : 'off'}"></span><div><b>${ts ? t('Tailscale is connected') : t('Tailscale is not set up')}</b><small>${ts ? t('Smackr is reachable only from your devices on Tailscale: {url}', { url: esc(ts) }) : t('Follow the steps below — it takes a few minutes, once.')}</small>
    <small>${D.requirePairing ? t('🔒 Only paired devices have access.') : t('🔓 Pairing is not required yet — every device on your Tailscale can see Smackr. Pair the first device and Smackr will require pairing.')}</small></div></div>`;
  if (!ts) h += tsGuide(D);
  const P = S.pairing;
  if (P && P.exp > Date.now()) {
    h += `<div class="pairbox">${P.svg ? `<div class="dvqr">${P.svg}</div>` : ''}<div style="flex:1;min-width:220px"><div style="color:var(--dim);font-size:13px">${t('Pairing code')}</div><div class="dvpc">${esc(P.code)}</div><div class="dvttl" id="pairTtl"></div>
      <ol>${D.ts && D.ts.user ? `<li>${t('Phone: Tailscale app signed in as {user}.', { user: `<b>${esc(D.ts.user)}</b>` })} <a href="#" data-act="ts-app">${t('No app yet?')}</a></li>` : ''}${P.svg ? t('<li>Turn on Tailscale on the phone.</li><li>Scan the QR code with the camera and open the link.</li><li>Confirm the device name and tap <b>Pair</b>.</li>') : t('<li>Open Smackr on the device (via the Tailscale address).</li><li>Enter this code and tap <b>Pair</b>.</li>')}<li style="color:var(--dim2)">${t("If Smackr is already on the phone's home screen, open it there and enter the code.")}</li></ol>
      <div style="margin-top:10px"><button class="abtn ghost" data-act="pair-cancel">${t('Done')}</button></div></div></div>`;
  } else
    h += `<div style="margin-bottom:14px"><button class="abtn send" data-act="pair-new" style="padding:11px 16px">${t('＋ Pair a new device')}</button></div>`;
  h += `<h3>${t('Paired devices')} · ${D.devices.length}</h3>`;
  if (!D.devices.length) h += `<div class="dvl"><div class="dvi" style="color:var(--dim)">${t('No paired devices yet.')}</div></div>`;
  else
    h += `<div class="dvl">${[...D.devices]
      .sort((a, b) => b.lastSeen - a.lastSeen)
      .map(d => {
        const online = Date.now() - S.skew - d.lastSeen < 2 * 60e3;
        return `<div class="dvi"><div class="dvico">${DICO[d.platform] || '🔹'}</div><div class="nm"><b>${esc(d.name)}</b>${d.me ? '<span class="dvme">' + t('this device') + '</span>' : ''}<small>${esc(d.platform)} · ${online ? '<span class="dvon">● ' + t('now') + '</span>' : t('last seen {ago}', { ago: ago(d.lastSeen) })} · ${t('paired {date}', { date: new Date(d.created).toLocaleDateString(locale()) })}${d.tsUser ? ' · ' + esc(d.tsUser) : ''}${d.lastIp ? ' · ' + esc(d.lastIp) : ''}</small></div>
      <span class="acts"><button class="abtn ghost" data-dren="${esc(d.id)}" title="${t('Rename')}">✎</button><button class="abtn ${S.revArm === d.id ? 'stop arm' : 'stop'}" data-drev="${esc(d.id)}">${S.revArm === d.id ? t('Sure?') : t('Revoke')}</button></span></div>`;
      })
      .join('')}</div>`;
  if (D.local)
    h += `<div class="setcard"><button class="switch ${D.requirePairing ? 'on' : ''}" data-act="pair-require"></button><div style="flex:1"><b>${t('Require pairing')}</b><small>${D.requirePairing ? t('A device that is not paired sees only the pairing page, even if it is on your Tailscale.') : t('Off — access via Tailscale is enough.')} ${t('Can only be changed on this computer.')}</small></div></div>`;
  h += `<div class="note" style="color:var(--dim2);font-size:12.5px;margin-top:16px;line-height:1.6">${t('How it is protected: traffic goes through encrypted Tailscale (WireGuard), Smackr is not visible from the internet. Each device gets its own key (256 bits) in a cookie JavaScript cannot read; Smackr keeps only its hash. A revoked device loses access and notifications immediately. The pairing code is valid for 5 minutes and works once.')}</div></div>`;
  return h;
}
setInterval(() => {
  const el = $('pairTtl');
  if (!el || !S.pairing) return;
  const l = Math.max(0, S.pairing.exp - Date.now());
  el.textContent = l
    ? t('valid for {time}', { time: Math.floor(l / 60e3) + ':' + String(Math.floor(l / 1000) % 60).padStart(2, '0') })
    : t('expired');
  if (!l) {
    S.pairing = null;
    render();
  }
}, 1000);
document.addEventListener('click', async e => {
  if (e.target.closest('[data-act="ts-check"]')) {
    const r = await post('/api/tailscale/check', {});
    if (!r.ok) return toast(r.error || t('Failed'));
    toast(r.ts && r.ts.url ? t('✓ Tailscale is connected') : r.ts.note || t('Not ready yet'));
    loadDevices();
    return;
  }
  if (e.target.closest('[data-act="ts-app"]')) {
    e.preventDefault();
    sheetSmall(
      t('Tailscale for the phone'),
      t('Scan with the phone camera'),
      `<div class="tsgq big">${S.devs.tsAppQr || ''}</div><p style="text-align:center"><a href="${esc((S.devs.ts && S.devs.ts.download) || 'https://tailscale.com/download')}" target="_blank" rel="noopener">tailscale.com/download</a></p>`,
    );
    return;
  }
  if (e.target.closest('[data-act="pair-new"]')) {
    const r = await post('/api/devices/code', {});
    if (!r.ok) return toast(r.error || t('Failed'));
    S.pairing = { ...r, exp: Date.now() + r.ttl };
    render();
    return;
  }
  if (e.target.closest('[data-act="pair-cancel"]')) {
    S.pairing = null;
    render();
    return;
  }
  if (e.target.closest('[data-act="pair-require"]')) {
    const r = await post('/api/devices/require', { on: !S.devs.requirePairing });
    if (!r.ok) return toast(r.error || t('Failed'));
    loadDevices();
    return;
  }
  const rv = e.target.closest('[data-drev]');
  if (rv) {
    const id = rv.dataset.drev;
    if (S.revArm !== id) {
      S.revArm = id;
      setTimeout(() => {
        if (S.revArm === id) {
          S.revArm = null;
          render();
        }
      }, 4000);
      return render();
    }
    S.revArm = null;
    const me = S.devs.devices.find(d => d.id === id && d.me);
    const r = await post('/api/devices/revoke', { id });
    toast(r.ok ? t('Device revoked') : r.error || t('Failed'));
    if (me) location.replace('/pair');
    else loadDevices();
    return;
  }
  const rn = e.target.closest('[data-dren]');
  if (rn) {
    const d = S.devs.devices.find(x => x.id === rn.dataset.dren);
    if (!d) return;
    sheetSmall(
      t('Rename device'),
      d.platform,
      `<div class="rform"><label>${t('Name')}<input id="dName" value="${esc(d.name)}" maxlength="40" style="font-family:inherit"></label><div class="dock show" style="position:static;margin:0;padding:0;border:0;background:none;box-shadow:none"><div class="row"><button class="abtn ghost" data-act="sheet-close">${t('Cancel')}</button><button class="abtn send" data-dsave="${esc(d.id)}">${t('Save')}</button></div></div></div>`,
    );
    return;
  }
  const ds = e.target.closest('[data-dsave]');
  if (ds) {
    await post('/api/devices/rename', { id: ds.dataset.dsave, name: $('dName').value });
    closeSheet();
    loadDevices();
  }
});
loadDevices();
