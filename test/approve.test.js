'use strict';
// Allow / Deny from Smackr — through the real hook, the way Claude Code runs it.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const cp = require('child_process');
const { sandbox, freePort, request, waitFor, sleep, stop } = require('./helpers');

const DIST = path.join(__dirname, '..', 'dist', 'smackr.js');
const sb = sandbox('approve');
let port, srv;
const env = () => ({ ...process.env, ...sb.env, SMACKR_PORT: String(port) });
const hookCmd = () =>
  JSON.parse(fs.readFileSync(path.join(sb.env.CLAUDE_CONFIG_DIR, 'settings.json'), 'utf8')).hooks.PermissionRequest[0].hooks[0];
// run the hook in the background (like Claude Code) and return a promise with its output
function fireAsync(e) {
  return new Promise(res => {
    const p = cp.spawn(hookCmd().command, { shell: true, env: env() });
    let out = '';
    p.stdout.on('data', c => (out += c));
    p.on('close', code => res({ code, out: out.trim() }));
    p.stdin.end(JSON.stringify(e));
  });
}
const PR = (sid, cmd) => ({
  hook_event_name: 'PermissionRequest',
  session_id: sid,
  cwd: '/w/shop',
  tool_name: 'Bash',
  tool_input: { command: cmd },
  permission_mode: 'default',
});
const waitingReq = async sid => {
  let r = null;
  await waitFor(async () => {
    const s = (await request(port, { path: '/state' })).json.sessions.find(x => x.id === sid);
    r = s && s.agents[0].req;
    return !!r;
  });
  return r;
};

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

test('hooks that can wait for a decision have a long timeout, the others a short one', () => {
  assert.equal(hookCmd().timeout, 1800);
  const s = JSON.parse(fs.readFileSync(path.join(sb.env.CLAUDE_CONFIG_DIR, 'settings.json'), 'utf8'));
  assert.equal(s.hooks.PreToolUse[0].hooks[0].timeout, 1800);
  assert.equal(s.hooks.Stop[0].hooks[0].timeout, 1800);
  assert.equal(s.hooks.PostToolUse[0].hooks[0].timeout, 5);
});

test('off (default): the hook finishes at once without output — Claude asks in the terminal', async () => {
  const t = Date.now();
  const r = await fireAsync(PR('off', 'ls'));
  assert.equal(r.code, 0);
  assert.equal(r.out, '');
  assert.ok(Date.now() - t < 3000);
  const s = (await request(port, { path: '/state' })).json.sessions.find(x => x.id === 'off');
  assert.equal(s.agents[0].req, null);
});

test('Allow from Smackr → the hook returns allow to Claude Code', async () => {
  await request(port, { method: 'POST', path: '/api/approve', body: { enabled: true, waitSec: 60 } });
  const hook = fireAsync(PR('a1', 'git push origin main'));
  const req = await waitingReq('a1');
  const d = await request(port, { method: 'POST', path: '/api/decide', body: { id: req, behavior: 'allow' } });
  assert.equal(d.json.ok, true);
  const r = await hook;
  assert.equal(r.code, 0);
  assert.deepEqual(JSON.parse(r.out), { hookSpecificOutput: { hookEventName: 'PermissionRequest', decision: { behavior: 'allow' } } });
  const f = (await request(port, { path: '/api/feed?s=a1' })).json.feed;
  assert.equal(f.find(x => x.kind === 'decision').behavior, 'allow');
  assert.equal(
    (await request(port, { method: 'POST', path: '/api/decide', body: { id: req, behavior: 'deny' } })).status,
    409,
    'cannot be decided twice',
  );
});

test('Deny from Smackr → deny with a message for Claude', async () => {
  const hook = fireAsync(PR('a2', 'npm publish --tag next'));
  const req = await waitingReq('a2');
  const res = await request(port, { method: 'POST', path: '/api/decide', body: { id: req, behavior: 'deny' } });
  assert.equal(res.json.ok, true);
  const out = JSON.parse((await hook).out);
  assert.equal(out.hookSpecificOutput.decision.behavior, 'deny');
  assert.match(out.hookSpecificOutput.decision.message, /Denied from Smackr/);
  assert.equal(out.hookSpecificOutput.decision.interrupt, false);
  assert.equal(
    (await request(port, { method: 'POST', path: '/d/nonexistentTokenXYZ123/deny' })).status,
    410,
    'a wrong token does not work',
  );
});

test('no decision in time → the hook finishes without output, Claude asks normally', async () => {
  await request(port, { method: 'POST', path: '/api/approve', body: { waitSec: 10 } });
  const t = Date.now();
  const r = await fireAsync(PR('a3', 'npm publish'));
  assert.equal(r.code, 0);
  assert.equal(r.out, '');
  assert.ok(Date.now() - t >= 9000 && Date.now() - t < 20000, String(Date.now() - t));
});

test('decision: only locally or with authorization; waiting for a decision only for the hook on this computer', async () => {
  assert.equal(
    (await request(port, { method: 'POST', path: '/api/decide', headers: { host: 'evil.com' }, body: { id: 'x', behavior: 'allow' } }))
      .status,
    401,
  );
  assert.equal(
    (
      await request(port, {
        method: 'POST',
        path: '/api/decide',
        headers: { origin: 'http://evil.com' },
        body: { id: 'x', behavior: 'allow' },
      })
    ).status,
    403,
  );
  assert.equal((await request(port, { path: '/api/decision?id=x&wait=10', headers: { host: 'evil.com' } })).status, 403);
  assert.equal(
    (await request(port, { method: 'POST', path: '/api/approve', headers: { host: 'evil.com' }, body: { enabled: true } })).status,
    401,
  );
  await request(port, { method: 'POST', path: '/api/approve', body: { enabled: false } });
  void sleep;
});
