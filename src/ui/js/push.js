// Smackr · 🔔 Web Push notifications on this device.
import { t, locale } from './i18n.js';
import { $, S, post, toast } from './core.js';
import { select } from './render.js';
const b64ToU8 = s => {
  const p = '='.repeat((4 - (s.length % 4)) % 4),
    b = atob((s + p).replace(/-/g, '+').replace(/_/g, '/'));
  return Uint8Array.from(b, c => c.charCodeAt(0));
};
S.pushOn = null;
export async function pushStatus() {
  if (S.pushOn !== null && !S.pushRefresh) return paintPush();
  S.pushRefresh = false;
  try {
    const reg = await navigator.serviceWorker.getRegistration();
    const sub = reg && (await reg.pushManager.getSubscription());
    S.pushOn = !!sub && Notification.permission === 'granted';
  } catch {
    S.pushOn = false;
  }
  paintPush();
}
function paintPush() {
  const el = $('pushTxt');
  if (el) {
    el.textContent = S.pushOn ? t('Notifications on this device') + ' ✓' : t('Turn on notifications on this device');
    $('pushItem').classList.toggle('unread', !S.pushOn);
  }
}
async function enablePush() {
  if (!('serviceWorker' in navigator) || !('PushManager' in window) || !window.isSecureContext)
    return toast(
      /iPhone|iPad/.test(navigator.userAgent)
        ? t('On iPhone: first Share → Add to Home Screen, then open Smackr from there')
        : t('This browser or address does not support push (needs https via Tailscale, or localhost)'),
    );
  const perm = await Notification.requestPermission();
  if (perm !== 'granted') return toast(t('Notifications are not allowed in the browser'));
  try {
    const reg = await navigator.serviceWorker.register('/sw.js');
    await navigator.serviceWorker.ready;
    const { publicKey } = await (await fetch('/api/webpush/key')).json();
    let sub = await reg.pushManager.getSubscription();
    if (!sub) sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64ToU8(publicKey) });
    const label =
      (/Android/.test(navigator.userAgent)
        ? 'Android'
        : /iPhone|iPad/.test(navigator.userAgent)
          ? 'iPhone'
          : /Windows/.test(navigator.userAgent)
            ? 'Windows'
            : /Mac/.test(navigator.userAgent)
              ? 'Mac'
              : t('device')) +
      ' · ' +
      new Date().toLocaleDateString(locale());
    const r = await post('/api/webpush/subscribe', { subscription: sub.toJSON(), label });
    if (!r.ok) return toast(t('Failed: {err}', { err: r.error || '' }));
    S.pushOn = true;
    paintPush();
    const tr = await post('/api/webpush/test');
    toast(tr.ok ? t('Turned on — a test notification should arrive') : t('Subscription saved, but the test was not sent (needs internet)'));
  } catch (err) {
    toast(t('Failed: {err}', { err: err.message }));
  }
}
$('pushItem').addEventListener('click', () =>
  S.pushOn ? post('/api/webpush/test').then(r => toast(r.ok ? t('Test notification sent') : t('Not sent'))) : enablePush(),
);
navigator.serviceWorker &&
  navigator.serviceWorker.addEventListener('message', e => {
    if (e.data && e.data.open) select(e.data.open);
  });
