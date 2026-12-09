'use strict';
// smackr doctor and smackr --demo
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const cp = require('child_process');
const { sandbox, freePort, request, waitFor, stop } = require('./helpers');

const DIST = path.join(__dirname, '..', 'dist', 'smackr.js');

test('doctor: lists the checks, says what to fix, exit code 1 when Smackr is not running', async () => {
  const sb = sandbox('doctor');
  const port = await freePort();
  const r = cp.spawnSync(process.execPath, [DIST, 'doctor'], {
    env: { ...process.env, ...sb.env, SMACKR_PORT: String(port) },
    encoding: 'utf8',
    timeout: 20000,
  });
  assert.equal(r.status, 1);
  assert.match(r.stdout, /✓ Claude Code 2\.1\.\d+/);
  assert.match(r.stdout, /✗ Hooks are not written/);
  assert.match(r.stdout, /✗ Smackr is not running on port \d+\n\s+→ start it/);
  assert.match(r.stdout, /problem\(s\) found/);
});

test('demo: sample sessions on a throwaway folder; never writes hooks or touches the given folders', async () => {
  const sb = sandbox('demo');
  const port = await freePort();
  const env = { ...process.env, ...sb.env, SMACKR_PORT: String(port) };
  const srv = cp.spawn(process.execPath, [DIST, '--demo', '--no-open'], { env, stdio: 'ignore' });
  try {
    await waitFor(async () => {
      try {
        return (await request(port, { path: '/api/info' })).status === 200;
      } catch {
        return false;
      }
    }, 10000);
    const info = (await request(port, { path: '/api/info' })).json;
    assert.notEqual(info.dataDir, sb.env.SMACKR_DATA_DIR, 'its own data folder');
    assert.equal(info.hooks.installed, false);
    const st = (await request(port, { path: '/state' })).json;
    assert.ok(st.sessions.length >= 5);
    const ask = st.sessions.flatMap(s => s.agents).find(a => a.reqKind === 'ask');
    assert.ok(ask, 'a question for the wizard');
    assert.ok(
      st.sessions.some(s => s.conflicts.length),
      'a conflict',
    );
    assert.ok(
      st.sessions.some(s => s.agents.some(a => a.status === 'error')),
      'an API error',
    );
    assert.ok(!fs.existsSync(path.join(sb.env.CLAUDE_CONFIG_DIR, 'settings.json')), 'the given Claude folder is untouched');
    assert.ok(
      !fs.existsSync(sb.env.SMACKR_DATA_DIR) || !fs.readdirSync(sb.env.SMACKR_DATA_DIR).length,
      'the given data folder is untouched',
    );
  } finally {
    await stop(srv);
  }
});
