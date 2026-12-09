'use strict';
// Pairing devices (QR / code) and access only for paired devices — through the real server, as via Tailscale Serve.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const cp = require('child_process');
const { sandbox, freePort, request, waitFor, stop } = require('./helpers');
const qr = require('../src/net/qr');

const DIST = path.join(__dirname, '..', 'dist', 'smackr.js');
const sb = sandbox('devices');
let port, srv;
const HOST = 'igor-pc.tail1a2b.ts.net';
const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148';
// a request as it arrives through Tailscale Serve (local tailscaled, verified identity)
const ts = (p, { method = 'GET', body, cookie, accept, user = 'igor@example.com' } = {}) =>
  request(port, {
    method,
    path: p,
    body,
    headers: {
      host: HOST,
      'tailscale-user-login': user,
      'x-forwarded-proto': 'https',
      'x-forwarded-for': '100.101.102.103',
      'user-agent': IPHONE,
      ...(cookie ? { cookie } : {}),
      ...(accept ? { accept } : {}),
    },
  });
const local = (p, body) => request(port, { method: body ? 'POST' : 'GET', path: p, body });
const devCookie = r => {
  const c = [].concat(r.headers['set-cookie'] || []).find(x => x.startsWith('radar_dev='));
  return c ? c.split(';')[0] : null;
};

test.before(async () => {
  port = await freePort();
  srv = cp.spawn(process.execPath, [DIST, '--no-open', '--no-tailscale', '--no-statusline'], {
    env: { ...process.env, ...sb.env, SMACKR_PORT: String(port) },
    stdio: 'ignore',
  });
  await waitFor(async () => {
    try {
      return (await request(port, { path: '/api/info' })).status === 200;
    } catch {
      return false;
    }
  }, 8000);
});
test.after(() => stop(srv));

test('QR encoder: correct size and version for a typical link', () => {
  const q = qr.encode('https://' + HOST + '/pair#K7QM-X2PD');
  assert.equal(q.version, 4);
  assert.equal(q.size, 33);
  assert.match(qr.svg('x'), /^<svg[^>]+viewBox="0 0 29 29"/);
  assert.throws(() => qr.encode('x'.repeat(300)), /too long/);
});

let cookie, code;
test('before the first pairing: Tailscale is enough; strangers without Tailscale have no access', async () => {
  assert.equal((await ts('/state')).status, 200);
  assert.equal((await request(port, { path: '/state', headers: { host: HOST } })).status, 401, 'without a Tailscale identity');
  const d = (await local('/api/devices')).json;
  assert.deepEqual([d.requirePairing, d.local, d.devices.length], [false, true, 0]);
  assert.equal(d.tsUrl, 'https://' + HOST);
});

test('code from the computer: one-time, the QR leads to /pair, a wrong code does not pass', async () => {
  const r = (await local('/api/devices/code', {})).json;
  assert.match(r.code, /^[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}$/);
  assert.equal(r.url, `https://${HOST}/pair#${r.code}`);
  assert.match(r.svg, /^<svg/);
  code = r.code;
  assert.equal((await ts('/api/pair', { method: 'POST', body: { code: 'AAAA-AAAA' } })).status, 400);
  const p = await ts('/api/pair', { method: 'POST', body: { code: code.toLowerCase(), name: 'My iPhone' } });
  assert.equal(p.json.ok, true);
  assert.equal(p.json.device.platform, 'iPhone');
  const sc = [].concat(p.headers['set-cookie'])[0];
  assert.match(sc, /HttpOnly/);
  assert.match(sc, /Secure/);
  assert.match(sc, /SameSite=Lax/);
  assert.match(sc, /Max-Age=31536000/);
  cookie = devCookie(p);
  assert.equal((await ts('/api/pair', { method: 'POST', body: { code } })).status, 400, 'only once');
});

test('after pairing: an unpaired device sees only the pairing page', async () => {
  const s = await ts('/state');
  assert.equal(s.status, 401);
  assert.equal(s.json.pair, true);
  const page = await ts('/', { accept: 'text/html' });
  assert.equal(page.status, 200);
  assert.match(page.body, /Pair this device/);
  assert.equal((await ts('/icon-192.png')).status, 200);
  assert.equal((await ts('/api/rules')).status, 401);
  assert.equal((await ts('/api/launch', { method: 'POST', body: {} })).status, 401);
  assert.equal((await local('/state')).status, 200, 'the computer itself always can');
});

test('paired device: access, sees itself, cannot turn pairing off, can add a new device', async () => {
  assert.equal((await ts('/state', { cookie })).status, 200);
  const d = (await ts('/api/devices', { cookie })).json;
  assert.equal(d.devices.length, 1);
  assert.deepEqual(
    [d.devices[0].name, d.devices[0].me, d.devices[0].tsUser, d.devices[0].lastIp, d.local],
    ['My iPhone', true, 'igor@example.com', '100.101.102.103', false],
  );
  assert.equal(d.requirePairing, true);
  assert.equal((await ts('/api/devices/require', { method: 'POST', cookie, body: { on: false } })).status, 403);
  assert.equal((await ts('/api/devices/code', { method: 'POST', cookie, body: {} })).json.ok, true);
  assert.equal((await ts('/api/devices/code', { method: 'POST', body: {} })).status, 401, 'an unpaired device cannot');
  // a cookie with the wrong Tailscale user still requires Tailscale
  assert.equal((await request(port, { path: '/state', headers: { host: HOST, cookie } })).status, 401);
});

test('revoke: the device loses access immediately', async () => {
  const id = (await local('/api/devices')).json.devices[0].id;
  assert.equal((await local('/api/devices/rename', { id, name: 'Old iPhone' })).json.ok, true);
  assert.equal((await local('/api/devices/revoke', { id })).json.ok, true);
  assert.equal((await ts('/state', { cookie })).status, 401);
  assert.equal((await local('/api/devices/revoke', { id })).status, 404);
});

test('the computer can turn required pairing off', async () => {
  assert.equal((await local('/api/devices/require', { on: false })).json.requirePairing, false);
  assert.equal((await ts('/state')).status, 200);
  await local('/api/devices/require', { on: true });
  assert.equal((await ts('/state')).status, 401);
});

test('guessing the code: blocked after 20 misses', async () => {
  for (let i = 0; i < 20; i++) await ts('/api/pair', { method: 'POST', body: { code: 'ZZZZ-ZZZ' + 'ABCDEFGHJKLMNPQRSTUV'[i] } });
  assert.equal((await ts('/api/pair', { method: 'POST', body: { code: 'ZZZZ-ZZZZ' } })).status, 429);
  assert.equal((await local('/state')).status, 200, 'the block does not affect the computer itself');
});
