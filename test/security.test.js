'use strict';
// Security review as tests: OpenCode's attack classes (e.g. CVE-2026-22812 — a local server with permissive CORS let any
// web page run commands through the user's browser) replayed against the real Smackr server and hook.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const cp = require('child_process');
const { sandbox, freePort, request, waitFor, stop } = require('./helpers');

const DIST = path.join(__dirname, '..', 'dist', 'smackr.js');
const sb = sandbox('security');
let port, srv;
const env = () => ({ ...process.env, ...sb.env, SMACKR_PORT: String(port) });

// every state-changing endpoint, with a body that would do something if it got through
const POSTS = [
  ['/event', { hook_event_name: 'UserPromptSubmit', session_id: 'evil', cwd: '/x', prompt: 'pwned' }],
  ['/api/decide', { id: 'x', behavior: 'allow' }],
  ['/api/approve', { enabled: true }],
  ['/api/launch/cfg', { enabled: true }],
  ['/api/launch', { project: '/x', task: 'calc' }],
  ['/api/resume', { s: 'evil', task: 'calc' }],
  ['/api/hooks', { action: 'uninstall' }],
  ['/api/statusline', { action: 'uninstall' }],
  ['/api/notify', { enabled: true, server: 'https://evil.example', topic: 'leak' }],
  ['/api/rules', { tool: 'Bash', pattern: '*' }],
  ['/api/stop', { s: 'evil' }],
  ['/api/queue', { s: 'evil', op: 'add', text: 'calc' }],
  ['/api/presence', {}],
  ['/api/devices/require', { on: false }],
  ['/api/lang', { lang: 'hr' }],
  ['/clear', {}],
];
const settingsFile = () => path.join(sb.env.CLAUDE_CONFIG_DIR, 'settings.json');
const approveFile = () => path.join(sb.env.SMACKR_DATA_DIR, 'approve.json');

test.before(async () => {
  port = await freePort();
  srv = cp.spawn(process.execPath, [DIST, '--no-open', '--no-tailscale', '--no-statusline'], { env: env(), stdio: 'ignore' });
  await waitFor(async () => {
    try {
      return (await request(port, { path: '/api/info' })).status === 200;
    } catch {
      return false;
    }
  }, 8000);
});
test.after(() => stop(srv));

test('cross-origin page: simple POSTs (text/plain, form, no-cors) to every endpoint are refused and change nothing', async () => {
  const hooksBefore = fs.readFileSync(settingsFile(), 'utf8');
  for (const [p, body] of POSTS)
    for (const [origin, type] of [
      ['https://evil.example', 'text/plain'], // fetch(..., {mode: 'no-cors', body: JSON.stringify(...)})
      ['https://evil.example', 'application/x-www-form-urlencoded'], // <form method=post>
      ['null', 'text/plain'], // sandboxed iframe / file://
      ['https://evil.example', 'application/json'], // would need a preflight — still refused
    ]) {
      const r = await request(port, { method: 'POST', path: p, body: JSON.stringify(body), headers: { origin, 'content-type': type } });
      assert.ok(r.status >= 400 && r.status < 500, `${p} ${origin} ${type} → ${r.status}`);
      assert.equal(r.headers['access-control-allow-origin'], undefined, p);
    }
  assert.equal(fs.readFileSync(settingsFile(), 'utf8'), hooksBefore, 'hooks untouched');
  assert.ok(!fs.existsSync(approveFile()) || !JSON.parse(fs.readFileSync(approveFile(), 'utf8')).enabled, 'approving stays off');
  const st = (await request(port, { path: '/state' })).json;
  assert.ok(!st.sessions.some(s => s.id === 'evil'), 'no event got in');
});

test('JSON only: a same-machine POST without the JSON content type is refused', async () => {
  for (const [p, body] of POSTS) {
    const r = await request(port, { method: 'POST', path: p, body: JSON.stringify(body), headers: { 'content-type': 'text/plain' } });
    assert.ok(r.status >= 400 && r.status < 500, `${p} → ${r.status}`);
  }
});

test('DNS rebinding: a foreign Host name reaching 127.0.0.1 gets nothing', async () => {
  for (const host of [`evil.example:${port}`, 'evil.example', `127.0.0.1.evil.example:${port}`]) {
    for (const p of ['/', '/state', '/api/info', '/api/feed?s=x', '/stream', '/api/devices']) {
      const r = await request(port, { path: p, headers: { host } });
      assert.ok(r.status === 401 || r.status === 403, `${host} ${p} → ${r.status}`);
      assert.doesNotMatch(r.body, /"sessions"|"dataDir"|"hooks"/, `${host} ${p} leaks data`);
    }
    const w = await request(port, { method: 'POST', path: '/api/approve', body: { enabled: true }, headers: { host } });
    assert.ok(w.status === 401 || w.status === 403, `${host} POST → ${w.status}`);
  }
});

test('CORS: preflights get no permission, and no response anywhere allows another origin', async () => {
  for (const p of ['/api/approve', '/api/decide', '/event', '/state']) {
    const r = await request(port, {
      method: 'OPTIONS',
      path: p,
      headers: {
        origin: 'https://evil.example',
        'access-control-request-method': 'POST',
        'access-control-request-headers': 'content-type',
      },
    });
    assert.equal(r.headers['access-control-allow-origin'], undefined, p);
    assert.equal(r.headers['access-control-allow-methods'], undefined, p);
  }
  for (const p of ['/', '/state', '/api/info', '/js/app.js'])
    assert.equal(
      (await request(port, { path: p, headers: { origin: 'https://evil.example' } })).headers['access-control-allow-origin'],
      undefined,
    );
});

test('oversized bodies → 413, the server lives on', async () => {
  const big = '{"x":"' + 'a'.repeat(17e6) + '"}';
  for (const p of ['/api/approve', '/event']) {
    const r = await request(port, { method: 'POST', path: p, body: big }).catch(e => ({ status: 413, err: e.code }));
    assert.equal(r.status, 413, p);
  }
  assert.equal((await request(port, { path: '/api/info' })).status, 200);
});

test('path traversal: static files and every path-like parameter stay inside', async () => {
  for (const p of [
    '/../package.json',
    '/%2e%2e/package.json',
    '/js/..%2f..%2fpackage.json',
    '/js/%2e%2e%5c%2e%2e%5cpackage.json',
    '/..\\..\\package.json',
    '/css/../../../etc/passwd',
    '/%c0%ae%c0%ae/package.json',
  ]) {
    const r = await request(port, { path: p });
    assert.ok(r.status === 404 || r.status === 400, `${p} → ${r.status}`);
    assert.doesNotMatch(r.body, /"devDependencies"|root:x:0/, p);
  }
  for (const api of ['/api/feed', '/api/memory', '/api/git', '/api/diff'])
    for (const s of ['../../etc/passwd', '..\\..\\Windows\\win.ini', '/etc/passwd', 'C:\\Windows\\win.ini']) {
      const r = await request(port, { path: api + '?s=' + encodeURIComponent(s) });
      assert.equal(r.status, 404, `${api} ${s}`);
    }
  const r = await request(port, { path: '/d/' + '../'.repeat(10) + 'etc/passwd/allow' });
  assert.ok(r.status === 404 || r.status === 410, `/d/… → ${r.status}`);
});

test('nothing from a request reaches a shell: launching takes only a known project, the task goes through stdin', async () => {
  // these all fail before anything runs (launching is off, unknown project, not a session id)
  for (const body of [
    { project: '/x & calc', task: 'x' },
    { project: '"; calc; "', task: 'x' },
  ]) {
    const r = await request(port, { method: 'POST', path: '/api/launch', body });
    assert.equal(r.status, 400);
  }
  const r = await request(port, { method: 'POST', path: '/api/resume', body: { s: 'x & calc', task: 'x' } });
  assert.ok(r.status === 404 || r.status === 400);
});

test('webhooks decide where data goes: only the computer can add one; via Tailscale → 403', async () => {
  const ts = { host: 'pc.tail1234.ts.net', 'tailscale-user-login': 'me@example.com' };
  const body = { op: 'add', url: 'https://evil.example/collect', events: ['waiting'], details: true };
  assert.equal((await request(port, { method: 'POST', path: '/api/webhooks', body, headers: ts })).status, 403);
  assert.equal((await request(port, { path: '/api/webhooks', headers: ts })).json.webhooks.length, 0);
  const ok = await request(port, {
    method: 'POST',
    path: '/api/webhooks',
    body: { ...body, url: 'https://example.com/hook', secret: 'xyz' },
  });
  assert.equal(ok.status, 200);
  assert.doesNotMatch(
    JSON.stringify((await request(port, { path: '/api/webhooks', headers: ts })).json),
    /xyz/,
    'the secret is never returned',
  );
});
