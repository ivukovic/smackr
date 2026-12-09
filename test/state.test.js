'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { sandbox, useSandbox, fixture } = require('./helpers');

const sb = sandbox('state');
useSandbox(sb);
const C = require('../src/config');
const state = require('../src/core/state');

let T = 1_000_000;
C.clock.now = () => T;
const SID = 's1';
const ev = (e, extra = {}) => state.handle({ session_id: SID, cwd: '/w/p', hook_event_name: e, ...extra });
const agent = (id = 'main', sid = SID) =>
  state
    .snapshot()
    .sessions.find(s => s.id === sid)
    .agents.find(a => a.id === id);

test.beforeEach(() => {
  state.reset();
  T = 1_000_000;
});

test('prompt → working, the tool is visible, Stop → idle', () => {
  ev('UserPromptSubmit', { prompt: 'Add login' });
  assert.equal(agent().status, 'working');
  assert.equal(state.snapshot().sessions[0].title, 'Add login');
  ev('PreToolUse', { tool_name: 'Bash', tool_use_id: 't1', tool_input: { command: 'mvn test' } });
  assert.equal(agent().tool, 'Bash');
  assert.equal(agent().detail, 'mvn test');
  ev('PostToolUse', { tool_name: 'Bash', tool_use_id: 't1', tool_response: { stdout: 'ok' } });
  assert.equal(agent().tool, null);
  assert.equal(agent().history[0].state, 'ok');
  ev('Stop');
  assert.equal(agent().status, 'idle');
});

test('permission → waiting for you with a message; the next tool clears waiting', () => {
  ev('UserPromptSubmit', { prompt: 'x' });
  ev('PermissionRequest', { tool_name: 'Bash', tool_input: { command: 'npm run build' } });
  assert.equal(agent().status, 'waiting');
  assert.match(agent().waitMsg, /asks for permission: Bash npm run build/);
  ev('PreToolUse', { tool_name: 'Bash', tool_input: { command: 'npm run build' } });
  assert.equal(agent().status, 'working');
  assert.equal(agent().waitMsg, '');
});

test('Notification idle_prompt is not "waiting for you" (only idle), the others are', () => {
  ev('Notification', { notification_type: 'idle_prompt', message: 'waiting' });
  assert.equal(agent().status, 'idle');
  ev('Notification', { notification_type: 'permission_prompt', message: 'Claude needs your permission to use Bash' });
  assert.equal(agent().status, 'waiting');
});

test('loop: the same call 3× → warning and a "loop" event (once)', () => {
  let loops = 0;
  state.on('loop', () => loops++);
  for (let i = 0; i < 4; i++) ev('PreToolUse', { tool_name: 'Read', tool_input: { file_path: 'A.java' } });
  assert.equal(agent().loop.kind, 'repeat');
  assert.equal(loops, 1);
});

test('loop: ping-pong A,B,A,B,A,B', () => {
  for (let i = 0; i < 3; i++) {
    ev('PreToolUse', { tool_name: 'Edit', tool_input: { file_path: 'A' } });
    ev('PreToolUse', { tool_name: 'Bash', tool_input: { command: 'make' } });
  }
  // 3× the same is already caught by "repeat"; check clean ping-pong detection
  assert.deepEqual(state.detectLoop(['a', 'b', 'a', 'b', 'a', 'b'], 99), { kind: 'pingpong', count: 3 });
  assert.equal(state.detectLoop(['a', 'b', 'c', 'd'], 3), null);
});

test('loop: 3 consecutive errors', () => {
  for (let i = 0; i < 3; i++) {
    ev('PreToolUse', { tool_name: 'Bash', tool_use_id: 'e' + i, tool_input: { command: 'build ' + i } });
    ev('PostToolUseFailure', { tool_name: 'Bash', tool_use_id: 'e' + i });
  }
  assert.equal(agent().loop.kind, 'errors');
  assert.equal(agent().history.filter(h => h.state === 'err').length, 3);
});

test('normal work (different calls) is not a loop', () => {
  for (let i = 0; i < 12; i++) ev('PreToolUse', { tool_name: 'Read', tool_input: { file_path: 'F' + i } });
  assert.equal(agent().loop, null);
});

test('no signal after STALE_MS, but not while a subagent is working', () => {
  ev('UserPromptSubmit', { prompt: 'x' });
  T += C.STALE_MS + 1;
  assert.equal(agent().status, 'stuck');
  ev('PreToolUse', { tool_name: 'Task', tool_use_id: 'tk', tool_input: { subagent_type: 'r' } });
  T += C.STALE_MS + 1;
  ev('PreToolUse', { agent_id: 'ag', agent_type: 'r', tool_name: 'Read', tool_input: { file_path: 'x' } });
  assert.equal(agent().status, 'working', 'the parent waits for its busy subagent');
});

test('real flow with a subagent (fixture): tree, tool attribution, statuses', () => {
  const evs = fixture('session-subagent.jsonl');
  const sid = evs[0].session_id;
  const upTo = n => {
    state.reset();
    for (const e of evs.slice(0, n)) state.handle(e);
    return state.snapshot().sessions.find(s => s.id === sid);
  };

  let s = upTo(7); // Task + SubagentStart + Write in the subagent
  const sub = s.agents.find(a => a.parent === 'main');
  assert.equal(sub.name, 'test-writer');
  assert.equal(sub.tool, 'Write');
  assert.equal(s.agents.find(a => a.id === 'main').tool, 'Task');
  assert.equal(s.agents.length, 2, 'SubagentStart se spoji s Task agentom, ne pravi duplikat');

  s = upTo(8); // the subagent asks for permission
  assert.equal(s.agents.find(a => a.parent).status, 'waiting');

  s = upTo(11); // SubagentStop
  assert.equal(s.agents.find(a => a.parent).status, 'done');

  s = upTo(14); // Stop + idle_prompt
  assert.equal(s.agents.find(a => a.id === 'main').status, 'idle');
  assert.equal(s.title, 'Add tests for OrderService and fix the build');

  s = upTo(15); // SessionEnd
  assert.equal(s.ended, true);
});

test('secrets are masked on display, and the raw input is not stored', () => {
  ev('PreToolUse', { tool_name: 'Bash', tool_input: { command: 'curl -H "Authorization: Bearer abcdefghijklmnop" x' } });
  assert.doesNotMatch(agent().detail, /abcdefghijklmnop/);
  state.save(true);
  const disk = fs.readFileSync(C.STATE_FILE, 'utf8');
  assert.doesNotMatch(disk, /abcdefghijklmnop/);
});

test('saving and loading state (atomic)', () => {
  ev('UserPromptSubmit', { prompt: 'trajno' });
  state.save(true);
  assert.ok(!fs.existsSync(C.STATE_FILE + '.tmp'));
  state.reset();
  state.load();
  assert.equal(state.get(SID).title, 'trajno');
});

test('a damaged state.json does not break startup', () => {
  fs.writeFileSync(C.STATE_FILE, '{not json');
  state.reset();
  assert.doesNotThrow(() => state.load());
  assert.equal(state.snapshot().sessions.length, 0);
});

test('an unknown or invalid event breaks nothing', () => {
  assert.equal(state.handle(null), false);
  assert.equal(state.handle({}), false);
  assert.equal(state.handle({ hook_event_name: 42 }), false);
  assert.equal(state.handle({ hook_event_name: 'NekiNoviEvent2027', session_id: 'z' }), true);
  assert.equal(state.handle({ hook_event_name: 'PreToolUse' }), true); // no session_id
});

test('project = git root', () => {
  const repo = path.join(sb.root, 'repo');
  fs.mkdirSync(path.join(repo, '.git'), { recursive: true });
  fs.mkdirSync(path.join(repo, 'a', 'b'), { recursive: true });
  assert.equal(state.projectRoot(path.join(repo, 'a', 'b')), repo);
  assert.equal(state.baseName('C:\\Users\\igor\\shop\\'), 'shop');
});

test('diagnostics keep the shape, not the content', () => {
  ev('PreToolUse', { tool_name: 'Bash', tool_use_id: 'toolu_x', tool_input: { command: 'cat /etc/secret-file' } });
  const d = JSON.stringify(state.debugEvents());
  assert.match(d, /"tool_name":"Bash"/);
  assert.match(d, /"hook_event_name":"PreToolUse"/);
  assert.doesNotMatch(d, /secret-file/);
  assert.doesNotMatch(d, /\/w\/p/);
});

test('limit on the number of sessions', () => {
  for (let i = 0; i < C.MAX_SESSIONS + 20; i++) {
    T++;
    state.handle({ session_id: 'x' + i, hook_event_name: 'SessionStart' });
  }
  assert.equal(state.snapshot().sessions.length, C.MAX_SESSIONS);
});

test('conversation (feed): prompt, tools with status, question without duplicates, done', () => {
  ev('UserPromptSubmit', { prompt: 'Fix the build' });
  ev('PreToolUse', { tool_name: 'Bash', tool_use_id: 'b1', tool_input: { command: 'mvn test' } });
  T += 2100;
  ev('PostToolUse', { tool_name: 'Bash', tool_use_id: 'b1', tool_response: {} });
  ev('PermissionRequest', { tool_name: 'Bash', tool_input: { command: 'git push' } });
  ev('Notification', { notification_type: 'permission_prompt', message: 'Claude needs your permission to use Bash' });
  ev('Stop');
  const f = state.sessionFeed(SID).feed;
  assert.deepEqual(
    f.map(x => x.kind),
    ['prompt', 'tool', 'ask', 'done'],
  );
  assert.equal(f[0].agent, 'you');
  assert.equal(f[1].state, 'ok');
  assert.equal(f[1].dur, 2100);
  assert.match(f[2].text, /git push/);
  assert.deepEqual(
    f.map(x => x.n),
    [1, 2, 3, 4],
  );
  assert.equal(state.snapshot().sessions[0].seq, 4);
  assert.match(state.snapshot().sessions[0].last, /Done/);
  assert.deepEqual(
    state.sessionFeed(SID, 3).feed.map(x => x.n),
    [4],
  );
});

test('feed: subagent start/end and loop; old sessions without a feed load', () => {
  ev('PreToolUse', { tool_name: 'Task', tool_use_id: 'tk', tool_input: { subagent_type: 'reviewer', description: 'Review the PR' } });
  state.handle({ session_id: SID, hook_event_name: 'SubagentStart', agent_id: 'ag', agent_type: 'reviewer' });
  state.handle({ session_id: SID, hook_event_name: 'SubagentStop', agent_id: 'ag' });
  for (let i = 0; i < 3; i++) ev('PreToolUse', { tool_name: 'Read', tool_input: { file_path: 'X' } });
  const kinds = state.sessionFeed(SID).feed.map(x => x.kind);
  assert.ok(kinds.includes('sub-start') && kinds.includes('sub-done') && kinds.includes('loop'), kinds.join());
  fs.writeFileSync(
    C.STATE_FILE,
    JSON.stringify([{ id: 'old', agents: { main: { id: 'main', name: 'main agent', status: 'idle', history: [], sigs: [] } }, lastAt: T }]),
  );
  state.reset();
  state.load();
  assert.deepEqual(state.sessionFeed('old').feed, []);
  assert.equal(state.sessionFeed('nepostojeca'), null);
});

test('/goal and /loop: the session goal and loop', () => {
  ev('UserPromptSubmit', { prompt: '/goal all tests pass and the build is green' });
  assert.equal(state.snapshot().sessions[0].goal.text, 'all tests pass and the build is green');
  ev('UserPromptSubmit', { prompt: 'an ordinary prompt' });
  assert.ok(state.snapshot().sessions[0].goal, 'the goal stays until it is removed');
  ev('UserPromptSubmit', { prompt: '/goal clear' });
  assert.equal(state.snapshot().sessions[0].goal, null);
  ev('UserPromptSubmit', { prompt: '/loop 5m check CI on my PR' });
  assert.equal(state.snapshot().sessions[0].looping.text, '5m check CI on my PR');
  ev('SessionEnd', { reason: 'exit' });
  assert.equal(state.snapshot().sessions[0].looping, null);
});

test('tool statistics: calls, errors, average duration, persistent', () => {
  for (let i = 0; i < 4; i++) {
    ev('PreToolUse', { tool_name: 'Bash', tool_use_id: 'b' + i, tool_input: { command: 'make ' + i } });
    T += 1000 * (i + 1);
    ev(i < 2 ? 'PostToolUseFailure' : 'PostToolUse', { tool_name: 'Bash', tool_use_id: 'b' + i, tool_response: {} });
  }
  ev('PreToolUse', { tool_name: 'Read', tool_use_id: 'r', tool_input: { file_path: 'X' } });
  const st = state.toolStats(7)['/w/p'];
  const bash = st.tools.find(x => x.tool === 'Bash');
  assert.equal(bash.n, 4);
  assert.equal(bash.err, 2);
  assert.equal(bash.errRate, 0.5);
  assert.equal(bash.avgMs, 2500);
  assert.equal(st.calls, 5);
  state.save(true);
  state.reset();
  state.load();
  assert.equal(state.toolStats(7)['/w/p'].tools.find(x => x.tool === 'Bash').n, 4);
});

test('StopFailure: the agent shows an API error, the conversation gets the error, an alert goes out', () => {
  const alerts = [];
  state.on('alert', (s, a, kind, text) => alerts.push({ kind, text }));
  ev('UserPromptSubmit', { prompt: 'Refactor' });
  ev('StopFailure', { error: 'rate_limit', error_details: '429 Too Many Requests key=sk-ant-abcdefghijklmnopqrstuvwxyz123456' });
  assert.equal(agent().status, 'error');
  assert.match(agent().detail, /API error: rate_limit/);
  const f = state.sessionFeed(SID).feed.find(x => x.kind === 'error');
  assert.match(f.text, /Claude stopped: API error rate_limit — 429 Too Many Requests/);
  assert.doesNotMatch(f.text, /sk-ant-abcdef/, 'error details are redacted');
  assert.deepEqual(
    alerts.map(x => x.kind),
    ['apierror'],
  );
  ev('UserPromptSubmit', { prompt: 'try again' });
  assert.equal(agent().status, 'working', 'the next prompt clears the error');
});

test('PermissionDenied (auto mode): the call fails, counts as an error, shows the reason; alert only when away', () => {
  const alerts = [];
  state.on('alert', (s, a, kind) => alerts.push(kind));
  ev('UserPromptSubmit', { prompt: 'clean up' });
  const call = { tool_name: 'Bash', tool_use_id: 'b1', tool_input: { command: 'rm -rf /tmp/build' } };
  ev('PreToolUse', call);
  ev('PermissionDenied', { ...call, permission_mode: 'auto', reason: '[Irreversible Local Destruction]' });
  const f = state.sessionFeed(SID).feed;
  assert.equal(f.find(x => x.kind === 'tool').state, 'err');
  assert.match(f.find(x => x.kind === 'error').text, /Auto mode blocked: Bash rm -rf \/tmp\/build — \[Irreversible Local Destruction\]/);
  assert.match(agent().detail, /blocked by auto mode: Bash/);
  assert.deepEqual(alerts, [], 'at the computer: no alert');
  require('../src/control/approve').update({ away: true });
  ev('PreToolUse', { ...call, tool_use_id: 'b2' });
  ev('PermissionDenied', { ...call, tool_use_id: 'b2', reason: '[Irreversible Local Destruction]' });
  require('../src/control/approve').update({ away: false });
  assert.deepEqual(alerts, ['denied']);
});

test('permission mode: the last one seen is kept (not every event carries it); unknown values are ignored', () => {
  ev('UserPromptSubmit', { prompt: 'x', permission_mode: 'acceptEdits' });
  assert.equal(state.snapshot().sessions[0].mode, 'acceptEdits');
  ev('Notification', { message: 'hi' });
  assert.equal(state.snapshot().sessions[0].mode, 'acceptEdits');
  ev('PreToolUse', { tool_name: 'Read', tool_input: {}, permission_mode: 'bypassPermissions' });
  assert.equal(state.snapshot().sessions[0].mode, 'bypassPermissions');
  ev('PreToolUse', { tool_name: 'Read', tool_input: {}, permission_mode: '<script>' });
  assert.equal(state.snapshot().sessions[0].mode, 'bypassPermissions');
});

test('waiting time: waitSince is set when waiting starts and kept while it waits', () => {
  ev('UserPromptSubmit', { prompt: 'x' });
  T += 1000;
  ev('PermissionRequest', { tool_name: 'Bash', tool_input: { command: 'ls' } });
  const since = agent().waitSince;
  assert.equal(since, T);
  T += 60e3;
  ev('Notification', { message: 'Claude needs your permission' });
  assert.equal(agent().waitSince, since, 'a duplicate notification does not restart the clock');
  ev('PreToolUse', { tool_name: 'Bash', tool_input: { command: 'ls' } });
  assert.equal(agent().waitSince, null);
});

test('conflict: two live sessions in the same checkout are flagged once; another folder and ended sessions are not', () => {
  const on = (sid, cwd) => state.handle({ session_id: sid, cwd, hook_event_name: 'UserPromptSubmit', prompt: sid });
  on('c1', '/w/shop');
  on('c2', '/w/shop');
  on('c3', '/w/other');
  const snap = id => state.snapshot().sessions.find(s => s.id === id);
  assert.deepEqual(
    snap('c1').conflicts.map(x => x.id),
    ['c2'],
  );
  assert.deepEqual(
    snap('c2').conflicts.map(x => x.id),
    ['c1'],
  );
  assert.deepEqual(snap('c3').conflicts, []);
  const notes = id => state.sessionFeed(id).feed.filter(x => x.kind === 'error' && /same checkout/.test(x.text)).length;
  on('c2', '/w/shop');
  assert.equal(notes('c1'), 1);
  assert.equal(notes('c2'), 1, 'one note per conflict, not per event');
  state.handle({ session_id: 'c2', cwd: '/w/shop', hook_event_name: 'SessionEnd', reason: 'exit' });
  assert.deepEqual(snap('c1').conflicts, []);
});

test('context alert: crossing the threshold upwards alerts once until it drops below again', () => {
  const alerts = [];
  state.on('alert', (s, a, kind) => alerts.push(kind));
  ev('UserPromptSubmit', { prompt: 'x' });
  for (const pct of [79, 81, 83, 40, 81]) state.contextLevel(SID, pct, 80);
  assert.deepEqual(alerts, ['ctx', 'ctx']);
  assert.equal(state.sessionFeed(SID).feed.filter(x => /Context at 8\d%/.test(x.text)).length, 2);
  state.contextLevel(SID, 99, 0);
  assert.equal(alerts.length, 2, 'threshold 0 = off');
});
