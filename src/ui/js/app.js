// Smackr · startup: live connection (SSE), navigation, shortcuts. Loaded last.
import { LANGS, lang, setLang, t, translateDom } from './i18n.js';
import './session.js';
import './views.js';
import './mini.js';
import './events.js';
import './dock.js';
import './queue.js';
import './launch.js';
import './sheets.js';
import './push.js';
import { $, S, persist, toast } from './core.js';
import { renderNav } from './nav.js';
import { loadUsage } from './usage.js';
import { browserNotify, loadFeed, pickDefault, render, select } from './render.js';
import { loadDevices } from './devices.js';
import { openLaunch } from './launch.js';

translateDom();

// for manual poking in the browser console (and automated UI tests)
window.radar = { S, render, select, openLaunch };

function fromHash() {
  const m = /#s=([^&]+)/.exec(location.hash);
  if (m) {
    const id = decodeURIComponent(m[1]);
    history.replaceState(null, '', '/');
    setTimeout(() => select(id), 300);
  }
}
window.addEventListener('hashchange', fromHash);
fromHash();

$('burger').onclick = () => {
  document.body.classList.toggle('drawer');
  render();
};
$('tabs').addEventListener('click', e => {
  const b = e.target.closest('[data-tab]');
  if (!b) return;
  if (b.dataset.tab === 'chats') {
    document.body.classList.add('drawer');
    return render();
  }
  document.body.classList.remove('drawer');
  S.view = b.dataset.tab;
  persist();
  if (S.view === 'usage') loadUsage(true);
  render();
});
document.body.addEventListener('click', e => {
  if (
    document.body.classList.contains('drawer') &&
    !e.target.closest('#side') &&
    !e.target.closest('#burger') &&
    !e.target.closest('#tabs')
  ) {
    document.body.classList.remove('drawer');
    render();
  }
});
$('q').addEventListener('input', e => {
  S.q = e.target.value;
  renderNav();
});
$('clear').onclick = async () => {
  await fetch('/clear', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
  toast(t('Finished sessions removed'));
};
$('jump').onclick = () => {
  const el = $('feed');
  el.scrollTop = el.scrollHeight;
  $('jump').style.display = 'none';
};
$('feed').addEventListener('scroll', () => {
  const el = $('feed');
  if (el.scrollHeight - el.scrollTop - el.clientHeight < 80) $('jump').style.display = 'none';
});
document.addEventListener('keydown', e => {
  if (e.key === '/' && document.activeElement !== $('q')) {
    e.preventDefault();
    $('q').focus();
  }
});

const es = new EventSource('/stream');
es.onopen = () => $('conn').classList.add('on');
es.onerror = () => {
  $('conn').classList.remove('on');
  fetch('/state')
    .then(r => r.status === 401 && r.json().then(j => j.pair && location.replace('/pair')))
    .catch(() => {});
};
es.onmessage = e => {
  const pr = S.data && S.data.devRev;
  S.data = JSON.parse(e.data);
  if (S.data.devRev !== pr) loadDevices();
  S.skew = Date.now() - S.data.now;
  pickDefault();
  browserNotify();
  render();
  loadFeed();
  loadUsage();
};
setInterval(() => S.data && render(), 15000);
if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost'))
  navigator.serviceWorker.register('/sw.js').catch(() => {});

// At the computer: while this page is in use, the phone stays quiet (Smackr accepts this only from the computer
// itself — anywhere else the first answer is 403 and the page stops sending)
let busy = false,
  presenceOn = true;
for (const ev of ['keydown', 'pointerdown', 'touchstart', 'wheel']) document.addEventListener(ev, () => (busy = true), { passive: true });
setInterval(async () => {
  if (!presenceOn || !busy || document.visibilityState !== 'visible') return;
  busy = false;
  try {
    const r = await fetch('/api/presence', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
    if (r.status === 403) presenceOn = false;
  } catch {}
}, 30000);

// language switch in the sidebar (also in ⚙): per device, and for the notifications Smackr sends
{
  const sel = $('langSel');
  sel.innerHTML = Object.entries(LANGS)
    .map(([k, v]) => `<option value="${k}" title="${v}" ${k === lang ? 'selected' : ''}>${k.toUpperCase()}</option>`)
    .join('');
  sel.addEventListener('change', () => setLang(sel.value));
}
