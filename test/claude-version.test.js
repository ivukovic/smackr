'use strict';
// Smackr supports only the current Claude Code: below the minimum it does not write its hooks and says "claude update".
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const cp = require('child_process');
const { sandbox, freePort, request, waitFor, stop } = require('./helpers');

const DIST = path.join(__dirname, '..', 'dist', 'smackr.js');
const MIN = require('../src/hook/claude-version').MIN;

async function run(version) {
  const sb = sandbox('ccver');
  const port = await freePort();
  const env = { ...process.env, ...sb.env, SMACKR_PORT: String(port), FAKE_CLAUDE_VERSION: version };
  let out = '';
  const srv = cp.spawn(process.execPath, [DIST, '--no-open', '--no-tailscale', '--no-statusline'], { env });
  srv.stdout.on('data', c => (out += c));
  srv.stderr.on('data', c => (out += c));
  await waitFor(async () => {
    try {
      return (await request(port, { path: '/api/info' })).status === 200;
    } catch {
      return false;
    }
  }, 8000);
  const settings = () => {
    try {
      return JSON.parse(fs.readFileSync(path.join(sb.env.CLAUDE_CONFIG_DIR, 'settings.json'), 'utf8'));
    } catch {
      return {};
    }
  };
  return { port, srv, settings, out: () => out };
}

test('Claude Code older than the minimum → no hooks, a clear "claude update" message, the ⚙ button refuses too', async () => {
  const r = await run('2.1.200');
  try {
    assert.equal(r.settings().hooks, undefined);
    assert.match(r.out(), /Claude Code 2\.1\.200 is too old — Smackr needs [\d.]+ or newer\.\s+Run `claude update`/);
    assert.doesNotMatch(r.out(), /DeprecationWarning/);
    assert.deepEqual((await request(r.port, { path: '/state' })).json.claudeTooOld, { version: '2.1.200', min: MIN });
    const info = (await request(r.port, { path: '/api/info' })).json;
    assert.equal(info.claudeCode.ok, false);
    const w = await request(r.port, { method: 'POST', path: '/api/hooks', body: { action: 'install' } });
    assert.match(w.json.error, /too old — run claude update/);
    assert.equal(r.settings().hooks, undefined);
  } finally {
    await stop(r.srv);
  }
});

test('the current Claude Code → hooks written, no warning', async () => {
  const r = await run(MIN);
  try {
    await waitFor(() => !!r.settings().hooks);
    assert.ok(r.settings().hooks.StopFailure);
    assert.equal((await request(r.port, { path: '/state' })).json.claudeTooOld, null);
    assert.equal((await request(r.port, { path: '/api/info' })).json.claudeCode.version, MIN);
  } finally {
    await stop(r.srv);
  }
});
