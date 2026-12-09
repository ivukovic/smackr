'use strict';
// E2E on the built file (dist/smackr.js): the way Claude Code and the user use it.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const cp = require('child_process');
const { sandbox, freePort, request, waitFor, fixture, stop } = require('./helpers');

const DIST = path.join(__dirname, '..', 'dist', 'smackr.js');
const sb = sandbox('cli');
let port;
const env = () => ({ ...process.env, ...sb.env, SMACKR_PORT: String(port) });
const run = (args, input) => cp.spawnSync(process.execPath, [DIST, ...args], { env: env(), input, encoding: 'utf8', timeout: 15000 });
const settings = () => JSON.parse(fs.readFileSync(path.join(sb.env.CLAUDE_CONFIG_DIR, 'settings.json'), 'utf8'));
const hookCmd = () => settings().hooks.Stop.find(g => g.hooks[0].command.includes('--smackr')).hooks[0].command;
// run the hook exactly the way Claude Code would (through a shell)
const fire = e => cp.spawnSync(hookCmd(), { shell: true, env: env(), input: JSON.stringify(e), encoding: 'utf8', timeout: 5000 });

let srv;
test.before(async () => {
  port = await freePort();
});
test.after(() => stop(srv));

test('version / help / unknown command', () => {
  assert.match(run(['version']).stdout, /Smackr \d+\.\d+\.\d+ node/);
  assert.match(run(['help']).stdout, /autostart/);
  const r = run(['nesto']);
  assert.equal(r.status, 1);
});

test('hook while Smackr is not running: quiet, fast, exit 0, error recorded', () => {
  fs.mkdirSync(sb.env.CLAUDE_CONFIG_DIR, { recursive: true });
  const t = Date.now();
  const r = run(['hook'], JSON.stringify({ hook_event_name: 'Stop', session_id: 'x' }));
  assert.equal(r.status, 0);
  assert.equal(r.stdout, '', 'the hook must not write to stdout (Claude Code would interpret it)');
  assert.ok(Date.now() - t < 3000);
  const last = JSON.parse(fs.readFileSync(path.join(sb.env.SMACKR_DATA_DIR, 'hook-last.json'), 'utf8'));
  assert.equal(last.ok, false);
  assert.match(last.err, /not running/);
});

test('hook with invalid input: exit 0', () => {
  assert.equal(run(['hook'], 'this is not json').status, 0);
  assert.equal(run(['hook'], '').status, 0);
});

test('start: writes hooks, listens, receives events from the real hook', async () => {
  fs.writeFileSync(path.join(sb.env.CLAUDE_CONFIG_DIR, 'settings.json'), JSON.stringify({ model: 'opus' }));
  srv = cp.spawn(process.execPath, [DIST, '--no-open', '--no-tailscale'], { env: env(), stdio: ['ignore', 'pipe', 'pipe'] });
  let out = '';
  srv.stdout.on('data', c => (out += c));
  await waitFor(async () => {
    try {
      return (await request(port, { path: '/api/info' })).status === 200;
    } catch {
      return false;
    }
  }, 8000);
  assert.match(out, /Hooks:\s+written/);
  assert.equal(settings().model, 'opus');
  assert.equal((await request(port, { path: '/api/info' })).json.hooks.installed, true);

  for (const e of fixture('session-subagent.jsonl').slice(0, 9)) assert.equal(fire(e).status, 0);
  const sid = fixture('session-subagent.jsonl')[0].session_id;
  const st = (await request(port, { path: '/state' })).json;
  const s = st.sessions.find(x => x.id === sid);
  assert.equal(s.projectName, 'backend');
  assert.equal(s.agents.find(a => a.parent).name, 'test-writer');
  const info = (await request(port, { path: '/api/info' })).json;
  assert.equal(info.hookLast.ok, true);
  assert.ok(info.lastEventAt > 0);
});

test('the hook sends no tool output and no transcript path', async () => {
  fire({
    hook_event_name: 'PostToolUse',
    session_id: 'q',
    cwd: '/w',
    tool_name: 'Read',
    tool_use_id: 'r1',
    transcript_path: '/secret/path.jsonl',
    tool_response: { file: { content: 'SECRET CONTENT' } },
  });
  const d = (await request(port, { path: '/api/debug' })).json;
  const last = d.events[d.events.length - 1].shape;
  assert.equal(last.transcript_path, undefined);
  assert.deepEqual(Object.keys(last.tool_response), ['is_error']);
});

test('minimal mode: prompts and commands do not leave the hook, loops still work', async () => {
  const e = { ...process.env, ...sb.env, SMACKR_PORT: String(port), SMACKR_MINIMAL: '1' };
  const f = x => cp.spawnSync(hookCmd(), { shell: true, env: e, input: JSON.stringify(x), encoding: 'utf8' });
  f({ hook_event_name: 'UserPromptSubmit', session_id: 'm', cwd: '/w/m', prompt: 'TOP SECRET' });
  for (let i = 0; i < 3; i++)
    f({ hook_event_name: 'PreToolUse', session_id: 'm', cwd: '/w/m', tool_name: 'Bash', tool_input: { command: 'cat confidential.txt' } });
  const st = JSON.stringify((await request(port, { path: '/state' })).json);
  assert.doesNotMatch(st, /TOP SECRET|confidential/);
  const s = (await request(port, { path: '/state' })).json.sessions.find(x => x.id === 'm');
  assert.ok(s.agents[0].loop, 'loop detected via the hash');
});

test('status line: start connects it, my old one is shown, and the limits reach Smackr', async () => {
  const st = settings().statusLine;
  assert.match(st.command, /statusline --smackr$/);
  const input = JSON.stringify({
    session_id: 'sl1',
    model: { display_name: 'Opus' },
    rate_limits: { five_hour: { used_percentage: 61, resets_at: Math.floor(Date.now() / 1000) + 7200 } },
  });
  let r = cp.spawnSync(st.command, { shell: true, env: env(), input, encoding: 'utf8', timeout: 5000 });
  assert.equal(r.status, 0);
  assert.match(r.stdout, /◉ Smackr · Opus · 5h 61%/);
  // The status line gives its POST only 400 ms and Claude Code runs it again on the next refresh;
  // on a slow CI runner the first POST can be dropped, so refresh like Claude Code does.
  await waitFor(async () => {
    if ((await request(port, { path: '/api/usage' })).json.limits.five?.pct === 61) return true;
    cp.spawnSync(st.command, { shell: true, env: env(), input, encoding: 'utf8', timeout: 5000 });
    return false;
  }, 10000);
  // with my existing status line: that one is shown
  fs.writeFileSync(
    path.join(sb.env.SMACKR_DATA_DIR, 'statusline-orig.json'),
    JSON.stringify({ type: 'command', command: 'echo MY-STATUS' }),
  );
  r = cp.spawnSync(st.command, { shell: true, env: env(), input, encoding: 'utf8', timeout: 5000 });
  assert.equal(r.stdout.trim(), 'MY-STATUS');
  fs.unlinkSync(path.join(sb.env.SMACKR_DATA_DIR, 'statusline-orig.json'));
});

test('a second start notices Smackr is already running', () => {
  const r = cp.spawnSync(process.execPath, [DIST, '--no-open', '--no-tailscale'], { env: env(), encoding: 'utf8', timeout: 10000 });
  assert.equal(r.status, 0);
  assert.match(r.stdout, /already running/);
});

test('state survives a restart (even a hard kill, as on Windows)', async () => {
  // the state is written shortly after each change, so even a kill without a signal handler keeps it
  const file = path.join(sb.env.SMACKR_DATA_DIR, 'state.json');
  await waitFor(() => fs.existsSync(file) && fs.readFileSync(file, 'utf8').includes('"m"'), 8000);
  await stop(srv);
  srv = cp.spawn(process.execPath, [DIST, '--no-open', '--no-tailscale'], { env: env(), stdio: 'ignore' });
  await waitFor(async () => {
    try {
      return (await request(port, { path: '/state' })).json.sessions.some(s => s.id === 'm');
    } catch {
      return false;
    }
  }, 8000);
});

test('autostart and uninstall', () => {
  assert.match(run(['autostart']).stdout, /turned on/);
  const af =
    process.platform === 'win32'
      ? path.join(sb.env.APPDATA, 'Microsoft', 'Windows', 'Start Menu', 'Programs', 'Startup', 'Smackr.vbs')
      : process.platform === 'darwin'
        ? path.join(sb.root, 'Library', 'LaunchAgents', 'com.smackr.plist')
        : path.join(sb.root, '.config', 'autostart', 'smackr.desktop');
  assert.ok(fs.existsSync(af), af);
  const r = run(['uninstall']);
  assert.equal(r.status, 0);
  assert.ok(!fs.existsSync(af));
  assert.equal(settings().hooks, undefined);
  assert.equal(settings().model, 'opus');
});
