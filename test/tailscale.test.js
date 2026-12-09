'use strict';
// Tailscale setup guide: the state of Tailscale on the computer (with a fake `tailscale` CLI) and the Devices API.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const { sandbox, useSandbox, request, freePort } = require('./helpers');

const sb = sandbox('tailscale');
useSandbox(sb);
const tailscale = require('../src/net/tailscale');
const FAKE = path.join(__dirname, 'fixtures', 'fake-tailscale');
const setFake = state => {
  const old = { PATH: process.env.PATH, FAKE_TS_STATE: process.env.FAKE_TS_STATE };
  process.env.PATH = FAKE + path.delimiter + process.env.PATH;
  process.env.FAKE_TS_STATE = state;
  return () => {
    process.env.PATH = old.PATH;
    if (old.FAKE_TS_STATE === undefined) delete process.env.FAKE_TS_STATE;
    else process.env.FAKE_TS_STATE = old.FAKE_TS_STATE;
  };
};
const withFake = (state, fn) => {
  const restore = setFake(state);
  try {
    return fn();
  } finally {
    restore();
  }
};
const posix = process.platform !== 'win32';

test(
  'setup reports each step: not signed in, HTTPS to approve, ready with the account',
  { skip: !posix && 'fake CLI is a POSIX script' },
  () => {
    assert.equal(withFake('stopped', () => tailscale.setup(4777)).state, 'stopped');
    const ap = withFake('approve', () => tailscale.setup(4777));
    assert.equal(ap.state, 'approve');
    assert.match(ap.approveUrl, /^https:\/\/login\.tailscale\.com\//);
    assert.equal(ap.user, 'igor@example.com');
    const ok = withFake('ok', () => tailscale.setup(4777));
    assert.deepEqual([ok.state, ok.url, ok.user], ['ok', 'https://my-pc.tail1234.ts.net/', 'igor@example.com']);
  },
);

test('Devices API: setup guide data, a QR for the phone app; re-check only on the computer', async () => {
  const port = await freePort();
  const server = require('../src/server/index').create({ tsUsers: '' });
  await new Promise(r => server.listen(port, '127.0.0.1', r));
  try {
    const d = (await request(port, { path: '/api/devices' })).json;
    assert.equal(d.ts.download, 'https://tailscale.com/download');
    assert.match(d.tsAppQr, /^<svg/);
    const ts = { host: 'my-pc.tail1234.ts.net', 'tailscale-user-login': 'igor@example.com' };
    assert.equal((await request(port, { method: 'POST', path: '/api/tailscale/check', headers: ts, body: {} })).status, 403);
    if (posix) {
      const restore = setFake('ok');
      const j = (await request(port, { method: 'POST', path: '/api/tailscale/check', body: {} }).finally(restore)).json;
      assert.equal(j.ts.state, 'ok');
      assert.equal((await request(port, { path: '/api/devices' })).json.tsUrl, 'https://my-pc.tail1234.ts.net');
    }
  } finally {
    server.closeAll();
  }
});
