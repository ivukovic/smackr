'use strict';
// Security and API of the HTTP server (a real server on a free port).
const test = require('node:test');
const assert = require('node:assert/strict');
const { sandbox, useSandbox, request, freePort, waitFor } = require('./helpers');

const sb = sandbox('server');
useSandbox(sb);
const state = require('../src/core/state');
const push = require('../src/notify/ntfy');

let port, server;
const ev = { hook_event_name: 'UserPromptSubmit', session_id: 'sx', cwd: '/w/x', prompt: 'hello' };
const TS = { host: 'igor-pc.tail1234.ts.net', 'tailscale-user-login': 'igor@example.com' };

test.before(async () => {
  port = await freePort();
  server = require('../src/server/index').create({ tsUsers: '' });
  await new Promise(r => server.listen(port, '127.0.0.1', r));
});
test.after(() => {
  server.closeAll();
  push.stop();
});

test('an event from the hook (local, JSON) is accepted', async () => {
  const r = await request(port, { method: 'POST', path: '/event', body: ev });
  assert.equal(r.status, 204);
  await waitFor(() => state.get('sx'));
});

test('event: rejects browser/CSRF, foreign Host, wrong type, GET', async () => {
  const body = JSON.stringify(ev);
  assert.equal((await request(port, { method: 'POST', path: '/event', headers: { 'content-type': 'text/plain' }, body })).status, 403);
  assert.equal((await request(port, { method: 'POST', path: '/event', headers: { origin: 'http://evil.com' }, body: ev })).status, 403);
  assert.equal((await request(port, { method: 'POST', path: '/event', headers: { host: 'evil.com:' + port }, body: ev })).status, 403);
  assert.equal((await request(port, { method: 'POST', path: '/event', headers: TS, body: ev })).status, 403, 'not even via Tailscale');
  assert.equal((await request(port, { path: '/event' })).status, 403);
});

test('invalid JSON → 400, the server lives on', async () => {
  assert.equal((await request(port, { method: 'POST', path: '/event', body: '{bad' })).status, 400);
  assert.equal((await request(port, { path: '/state' })).status, 200);
});

test('DNS rebinding: foreign Host without identity → 401', async () => {
  assert.equal((await request(port, { path: '/state', headers: { host: 'evil.com:' + port } })).status, 401);
  assert.equal((await request(port, { path: '/api/info', headers: { host: 'evil.com' } })).status, 401);
});

test('a Tailscale identity is let in, without it not', async () => {
  assert.equal((await request(port, { path: '/', headers: TS })).status, 200);
  assert.equal((await request(port, { path: '/', headers: { host: TS.host } })).status, 401);
  assert.equal((await request(port, { path: '/', headers: { host: 'x.ts.net.evil.com', 'tailscale-user-login': 'a@b' } })).status, 401);
});

test('Tailscale: list of allowed users', async () => {
  const p2 = await freePort();
  const s2 = require('../src/server/index').create({ tsUsers: 'igor@example.com' });
  await new Promise(r => s2.listen(p2, '127.0.0.1', r));
  try {
    assert.equal((await request(p2, { path: '/', headers: TS })).status, 200);
    assert.equal((await request(p2, { path: '/', headers: { ...TS, 'tailscale-user-login': 'someone@other.com' } })).status, 401);
  } finally {
    s2.closeAll();
  }
});

test('CSRF: POST with a foreign Origin is rejected', async () => {
  for (const p of ['/clear', '/api/hooks', '/api/notify', '/api/autostart', '/notify/test', '/api/test-event']) {
    assert.equal((await request(port, { method: 'POST', path: p, headers: { origin: 'http://evil.com' }, body: {} })).status, 403, p);
  }
});

test('security headers and CSP on the page', async () => {
  const r = await request(port, { path: '/' });
  assert.equal(r.status, 200);
  assert.match(r.headers['content-security-policy'], /default-src 'none'/);
  assert.match(r.headers['content-security-policy'], /frame-ancestors 'none'/);
  assert.equal(r.headers['x-frame-options'], 'DENY');
  assert.equal(r.headers['x-content-type-options'], 'nosniff');
  assert.match(r.body, /Smackr/);
  assert.match(r.body, /<script type="module" src="\/js\/app\.js"><\/script>/);
  assert.doesNotMatch(r.body, /<script>/, 'no inline scripts — CSP allows only scripts from our own origin');
  assert.match(r.headers['content-security-policy'], /script-src 'self'(;| )/);
  const js = await request(port, { path: '/js/session.js' });
  assert.equal(js.status, 200);
  assert.match(js.headers['content-type'], /javascript/);
  assert.match(js.body, /Reply in Claude/);
  assert.equal((await request(port, { path: '/css/app.css' })).status, 200);
  for (const pg of ['/pregled', '/pair'])
    assert.doesNotMatch((await request(port, { path: pg })).body, /<script>|\son(click|load|error)=/, pg + ' without inline code');
});

test('PWA files', async () => {
  const m = await request(port, { path: '/manifest.webmanifest' });
  assert.equal(m.json.display, 'standalone');
  const sw = await request(port, { path: '/sw.js' });
  assert.equal(sw.headers['service-worker-allowed'], '/');
  const ic = await request(port, { path: '/icon-512.png' });
  assert.equal(ic.headers['content-type'], 'image/png');
});

test('API: info, test event, diagnostics', async () => {
  const i = (await request(port, { path: '/api/info' })).json;
  assert.equal(typeof i.version, 'string');
  assert.equal(i.hooks.installed, false);
  assert.equal((await request(port, { method: 'POST', path: '/api/test-event', body: {} })).json.ok, true);
  assert.ok(state.get('smackr-test-event').ended);
  const d = await request(port, { path: '/api/debug' });
  assert.match(d.headers['content-disposition'], /attachment/);
  assert.ok(Array.isArray(d.json.events));
  assert.doesNotMatch(d.body, /"hello"/, 'diagnostics without prompt content');
});

test('API: write/remove hooks', async () => {
  let i = (await request(port, { method: 'POST', path: '/api/hooks', body: { action: 'install' } })).json;
  assert.equal(i.hooks.installed, true);
  i = (await request(port, { method: 'POST', path: '/api/hooks', body: { action: 'uninstall' } })).json;
  assert.equal(i.hooks.installed, false);
});

test('API: push settings — the topic is generated, the token is not returned, a bad server is rejected', async () => {
  let i = (await request(port, { method: 'POST', path: '/api/notify', body: { enabled: true, token: 'secret-token' } })).json;
  assert.match(i.notify.topic, /^smackr-[a-z0-9]{24}$/);
  assert.equal(i.notify.token, undefined);
  i = (await request(port, { method: 'POST', path: '/api/notify', body: { server: 'file:///etc/passwd' } })).json;
  assert.match(i.error, /http/);
});

test('LAN mode: token required, cookie, attempt limit', async () => {
  const p3 = await freePort();
  const s3 = require('../src/server/index').create({ lan: true, token: 'tok-123456789' });
  await new Promise(r => s3.listen(p3, '127.0.0.1', r));
  try {
    const H = { host: '192.168.1.20:' + p3 };
    assert.equal((await request(p3, { path: '/', headers: H })).status, 401);
    const ok = await request(p3, { path: '/?token=tok-123456789', headers: H });
    assert.equal(ok.status, 302);
    assert.match(ok.headers['set-cookie'][0], /HttpOnly/);
    assert.equal((await request(p3, { path: '/', headers: { ...H, cookie: 'radar=tok-123456789' } })).status, 200);
    // misses from this computer never lock it out (a DNS-rebinding page could otherwise block your own Smackr)…
    for (let k = 0; k < 21; k++) await request(p3, { path: '/?token=krivo', headers: H });
    assert.equal((await request(p3, { path: '/', headers: { ...H, cookie: 'radar=tok-123456789' } })).status, 200);
    // …while a LAN address is blocked after 20 misses (the test cannot connect from a LAN address, so via auth)
    const lanIp = '192.168.1.50';
    for (let k = 0; k < 21; k++) s3.app.auth.fail(lanIp);
    assert.equal(s3.app.auth.blocked(lanIp), true);
  } finally {
    s3.closeAll();
  }
});

test('chat view, table overview and the feed API', async () => {
  const r = await request(port, { path: '/' });
  assert.match(r.body, /id="nav"/);
  assert.match((await request(port, { path: '/js/nav.js' })).body, /Waiting for you/);
  const pg = await request(port, { path: '/pregled' });
  assert.equal(pg.status, 200);
  assert.match(pg.headers['content-security-policy'], /default-src 'none'/);
  await request(port, {
    method: 'POST',
    path: '/event',
    body: { hook_event_name: 'UserPromptSubmit', session_id: 'feed1', cwd: '/w/f', prompt: 'zdravo' },
  });
  await waitFor(() => state.get('feed1'));
  const f = await request(port, { path: '/api/feed?s=feed1' });
  assert.equal(f.json.feed[0].text, 'zdravo');
  assert.equal(f.json.session.id, 'feed1');
  assert.equal((await request(port, { path: '/api/feed?s=none' })).status, 404);
  assert.equal((await request(port, { path: '/api/feed?s=feed1', headers: { host: 'evil.com' } })).status, 401);
});

test('status line (limits): only from Claude Code on this computer', async () => {
  const body = { session_id: 'x', rate_limits: { five_hour: { used_percentage: 42, resets_at: Math.floor(Date.now() / 1000) + 3600 } } };
  assert.equal(
    (await request(port, { method: 'POST', path: '/status', headers: { 'content-type': 'text/plain' }, body: JSON.stringify(body) }))
      .status,
    403,
  );
  assert.equal((await request(port, { method: 'POST', path: '/status', headers: { origin: 'http://evil.com' }, body })).status, 403);
  assert.equal((await request(port, { method: 'POST', path: '/status', headers: { host: 'evil.com' }, body })).status, 403);
  assert.equal((await request(port, { method: 'POST', path: '/status', headers: TS, body })).status, 403);
  assert.equal((await request(port, { method: 'POST', path: '/status', body })).status, 204);
  const u = (await request(port, { path: '/api/usage' })).json;
  assert.equal(u.limits.five.pct, 42);
  assert.equal(typeof u.statusline.installed, 'boolean');
  assert.equal((await request(port, { path: '/api/usage', headers: { host: 'evil.com' } })).status, 401);
});

test('one-time link from a notification: works once, only with the secret token', async () => {
  const approve = require('../src/control/approve');
  const p = approve.create({ id: 'req-link-1', sid: 'sx', agent: 'main', tool: 'Bash', detail: 'git push', waitSec: 60 });
  const g = await request(port, { path: '/d/' + p.token + '/allow', headers: { host: 'igor-pc.tail1234.ts.net' } }); // even without a Tailscale identity: the token is the permission
  assert.equal(g.status, 200);
  assert.match(g.body, /Allowed/);
  assert.equal(approve.get('req-link-1').status, 'allow');
  assert.equal((await request(port, { method: 'POST', path: '/d/' + p.token + '/deny' })).status, 410, 'not valid a second time');
  const p2 = approve.create({ id: 'req-link-2', sid: 'sx', agent: 'main', waitSec: 60 });
  assert.equal((await request(port, { method: 'POST', path: '/d/' + p2.token.slice(0, -2) + 'xx/allow' })).status, 410);
  assert.equal((await request(port, { method: 'POST', path: '/d/' + p2.token + '/deny' })).json.status, 'deny');
});

test("feed: Claude's replies from the transcript, context from the status line", async () => {
  const fs = require('fs'),
    path = require('path'),
    C = require('../src/config');
  await request(port, {
    method: 'POST',
    path: '/event',
    body: { hook_event_name: 'UserPromptSubmit', session_id: 'txt1', cwd: '/w/t', prompt: 'objasni' },
  });
  await waitFor(() => state.get('txt1'));
  const dir = path.join(C.CLAUDE_DIR, 'projects', '-w-t');
  fs.mkdirSync(dir, { recursive: true });
  const line = (id, t, text) =>
    JSON.stringify({
      type: 'assistant',
      uuid: 'u' + id,
      timestamp: new Date(t).toISOString(),
      sessionId: 'txt1',
      cwd: '/w/t',
      message: { id: 'm' + id, content: [{ type: 'text', text }], usage: { output_tokens: 5 } },
    });
  fs.writeFileSync(path.join(dir, 'txt1.jsonl'), line(1, Date.now() + 1000, 'Evo **plana**: koristi `token=abcdef123`') + '\n');
  require('../src/core/usage').scan(true);
  const f = (await request(port, { path: '/api/feed?s=txt1' })).json.feed;
  const say = f.find(x => x.kind === 'say');
  assert.ok(say, JSON.stringify(f));
  assert.match(say.text, /\*\*plana\*\*/);
  assert.doesNotMatch(say.text, /abcdef123/, 'secrets masked');
  assert.equal(f[f.length - 1].kind, 'say', 'sorted by time');
  await request(port, {
    method: 'POST',
    path: '/status',
    body: { session_id: 'txt1', context_window: { used_percentage: 87.5 }, model: { display_name: 'Opus' } },
  });
  const s = (await request(port, { path: '/state' })).json.sessions.find(x => x.id === 'txt1');
  assert.equal(s.ctx, 87.5);
  assert.equal(s.model, 'Opus');
});

test('unknown path → 404', async () => {
  assert.equal((await request(port, { path: '/../../etc/passwd' })).status, 404);
  assert.equal((await request(port, { path: '/src/server.js' })).status, 404);
});
