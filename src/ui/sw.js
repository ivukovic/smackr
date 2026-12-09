// Smackr service worker: install as an app (PWA) and Web Push notifications with Allow / Deny buttons.
// Data is NOT cached — it is always live from the computer.
// Texts come with each push (labels) in the language set in Smackr; the offline page follows the device language.
const HR = /^hr/i.test(self.navigator.language || '');
const OFF = HR
  ? ['Smackr nije dostupan', 'Je li računalo upaljeno i je li Tailscale uključen na mobitelu?', 'Pokušaj ponovno']
  : ['Smackr is not reachable', 'Is the computer on, and is Tailscale turned on on the phone?', 'Try again'];
const EN = {
  allow: '✓ Allow',
  deny: '✗ Deny',
  allowed: '✓ Allowed',
  denied: '✗ Denied',
  failed: 'Failed',
  continues: 'Claude continues.',
  unreachable: 'Smackr is not reachable.',
};
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', e => e.waitUntil(self.clients.claim()));
self.addEventListener('fetch', e => {
  if (e.request.mode !== 'navigate') return;
  e.respondWith(
    fetch(e.request).catch(
      () =>
        new Response(
          '<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">' +
            '<body style="margin:0;background:#0e0c14;color:#dcd9e5;font:16px system-ui;padding:48px 24px;text-align:center">' +
            '<h2 style="font-weight:600">' +
            OFF[0] +
            '</h2><p style="color:#a79dcb">' +
            OFF[1] +
            '</p>' +
            '<button onclick="location.reload()" style="margin-top:16px;padding:10px 18px;border-radius:10px;border:1px solid #3b2f5e;background:#1e1733;color:#e9e3fb;font:inherit">' +
            OFF[2] +
            '</button></body>',
          { headers: { 'content-type': 'text/html; charset=utf-8' } },
        ),
    ),
  );
});

self.addEventListener('push', e => {
  let d = {};
  try {
    d = e.data ? e.data.json() : {};
  } catch {
    d = { title: 'Smackr', body: e.data ? e.data.text() : '' };
  }
  const L = { ...EN, ...(d.labels || {}) };
  const actions = d.token
    ? [
        { action: 'allow', title: L.allow },
        { action: 'deny', title: L.deny },
      ]
    : [];
  e.waitUntil(
    self.registration.showNotification(d.title || 'Smackr', {
      body: d.body || '',
      tag: d.tag || 'radar',
      renotify: true,
      requireInteraction: d.kind === 'waiting',
      icon: '/icon-192.png',
      badge: '/icon-192.png',
      data: d,
      actions,
      vibrate: d.kind === 'waiting' ? [120, 60, 120] : undefined,
    }),
  );
});

self.addEventListener('notificationclick', e => {
  const d = (e.notification && e.notification.data) || {};
  const L = { ...EN, ...(d.labels || {}) };
  e.notification.close();
  if ((e.action === 'allow' || e.action === 'deny') && d.token) {
    e.waitUntil(
      fetch('/d/' + d.token + '/' + e.action, { method: 'POST' })
        .then(r => r.json())
        .then(r =>
          self.registration.showNotification(r.ok ? (e.action === 'allow' ? L.allowed : L.denied) : L.failed, {
            body: r.ok ? L.continues : r.error || '',
            tag: 'radar-result',
            icon: '/icon-192.png',
          }),
        )
        .catch(() => self.registration.showNotification(L.failed, { body: L.unreachable, tag: 'radar-result' })),
    );
    return;
  }
  const target = '/' + (d.session ? '#s=' + encodeURIComponent(d.session) : '');
  e.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(list => {
      for (const c of list) {
        if ('focus' in c) {
          c.postMessage({ open: d.session || null });
          return c.focus();
        }
      }
      return self.clients.openWindow(target);
    }),
  );
});
