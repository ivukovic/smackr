'use strict';
// Part 2 — protection (risky commands, loop guard, budget) and the task queue, through the real hook.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const cp = require('child_process');
const { sandbox, freePort, request, waitFor, stop } = require('./helpers');

const DIST = path.join(__dirname, '..', 'dist', 'smackr.js');
const sb = sandbox('guard');
let port, srv;
const env = () => ({ ...process.env, ...sb.env, SMACKR_PORT: String(port) });
const cmdFor = ev =>
  JSON.parse(fs.readFileSync(path.join(sb.env.CLAUDE_CONFIG_DIR, 'settings.json'), 'utf8')).hooks[ev][0].hooks[0].command;
function fire(e) {
  return new Promise(res => {
    const p = cp.spawn(cmdFor(e.hook_event_name), { shell: true, env: env() });
    let out = '';
    p.stdout.on('data', c => (out += c));
    p.on('close', code => res({ code, out: out.trim() }));
    p.stdin.end(JSON.stringify(e));
  });
}
const post = (p, body) => request(port, { method: 'POST', path: p, body });
const sess = async sid => (await request(port, { path: '/state' })).json.sessions.find(x => x.id === sid);
const feedOf = async sid => (await request(port, { path: '/api/feed?s=' + sid })).json.feed;
const ev = (name, sid, extra = {}) => ({ hook_event_name: name, session_id: sid, cwd: '/w/bank', permission_mode: 'default', ...extra });
const bash = (sid, command) => ev('PreToolUse', sid, { tool_name: 'Bash', tool_input: { command } });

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

test('risky permission: flagged, no “Always allow”, a rule cannot be saved even with it', async () => {
  await post('/api/approve', { enabled: true, waitSec: 60 });
  const hook = fire(ev('PermissionRequest', 'k1', { tool_name: 'Bash', tool_input: { command: 'git push --force origin main' } }));
  let a;
  await waitFor(async () => {
    const s = await sess('k1');
    a = s && s.agents[0];
    return !!(a && a.req);
  });
  assert.equal(a.risky, true);
  assert.match(a.waitMsg, /^⚠ RISKY/);
  assert.equal((await feedOf('k1')).find(x => x.kind === 'ask').risky, true);
  const sg = (await request(port, { path: '/api/rules/suggest?req=' + a.req })).json;
  assert.equal(sg.danger, true);
  assert.equal((await post('/api/rules', { tool: 'Bash', pattern: 'git push', allowReq: a.req })).status, 400);
  assert.equal((await request(port, { path: '/api/rules' })).json.rules.length, 0);
  await post('/api/decide', { id: a.req, behavior: 'deny' });
  await hook;
  await post('/api/approve', { enabled: false });
});

test('loop guard off: repetition is only shown', async () => {
  for (let i = 0; i < 4; i++) assert.equal((await fire(bash('l0', 'mvn test'))).out, '');
});

test('loop guard: the 3rd identical step is blocked with a message, the 6th stops Claude', async () => {
  await post('/api/approve', { loopGuard: true });
  await fire(ev('UserPromptSubmit', 'l1', { prompt: 'fix the build' }));
  assert.equal((await fire(bash('l1', 'mvn -q compile'))).out, '');
  assert.equal((await fire(bash('l1', 'mvn -q compile'))).out, '');
  const n3 = JSON.parse((await fire(bash('l1', 'mvn -q compile'))).out).hookSpecificOutput;
  assert.equal(n3.permissionDecision, 'deny');
  assert.match(n3.permissionDecisionReason, /call #3.*change approach/s);
  assert.equal((await fire(bash('l1', 'mvn -q package'))).out, '', 'a different step passes');
  JSON.parse((await fire(bash('l1', 'mvn -q compile'))).out); // 4.
  JSON.parse((await fire(bash('l1', 'mvn -q compile'))).out); // 5.
  const st = JSON.parse((await fire(bash('l1', 'mvn -q compile'))).out); // 6.
  assert.equal(st.continue, false);
  assert.match(st.stopReason, /keeps repeating/);
  const s = await sess('l1');
  assert.equal(s.agents[0].status, 'idle');
  const f = await feedOf('l1');
  assert.ok(f.filter(x => x.kind === 'loop' && /Loop guard: blocked/.test(x.text)).length >= 1);
  assert.ok(f.find(x => /stopped/.test(x.text || '')));
  // new prompt: a clean start
  await fire(ev('UserPromptSubmit', 'l1', { prompt: 'try something else' }));
  assert.equal((await fire(bash('l1', 'gradle build'))).out, '');
  await post('/api/approve', { loopGuard: false });
});

test('5 h budget: when the limit crosses the threshold, Claude stops — once per window', async () => {
  await post('/api/approve', { budgetFivePct: 90 });
  const status = pct =>
    request(port, {
      method: 'POST',
      path: '/status',
      body: { session_id: 'b1', rate_limits: { five_hour: { used_percentage: pct, resets_at: 1893456000 } } },
    });
  await status(70);
  assert.equal((await fire(bash('b1', 'ls'))).out, '');
  await status(92);
  const o = JSON.parse((await fire(bash('b1', 'ls -la'))).out);
  assert.equal(o.continue, false);
  assert.match(o.stopReason, /the 5-hour limit is at 92/);
  assert.match((await feedOf('b1')).find(x => x.kind === 'loop').text, /💸/);
  assert.equal((await fire(bash('b1', 'pwd'))).out, '', 'only once for the same window');
  await post('/api/approve', { budgetFivePct: 0 });
});

test('session budget: tokens from the transcript, the next threshold is double', async () => {
  const dir = path.join(sb.env.CLAUDE_CONFIG_DIR, 'projects', '-w-bank');
  fs.mkdirSync(dir, { recursive: true });
  const line = (i, n) =>
    JSON.stringify({
      type: 'assistant',
      sessionId: 'b2',
      cwd: '/w/bank',
      requestId: 'r' + i,
      timestamp: new Date().toISOString(),
      message: { id: 'm' + i, model: 'claude-opus-5-5', usage: { input_tokens: n, output_tokens: 0 } },
    });
  fs.writeFileSync(path.join(dir, 'b2.jsonl'), line(1, 600000) + '\n');
  await post('/api/approve', { budgetTokens: 500000 });
  await new Promise(r => setTimeout(r, 16000)); // usage reads at most every 15 s
  const o = JSON.parse((await fire(bash('b2', 'ls'))).out);
  assert.equal(o.continue, false);
  assert.match(o.stopReason, /0\.6 M tokens \(budget 0\.5 M\)/);
  assert.equal((await fire(bash('b2', 'ls -a'))).out, '', 'do 1 M tokena slobodno');
  await post('/api/approve', { budgetTokens: 0 });
});

test('task queue: when Claude finishes, it takes the next one right away (no waiting), in order', async () => {
  await fire(ev('UserPromptSubmit', 'q1', { prompt: 'add login' }));
  assert.equal((await post('/api/queue', { s: 'q1', op: 'add', text: 'write tests' })).json.ok, true);
  await post('/api/queue', { s: 'q1', op: 'add', text: 'update README' });
  assert.equal((await post('/api/queue', { s: 'q1', op: 'add', text: '  ' })).status, 400);
  assert.equal((await post('/api/queue', { s: 'none', op: 'add', text: 'x' })).status, 404);
  assert.deepEqual(
    (await sess('q1')).queue.map(x => x.text),
    ['write tests', 'update README'],
  );
  const t = Date.now();
  const o = JSON.parse((await fire(ev('Stop', 'q1', { last_assistant_message: 'Login is done.' }))).out).hookSpecificOutput;
  assert.ok(Date.now() - t < 3000);
  assert.equal(o.hookEventName, 'Stop');
  assert.match(o.additionalContext, /write tests/);
  let s = await sess('q1');
  assert.equal(s.agents[0].status, 'working');
  assert.deepEqual(
    s.queue.map(x => x.text),
    ['update README'],
  );
  assert.ok((await feedOf('q1')).find(x => x.kind === 'prompt' && /write tests {1,2}· from the queue/.test(x.text)));
  assert.match(JSON.parse((await fire(ev('Stop', 'q1', { stop_hook_active: true }))).out).hookSpecificOutput.additionalContext, /README/);
  assert.equal((await fire(ev('Stop', 'q1'))).out, '', 'queue empty → stops normally');
  s = await sess('q1');
  assert.equal(s.queue, undefined);
  assert.equal(s.agents[0].status, 'idle');
});

test('queue: reorder and delete; after ⏹ the queue does not start', async () => {
  await fire(ev('UserPromptSubmit', 'q2', { prompt: 'x' }));
  const a = (await post('/api/queue', { s: 'q2', op: 'add', text: 'A' })).json.queue[0];
  const b = (await post('/api/queue', { s: 'q2', op: 'add', text: 'B' })).json.queue[1];
  await post('/api/queue', { s: 'q2', op: 'up', id: b.id });
  assert.deepEqual(
    (await sess('q2')).queue.map(x => x.text),
    ['B', 'A'],
  );
  await post('/api/queue', { s: 'q2', op: 'delete', id: a.id });
  await post('/api/stop', { s: 'q2' });
  JSON.parse((await fire(bash('q2', 'ls'))).out);
  assert.equal((await fire(ev('Stop', 'q2'))).out, '', 'stopped → does not continue from the queue');
  assert.deepEqual(
    (await sess('q2')).queue.map(x => x.text),
    ['B'],
  );
});

test('queue + away mode: adding while Claude waits for the next task sends it right away', async () => {
  await post('/api/approve', { away: true, awaySec: 60 });
  await fire(ev('UserPromptSubmit', 'q3', { prompt: 'x' }));
  const hook = fire(ev('Stop', 'q3'));
  await waitFor(async () => {
    const s = await sess('q3');
    return s && s.agents[0].reqKind === 'next';
  });
  const r = await post('/api/queue', { s: 'q3', op: 'add', text: 'deploy to staging' });
  assert.equal(r.json.sent, true);
  assert.match(JSON.parse((await hook).out).hookSpecificOutput.additionalContext, /deploy to staging/);
  await post('/api/approve', { away: false });
});
