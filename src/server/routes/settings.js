'use strict';
// Settings: hooks, status line, autostart, notifications (ntfy, Web Push, Windows), language.
const i18n = require('../../i18n');
const { t } = i18n;
const hooks = require('../../hook/install');
const claudeVersion = require('../../hook/claude-version');
const presence = require('../../notify/presence');
const webhooks = require('../../notify/webhooks');
const autostart = require('../../win/autostart');
const ntfy = require('../../notify/ntfy');
const webpush = require('../../notify/webpush');
const desktop = require('../../notify/desktop');
const { httpError } = require('../http');

module.exports = function settings(r, app) {
  const withInfo =
    fn =>
    ({ body }) => {
      try {
        fn(body);
        return app.info();
      } catch (e) {
        return { ...app.info(), error: e.message };
      }
    };
  r.post(
    '/api/hooks',
    withInfo(b => {
      const install = b.action !== 'uninstall';
      // checked again here, so after `claude update` the ⚙ button works without restarting Smackr
      const cc = install ? claudeVersion.check() : null;
      if (cc && cc.ok === false)
        throw new Error(
          t('Claude Code {version} is too old — run claude update (Smackr needs {min} or newer)', { version: cc.version, min: cc.min }),
        );
      hooks.write(install);
    }),
  );
  // outgoing webhooks: read anywhere (secrets masked), changed only on the computer — a URL decides where data goes
  r.get('/api/webhooks', () => ({ webhooks: webhooks.publicList(), events: webhooks.EVENTS }));
  r.post('/api/webhooks', async ({ body, acc }) => {
    if (!acc || acc.level !== 'local') throw httpError(403, t('this can only be changed on the computer Smackr runs on'));
    try {
      if (body.op === 'add') webhooks.add(body);
      else if (body.op === 'delete') webhooks.remove(String(body.id || ''));
      else if (body.op === 'test') return { ok: true, result: await webhooks.test(String(body.id || '')), webhooks: webhooks.publicList() };
      else throw new Error(t('invalid answer'));
    } catch (e) {
      throw httpError(400, e.message);
    }
    return { ok: true, webhooks: webhooks.publicList() };
  });
  // Smackr opened on this computer is in use → the phone stays quiet for a while (no body, no data)
  r.post('/api/presence', ({ acc }) => {
    if (!acc || acc.level !== 'local') throw httpError(403, t('this can only be changed on the computer Smackr runs on'));
    presence.seen();
    return { ok: true };
  });
  r.post(
    '/api/autostart',
    withInfo(b => autostart.set(!!b.on)),
  );
  r.post(
    '/api/notify',
    withInfo(b => ntfy.update(b)),
  );
  // language for notifications and server messages (the UI language is chosen per device)
  r.get('/api/lang', () => ({ lang: i18n.current(), langs: i18n.LANGS }));
  r.post('/api/lang', ({ body }) => {
    try {
      return { ok: true, lang: i18n.setLang(String(body.lang || '')) };
    } catch (e) {
      throw httpError(400, e.message);
    }
  });
  r.post('/api/statusline', ({ body }) => {
    try {
      hooks.writeStatusline(body.action !== 'uninstall');
      return { ok: true, statusline: hooks.statuslineStatus() };
    } catch (e) {
      return { ok: false, error: e.message };
    }
  });
  r.post('/notify/test', () => ntfy.test());
  r.post('/api/desktop-test', () => {
    try {
      desktop.show('⏳ Smackr', t('Test notification — this is how it looks when Claude needs an answer.'));
      return { ok: true };
    } catch (e) {
      return { ok: false, error: e.message };
    }
  });

  r.get('/api/webpush/key', () => ({ publicKey: webpush.vapid().publicKey, count: webpush.subs().length }));
  r.post('/api/webpush/subscribe', ({ body, acc }) => {
    try {
      webpush.subscribe(body.subscription, body.label, acc.device ? acc.device.id : null);
    } catch (e) {
      throw httpError(400, e.message);
    }
    return { ok: true, count: webpush.subs().length };
  });
  r.post('/api/webpush/unsubscribe', ({ body }) => {
    webpush.unsubscribe(String(body.endpoint || ''));
    return { ok: true };
  });
  r.post('/api/webpush/test', async () => {
    const x = await webpush.sendAll({
      title: '✓ Smackr',
      body: t('Notifications work on this device.'),
      tag: 'radar-test',
      kind: 'test',
      url: '/',
    });
    return { ok: x.sent > 0, ...x };
  });
};
