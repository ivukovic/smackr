// Smackr · pairing a device with a code.
import { t, translateDom } from './i18n.js';
translateDom();
document.title = t('Pair device') + ' · Smackr';
const $ = id => document.getElementById(id);
const ua = navigator.userAgent;
const plat = /iPhone/.test(ua)
  ? 'iPhone'
  : /iPad/.test(ua)
    ? 'iPad'
    : /Android/.test(ua)
      ? 'Android'
      : /Mac/.test(ua)
        ? 'Mac'
        : /Windows/.test(ua)
          ? 'Windows'
          : t('Device');
$('name').value = plat;
const fromHash = decodeURIComponent(location.hash.slice(1))
  .toUpperCase()
  .replace(/[^A-Z0-9-]/g, '');
if (fromHash) {
  $('code').value = fromHash;
  history.replaceState(null, '', '/pair');
}
$('code').addEventListener('input', e => {
  let v = e.target.value
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '')
    .slice(0, 8);
  if (v.length > 4) v = v.slice(0, 4) + '-' + v.slice(4);
  e.target.value = v;
});
async function go() {
  const code = $('code').value.trim();
  const m = $('msg');
  if (code.replace(/-/g, '').length !== 8) {
    m.className = 'msg bad';
    m.textContent = t('The code has 8 characters (e.g. K7QM-X2PD).');
    return;
  }
  $('go').disabled = true;
  m.className = 'msg';
  m.textContent = t('Pairing…');
  try {
    const r = await fetch('/api/pair', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ code, name: $('name').value }),
    });
    const j = await r.json().catch(() => ({}));
    if (!r.ok || !j.ok) throw new Error(j.error || t('Pairing failed.'));
    m.className = 'msg ok';
    m.textContent = t('✓ Paired as “{name}”. Opening Smackr…', { name: j.device.name });
    setTimeout(() => location.replace('/'), 900);
  } catch (e) {
    m.className = 'msg bad';
    m.textContent = e.message;
    $('go').disabled = false;
  }
}
$('go').onclick = go;
$('code').addEventListener('keydown', e => {
  if (e.key === 'Enter') go();
});
if (fromHash.replace(/-/g, '').length === 8) $('name').focus();
else $('code').focus();
