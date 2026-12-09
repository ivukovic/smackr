'use strict';
// Part 4 — a new session from Smackr: the real Smackr + a fake `claude -p` that fires real hooks.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const cp = require('child_process');
const { sandbox, freePort, request, waitFor, stop, cleanup } = require('./helpers');

const DIST = path.join(__dirname, '..', 'dist', 'smackr.js');
let FAKE = path.join(__dirname, 'fixtures', 'fake-claude');
const sb = sandbox('launch');
const OUT = fs.mkdtempSync(path.join(os.tmpdir(), 'radar-fake-'));
const BASE = fs.mkdtempSync(path.join(os.tmpdir(), 'radar-lp-'));
const PROJ = path.join(BASE, 'shop');
let port, srv;
const env = () => ({ ...process.env, ...sb.env, SMACKR_PORT: String(port), SMACKR_CLAUDE: FAKE, FAKE_CLAUDE_DIR: OUT });
const post = (p, body) => request(port, { method: 'POST', path: p, body });
const sess = async sid => (await request(port, { path: '/state' })).json.sessions.find(x => x.id === sid);
const notes = sid => {
  try {
    return fs
      .readFileSync(path.join(OUT, sid + '.jsonl'), 'utf8')
      .trim()
      .split('\n')
      .map(l => JSON.parse(l));
  } catch {
    return [];
  }
};
const g = (...a) =>
  cp
    .execFileSync('git', a, {
      cwd: PROJ,
      encoding: 'utf8',
      env: { ...process.env, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t' },
    })
    .trim();
async function fireHook(e) {
  const cmd = JSON.parse(fs.readFileSync(path.join(sb.env.CLAUDE_CONFIG_DIR, 'settings.json'), 'utf8')).hooks[e.hook_event_name][0].hooks[0]
    .command;
  return new Promise(res => {
    const p = cp.spawn(cmd, { shell: true, env: env() });
    p.on('close', res);
    p.stdin.end(JSON.stringify(e));
  });
}

test.before(async () => {
  if (process.platform === 'win32') {
    // Windows: like npm's claude.cmd (goes through a shell)
    const cmd = path.join(OUT, 'claude.cmd');
    fs.writeFileSync(cmd, '@"' + process.execPath + '" "' + FAKE + '" %*\r\n');
    FAKE = cmd;
  }
  fs.mkdirSync(PROJ);
  g('init', '-q', '-b', 'main');
  fs.writeFileSync(path.join(PROJ, 'README.md'), '# shop\n');
  g('add', '.');
  g('commit', '-qm', 'init');
  port = await freePort();
  srv = cp.spawn(process.execPath, [DIST, '--no-open', '--no-tailscale', '--no-statusline'], { env: env(), stdio: 'ignore' });
  await waitFor(async () => {
    try {
      return (await request(port, { path: '/api/info' })).status === 200;
    } catch {
      return false;
    }
  }, 8000);
  await fireHook({ hook_event_name: 'UserPromptSubmit', session_id: 'known', cwd: PROJ, prompt: 'x' }); // Smackr learns the project
});
test.after(async () => {
  await stop(srv);
  cleanup(OUT);
  cleanup(BASE);
});

test('off by default; an unknown project is rejected', async () => {
  assert.equal((await request(port, { path: '/api/info' })).json.launch.enabled, false);
  assert.match((await post('/api/launch', { project: PROJ, task: 'x' })).json.error, /is off/);
  await post('/api/launch/cfg', { enabled: true });
  assert.equal((await post('/api/launch', { project: '/etc', task: 'x' })).json.error, 'unknown project');
  assert.equal((await post('/api/launch', { project: PROJ, task: '   ' })).status, 400);
  assert.equal((await post('/api/launch', { project: PROJ, task: 'x', mode: 'yolo' })).status, 400);
});

let sid;
test('launch: task via stdin, fixed arguments; reading is free, a command waits for your approval', async () => {
  const r = (await post('/api/launch', { project: PROJ, task: 'Fix the tests; rm -rf / && echo "$(whoami)"', mode: 'ask' })).json;
  assert.equal(r.ok, true);
  sid = r.sid;
  assert.match(sid, /^[0-9a-f-]{36}$/);
  let a;
  await waitFor(async () => {
    const s = await sess(sid);
    a = s && s.agents[0];
    return !!(a && a.req && a.reqKind === 'perm');
  }, 10000);
  const n = notes(sid);
  assert.deepEqual(n[0].args, ['-p', '--permission-mode', 'default', '--session-id', sid]);
  assert.equal(n[0].stdin, 'Fix the tests; rm -rf / && echo "$(whoami)"', 'task untouched, only via stdin');
  assert.equal(fs.realpathSync(n[0].cwd), fs.realpathSync(PROJ));
  assert.equal(n[1].read, '', 'reading without asking');
  assert.match(a.waitMsg, /npm test/);
  const s = await sess(sid);
  assert.equal(s.launched.running, true);
  assert.equal(s.project, PROJ);
  await post('/api/decide', { id: a.req, behavior: 'allow' });
  await waitFor(async () => notes(sid).some(x => x.bash !== undefined), 8000);
  const o = JSON.parse(notes(sid).find(x => x.bash !== undefined).bash).hookSpecificOutput;
  assert.deepEqual([o.hookEventName, o.permissionDecision], ['PreToolUse', 'allow']);
});

test('when it finishes, it waits for the next task; “Finish” → process done', async () => {
  let a;
  await waitFor(async () => {
    const s = await sess(sid);
    a = s && s.agents[0];
    return !!(a && a.reqKind === 'next');
  }, 8000);
  await post('/api/decide', { id: a.req, behavior: 'done' });
  await waitFor(async () => {
    const s = await sess(sid);
    return s.launched && s.launched.running === false;
  }, 8000);
  assert.equal(notes(sid).find(x => x.stop !== undefined).stop, '');
  assert.ok((await request(port, { path: '/api/feed?s=' + sid })).json.feed.find(x => /process exited/.test(x.text || '')));
});

test('continue the conversation: a message starts `claude -p --resume`', async () => {
  const r = (await post('/api/queue', { s: sid, op: 'add', text: 'Now add CI.' })).json;
  assert.equal(r.sent, true);
  await waitFor(() => notes(sid).filter(x => x.args).length === 2, 8000);
  const n = notes(sid).filter(x => x.args)[1];
  assert.deepEqual(n.args, ['-p', '--permission-mode', 'default', '--resume', sid]);
  assert.equal(n.stdin, 'Now add CI.');
  let a;
  await waitFor(async () => {
    const s = await sess(sid);
    a = s && s.agents[0];
    return !!(a && a.reqKind === 'perm');
  }, 8000);
  await post('/api/decide', { id: a.req, behavior: 'deny', message: 'no npm test' });
  await waitFor(() => notes(sid).filter(x => x.bash !== undefined).length === 2, 8000);
  assert.match(JSON.parse(notes(sid).filter(x => x.bash !== undefined)[1].bash).hookSpecificOutput.permissionDecisionReason, /no npm test/);
  await waitFor(async () => {
    const s = await sess(sid);
    a = s && s.agents[0];
    return !!(a && a.reqKind === 'next');
  }, 8000);
  await post('/api/decide', { id: a.req, behavior: 'done' });
});

test('resume any session: a terminal session continues as `claude -p --resume <id>`; checks the id, the folder and busy', async () => {
  const tsid = '0d2b6c3e-1f4a-4c8e-9b7a-5e6f7a8b9c0d';
  await fireHook({ hook_event_name: 'UserPromptSubmit', session_id: tsid, cwd: PROJ, prompt: 'from the terminal' });
  assert.equal((await post('/api/resume', { s: tsid, task: 'more' })).status, 400, 'still working');
  await fireHook({ hook_event_name: 'SessionEnd', session_id: tsid, cwd: PROJ, reason: 'exit' });
  assert.equal((await post('/api/resume', { s: 'nope', task: 'x' })).status, 404);
  assert.equal((await post('/api/resume', { s: tsid, task: '  ' })).status, 400);
  const r = await post('/api/resume', { s: tsid, task: 'spavaj', mode: 'edits' });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  await waitFor(() => notes(tsid).some(x => x.args), 8000);
  const n = notes(tsid).find(x => x.args);
  assert.deepEqual(n.args, ['-p', '--permission-mode', 'acceptEdits', '--resume', tsid]);
  assert.equal(n.stdin, 'spavaj');
  await post('/api/stop', { s: tsid });
  await waitFor(async () => !(await sess(tsid)).launched.running, 8000);
  // a session id that is not a UUID never reaches a command
  await fireHook({ hook_event_name: 'SessionEnd', session_id: 'x; calc', cwd: PROJ, reason: 'exit' });
  assert.match((await post('/api/resume', { s: 'x; calc', task: 'go' })).json.error, /not a Claude Code session id/);
});

test('shell characters in the task never reach the command line (Windows: through claude.cmd and cmd.exe)', async () => {
  const task = 'spavaj & calc | whoami > x.txt "quoted" %PATH% ^& $(id) `id`; rm -rf /';
  const r = (await post('/api/launch', { project: PROJ, task, mode: 'ask' })).json;
  assert.equal(r.ok, true, JSON.stringify(r));
  await waitFor(() => notes(r.sid).some(x => x.args), 8000);
  const n = notes(r.sid).find(x => x.args);
  assert.deepEqual(n.args, ['-p', '--permission-mode', 'default', '--session-id', r.sid]);
  assert.equal(n.stdin, task, 'the task arrives byte for byte through stdin');
  assert.ok(!fs.existsSync(path.join(PROJ, 'x.txt')), 'no shell ran the task');
  await waitFor(async () => !!(await sess(r.sid)), 8000);
  await post('/api/stop', { s: r.sid });
  await waitFor(async () => !(await sess(r.sid)).launched.running, 8000);
});

test('an “Always allow” rule also applies to launched sessions; “may edit” mode; worktree', async () => {
  await post('/api/rules', { tool: 'Bash', pattern: 'npm test', project: PROJ });
  const r = (await post('/api/launch', { project: PROJ, task: 'Add login page', mode: 'edits', worktree: true })).json;
  assert.equal(r.ok, true);
  assert.match(r.branch, /^smackr\/add-login-page-[0-9a-f]{4}$/);
  // compare real paths: on Windows git prints C:/… with forward slashes, Node gives C:\…
  const real = p => fs.realpathSync.native(p).replace(/\\/g, '/').toLowerCase();
  const listed = g('worktree', 'list', '--porcelain')
    .split('\n')
    .filter(l => l.startsWith('worktree '))
    .map(l => real(l.slice(9).trim()));
  assert.ok(listed.includes(real(r.cwd)), 'the worktree is registered in git');
  await waitFor(() => notes(r.sid).some(x => x.bash !== undefined), 10000);
  const n = notes(r.sid);
  assert.deepEqual(n[0].args.slice(0, 3), ['-p', '--permission-mode', 'acceptEdits']);
  assert.equal(fs.realpathSync(n[0].cwd), fs.realpathSync(r.cwd));
  assert.equal(JSON.parse(n.find(x => x.bash !== undefined).bash).hookSpecificOutput.permissionDecision, 'allow', 'rule right away');
  const s = await sess(r.sid);
  assert.equal(s.project, PROJ, 'the worktree is under the same project');
  assert.equal(s.launched.branch, r.branch);
  let a;
  await waitFor(async () => {
    const x = await sess(r.sid);
    a = x && x.agents[0];
    return !!(a && a.reqKind === 'next');
  }, 8000);
  await post('/api/decide', { id: a.req, behavior: 'done' });
});

test('⏹ kills a process launched from Smackr', async () => {
  const r = (await post('/api/launch', { project: PROJ, task: 'spavaj', mode: 'plan' })).json;
  await waitFor(async () => {
    const s = await sess(r.sid);
    return s && s.launched && s.launched.running && s.agents[0].toolCount > 0;
  }, 10000);
  assert.equal((await post('/api/stop', { s: r.sid })).json.ok, true);
  await waitFor(async () => {
    const s = await sess(r.sid);
    return s.launched.running === false;
  }, 8000);
});
