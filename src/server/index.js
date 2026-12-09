'use strict';
// Smackr's HTTP server: wires up routes, access control and the live stream. Route logic is in routes/, access in auth.js.
const { t } = require('../i18n');
const http = require('http');
const fs = require('fs');
const C = require('../config');
const assets = require('../assets');
const state = require('../core/state');
const usage = require('../core/usage');
const hooks = require('../hook/install');
const approve = require('../control/approve');
const queue = require('../control/queue');
const launch = require('../control/launch');
const devices = require('../net/devices');
const tailscale = require('../net/tailscale');
const ntfy = require('../notify/ntfy');
const webpush = require('../notify/webpush');
const autostart = require('../win/autostart');
const { CSP, SECURITY_HEADERS, json } = require('./http');
const { createRouter } = require('./router');
const { createAuth, lanToken } = require('./auth');
const hookIngest = require('./routes/hook-ingest');
const control = require('./routes/control');

const PUBLIC_FOR_UNPAIRED =
  /^\/(icon[\w-]*\.png|radar\.ico|manifest\.webmanifest|css\/pair\.css|js\/pair\.js|js\/i18n\.js|i18n\/[a-z]{2}\.json)$/;

/**
 * @typedef {{ state?: string, url: string, note: string, user?: string, approveUrl?: string }} TsStatus
 * @typedef {import('http').Server & { ctx: { ts: TsStatus, lan: boolean, token: string }, app: object, closeAll: () => void }} RadarServer
 */

/** @param {{ lan?: boolean, token?: string, tsUsers?: string }} [o] @returns {RadarServer} */
function create({ lan = false, token = C.env('TOKEN') || '', tsUsers = C.env('TS_USERS') || '' } = {}) {
  /** @type {{ ts: TsStatus, lan: boolean, token: string }} */
  const ctx = { ts: { url: '', note: '' }, lan, token: lanToken(lan, token) };
  const auth = createAuth({ token: ctx.token, tsUsers });

  // ---------- shared by all routes ----------
  const clients = new Set(); // open live streams (SSE)
  let pending = false;
  function broadcast() {
    // the whole state to everyone, at most ~7 times a second
    if (pending) return;
    pending = true;
    setTimeout(() => {
      pending = false;
      const msg = 'data: ' + JSON.stringify(snap()) + '\n\n';
      for (const c of clients) {
        try {
          c.write(msg);
        } catch {
          clients.delete(c);
        }
      }
    }, 150).unref();
  }
  // tooOld: the installed Claude Code is below the supported minimum → the UI shows "run claude update"
  const tooOld = () => {
    const c = require('../hook/claude-version').last();
    return c && c.ok === false ? { version: c.version, min: c.min } : null;
  };
  const snap = () => ({
    ...state.snapshot(),
    approve: approve.cfg().enabled,
    away: approve.cfg().away,
    devRev: devices.rev(),
    claudeTooOld: tooOld(),
    platform: process.platform, // the computer's: the copied resume command must fit its shell
  });
  const tsUrl = () => {
    const h = tailscale.host();
    return (ctx.ts.url || (h ? 'https://' + h : '')).replace(/\/$/, '');
  };
  function info() {
    let hookLast = null,
      hookErrors = '';
    try {
      hookLast = JSON.parse(fs.readFileSync(C.HOOK_LAST, 'utf8'));
    } catch {
      /* never */
    }
    try {
      hookErrors = fs.readFileSync(C.HOOK_ERRLOG, 'utf8').slice(-1500);
    } catch {
      /* none */
    }
    return {
      version: C.VERSION,
      lang: require('../i18n').current(),
      now: C.clock.now(),
      launch: { ...launch.cfg(), claude: !!launch.findClaude() },
      platform: process.platform,
      self: C.SELF,
      cli: C.CLI,
      exe: C.IS_EXE,
      hooks: hooks.status(),
      claudeCode: require('../hook/claude-version').last(),
      statusline: hooks.statuslineStatus(),
      hookLast,
      hookErrors,
      lastEventAt: app.lastEventAt,
      tailscale: { url: ctx.ts.url || (tailscale.host() ? 'https://' + tailscale.host() + '/' : ''), note: ctx.ts.note },
      notify: ntfy.publicCfg(),
      approve: approve.cfg(),
      webpush: webpush.subs().map(s => ({ label: s.label, at: s.at })),
      autostart: autostart.enabled(),
      dataDir: C.DATA_DIR,
    };
  }
  // Tailscale status for the Devices view; check() runs the setup again (after you install or sign in)
  const tsStatus = () => ctx.ts;
  const tsCheck = () => {
    const a = server.address();
    ctx.ts = tailscale.setup(a && typeof a === 'object' ? a.port : C.PORT);
    return ctx.ts;
  };
  const app = { auth, clients, broadcast, snap, info, tsUrl, tsStatus, tsCheck, lastEventAt: 0 };

  // ---------- wiring between modules ----------
  state.setDecorator(s => {
    const c = usage.contextFor(s.id);
    const qu = queue.list(s.id);
    return { ...(c ? { ctx: c.ctx, model: c.model } : {}), queue: qu.length ? qu : undefined, launched: launch.info(s.id) || undefined };
  });
  state.on('change', broadcast);
  state.on('approval', (s, a, r) =>
    approve.create({
      id: r.id,
      kind: r.kind || 'perm',
      event: r.event,
      sid: s.id,
      agent: a.id,
      tool: r.tool,
      input: r.input,
      detail: r.detail,
      questions: r.questions,
      questionsRaw: r.questionsRaw,
      waitSec: r.wait,
    }),
  );
  approve.setOnChange(p => {
    if (['allow', 'deny', 'answer', 'reply', 'next', 'done', 'expired'].includes(p.status))
      state.decided(p.sid, p.agent, p.kind === 'ask' && p.status === 'deny' ? 'done' : p.status, p.via === 'radar' ? '' : p.via, {
        answers: p.answerList,
        text: p.text,
      });
    broadcast();
  });
  launch.loadRuns();
  launch.setOnChange(r => {
    if (!r.running) state.launchExit(r.sid, r.exit, r.error);
    broadcast();
  });
  devices.setOnChange(broadcast);
  const tick = setInterval(broadcast, 5000);
  tick.unref();

  // ---------- routes ----------
  const fromHook = hookIngest(app);
  const router = createRouter();
  require('./routes/sessions')(router, app);
  control.routes(router, app);
  require('./routes/launch')(router, app);
  require('./routes/devices')(router, app);
  require('./routes/settings')(router, app);

  function serveAsset(res, url, extra = {}) {
    const a = assets.get(url);
    if (!a) return false;
    const h = { 'content-type': a[0], ...extra };
    if (url === '/sw.js') h['service-worker-allowed'] = '/';
    if (/html/.test(a[0])) h['content-security-policy'] = CSP;
    res.writeHead(200, h);
    res.end(a[1]);
    return true;
  }

  async function handle(req, res) {
    const url = (req.url || '/').split('?')[0];
    for (const [k, v] of Object.entries(SECURITY_HEADERS)) res.setHeader(k, v);

    if (await fromHook(req, res, url)) return; // Claude Code on this computer
    if (control.decisionLink(req, res, url)) return; // one-time link from a notification
    if (req.method === 'POST' && auth.crossOrigin(req)) {
      res.writeHead(403);
      res.end();
      return;
    }

    // JSON-only POST: a <form> or a no-cors fetch from another page cannot send application/json
    if (req.method === 'POST' && !/^application\/json\b/i.test(String(req.headers['content-type'] || ''))) {
      res.writeHead(415);
      res.end();
      return;
    }

    const ip = auth.clientIp(req);
    // attempts from this computer are not counted: a page doing DNS rebinding must not lock you out of your own Smackr
    // (local programs have full access through localhost anyway); the limit is for the LAN and Tailscale
    const loopback = /^(127\.|::1$|::ffff:127\.)/.test(ip);
    if (!loopback && auth.blocked(ip)) {
      res.writeHead(429);
      res.end(t('Too many attempts, try again in 10 min.'));
      return;
    }
    const acc = auth.access(req);
    if (!acc) {
      if (!loopback) auth.fail(ip);
      res.writeHead(401, { 'content-type': 'text/html; charset=utf-8' });
      res.end(
        '<meta name="viewport" content="width=device-width"><body style="font:16px system-ui;background:#0e0c14;color:#dcd9e5;padding:40px">Smackr: ' +
          t('access denied.') +
          '</body>',
      );
      return;
    }
    if (url === '/api/pair' && req.method === 'POST' && acc.level !== 'local') {
      let body;
      try {
        body = await require('./http').readJson(req);
      } catch {
        body = {};
      }
      return app.pair({ req, res, body, acc, ip });
    }
    if (acc.level === 'unpaired') {
      // unpaired device: only the pairing page and icons
      const html = req.method === 'GET' && (url === '/pair' || /text\/html/.test(String(req.headers.accept || '')));
      if (req.method === 'GET' && PUBLIC_FOR_UNPAIRED.test(url) && serveAsset(res, url)) return;
      if (html && serveAsset(res, '/pair')) return;
      return json(res, { error: t('This device is not paired with Smackr.'), pair: true }, 401);
    }
    if (new URL(req.url, 'http://x').searchParams.get('token') && ctx.token) {
      // LAN: remember the token in a cookie and remove it from the URL
      res.writeHead(302, {
        'set-cookie': `radar=${encodeURIComponent(ctx.token)}; Path=/; Max-Age=31536000; HttpOnly; SameSite=Lax${auth.isHttps(req) ? '; Secure' : ''}`,
        location: url,
      });
      res.end();
      return;
    }
    if (await router.handle(req, res, url, acc)) return;
    if (req.method === 'GET' && serveAsset(res, url)) return;
    res.writeHead(404);
    res.end();
  }

  /** @type {RadarServer} */
  const server = /** @type {any} */ (
    http.createServer((req, res) => {
      handle(req, res).catch(e => {
        require('../log').error('HTTP: ' + ((e && e.stack) || e));
        if (!res.headersSent) {
          res.writeHead(500);
          res.end();
        }
      });
    })
  );
  server.ctx = ctx;
  server.app = app;
  server.closeAll = () => {
    for (const c of clients) {
      try {
        c.end();
      } catch {
        /* ignore */
      }
    }
    clients.clear();
    clearInterval(tick);
    server.close();
  };
  return server;
}

module.exports = { create, CSP };
