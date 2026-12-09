'use strict';
// Paired devices: pairing with a code/QR, list, rename, revoke, required pairing.
const { t } = require('../../i18n');
const log = require('../../log');
const devices = require('../../net/devices');
const qr = require('../../net/qr');
const tailscale = require('../../net/tailscale');
const webpush = require('../../notify/webpush');
const { json, httpError } = require('../http');

module.exports = function deviceRoutes(r, app) {
  const trusted = acc => {
    if (acc.level !== 'local' && acc.level !== 'device') throw httpError(403, t('only the computer or an already paired device'));
  };

  // an unpaired device (or one for which pairing is not yet required) sends the code — rate limiting is in index.js
  app.pair = async ({ req, res, body, acc, ip }) => {
    const r2 = devices.pair(body.code, { name: body.name, ua: req.headers['user-agent'], ip, tsUser: acc.ts });
    if (!r2) {
      app.auth.fail(ip);
      return json(res, { ok: false, error: t('The code is wrong or has expired — create a new one on the computer.') }, 400);
    }
    log.info('Paired device: ' + r2.device.name + ' (' + r2.device.platform + ', ' + ip + (acc.ts ? ', ' + acc.ts : '') + ')');
    json(res, { ok: true, device: r2.device }, 200, {
      'set-cookie': `radar_dev=${encodeURIComponent(r2.token)}; Path=/; Max-Age=31536000; HttpOnly; SameSite=Lax${app.auth.isHttps(req) ? '; Secure' : ''}`,
    });
  };

  r.get('/api/devices', ({ acc }) => ({
    devices: devices.list().map(d => ({ ...d, me: !!(acc.device && acc.device.id === d.id) })),
    requirePairing: devices.requirePairing(),
    local: acc.level === 'local',
    tsUrl: app.tsUrl(),
    ts: { ...app.tsStatus(), url: app.tsUrl() ? app.tsUrl() + '/' : '', download: tailscale.DOWNLOAD_URL },
    tsAppQr: qr.svg(tailscale.DOWNLOAD_URL),
  }));
  // check Tailscale again (after installing or signing in) — runs local tailscale commands, so only on the computer
  r.post('/api/tailscale/check', ({ acc }) => {
    if (acc.level !== 'local') throw httpError(403, t('this can only be changed on the computer Smackr runs on'));
    const s = app.tsCheck();
    if (s.url) tailscale.rememberHost(s.url.replace(/^https:\/\//, '').replace(/\/$/, ''));
    return { ok: true, ts: s };
  });
  r.post('/api/devices/code', ({ acc }) => {
    trusted(acc);
    const c = devices.newCode(),
      base = app.tsUrl();
    const link = base ? base + '/pair#' + c.code : null;
    return { ok: true, code: c.code, exp: c.exp, ttl: devices.CODE_TTL, url: link, svg: link ? qr.svg(link) : null };
  });
  r.post('/api/devices/revoke', ({ body, acc }) => {
    trusted(acc);
    const id = String(body.id || '');
    if (!devices.revoke(id)) throw httpError(404, t('no such device'));
    try {
      webpush.removeDevice(id);
    } catch {
      /* no subscriptions */
    }
    for (const c of app.clients)
      if (c.radarDev === id) {
        try {
          c.end();
        } catch {
          /* already closed */
        }
        app.clients.delete(c);
      }
    log.info('Revoked device ' + id);
    return { ok: true };
  });
  r.post('/api/devices/rename', ({ body, acc }) => {
    trusted(acc);
    return { ok: devices.rename(String(body.id || ''), body.name) };
  });
  r.post('/api/devices/require', ({ body, acc }) => {
    if (acc.level !== 'local') throw httpError(403, t('this can only be changed on the computer Smackr runs on'));
    devices.setRequire(!!body.on);
    return { ok: true, requirePairing: devices.requirePairing() };
  });
};
