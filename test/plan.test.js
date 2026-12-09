'use strict';
// Part 3 — Claude's plan (ExitPlanMode) with a comment, the todo list, CLAUDE.md.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const cp = require('child_process');
const { sandbox, freePort, request, waitFor, stop, cleanup } = require('./helpers');

const DIST = path.join(__dirname, '..', 'dist', 'smackr.js');
const sb = sandbox('plan');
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
const PROJ = fs.mkdtempSync(path.join(os.tmpdir(), 'radar-proj-'));
fs.mkdirSync(path.join(PROJ, '.git'));
fs.mkdirSync(path.join(PROJ, 'api'));
const ev = (name, sid, extra = {}) => ({ hook_event_name: name, session_id: sid, cwd: PROJ, permission_mode: 'plan', ...extra });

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
test.after(async () => {
  await stop(srv);
  cleanup(PROJ);
});

const PLAN =
  '# Plan: password reset\n\n1. Endpoint POST /reset\n- token in the database (15 min)\n- email with a link\n\nKey: API_KEY=sk-ant-abcdefghijklmnopqrstuvwxyz123456';

test('plan: shown in Smackr (without secrets), sent back with a comment → Claude gets the comment', async () => {
  await post('/api/approve', { enabled: true, waitSec: 60 });
  await fire(ev('UserPromptSubmit', 'p1', { prompt: 'add a password reset' }));
  const hook = fire(ev('PermissionRequest', 'p1', { tool_name: 'ExitPlanMode', tool_input: { plan: PLAN } }));
  let a;
  await waitFor(async () => {
    const s = await sess('p1');
    a = s && s.agents[0];
    return !!(a && a.req);
  });
  assert.match(a.plan, /# Plan: password reset/);
  assert.doesNotMatch(a.plan, /sk-ant-abcdef/);
  assert.match(a.waitMsg, /plan/);
  const f = (await request(port, { path: '/api/feed?s=p1' })).json.feed.find(x => x.kind === 'ask');
  assert.match(f.plan, /POST \/reset/);
  assert.equal(
    (await post('/api/decide', { id: a.req, behavior: 'deny', message: 'Make the token valid for 30 min and add rate limiting.' })).json.ok,
    true,
  );
  const d = JSON.parse((await hook).out).hookSpecificOutput.decision;
  assert.equal(d.behavior, 'deny');
  assert.match(d.message, /sent the plan back.*\n.*30 min and add rate limiting/s);
  assert.equal(d.interrupt, false);
});

test('plan approved → allow; a plain denial with a comment also goes to Claude', async () => {
  const hook = fire(ev('PermissionRequest', 'p1', { tool_name: 'ExitPlanMode', tool_input: { plan: PLAN + '\n- rate limit' } }));
  let a;
  await waitFor(async () => {
    const s = await sess('p1');
    a = s && s.agents[0];
    return !!(a && a.req && a.plan);
  });
  await post('/api/decide', { id: a.req, behavior: 'allow' });
  assert.equal(JSON.parse((await hook).out).hookSpecificOutput.decision.behavior, 'allow');
  const h2 = fire(ev('PermissionRequest', 'p1', { tool_name: 'Bash', tool_input: { command: 'npm i left-pad' } }));
  await waitFor(async () => {
    const s = await sess('p1');
    a = s && s.agents[0];
    return !!(a && a.req && !a.plan);
  });
  await post('/api/decide', { id: a.req, behavior: 'deny', message: 'no new packages' });
  assert.match(JSON.parse((await h2).out).hookSpecificOutput.decision.message, /User comment:\nno new packages/);
  await post('/api/approve', { enabled: false });
});

test('todo list: TodoWrite', async () => {
  await fire(
    ev('PreToolUse', 't1', {
      tool_name: 'TodoWrite',
      tool_input: {
        todos: [
          { content: 'Write the model', status: 'completed', activeForm: 'Writing the model' },
          { content: 'Add endpoint', status: 'in_progress', activeForm: 'Adding endpoint' },
          { content: 'Tests', status: 'pending', activeForm: 'Writing tests' },
        ],
      },
    }),
  );
  const s = await sess('t1');
  assert.deepEqual(
    s.todos.map(x => x.status),
    ['completed', 'in_progress', 'pending'],
  );
  assert.equal(s.todos[1].active, 'Adding endpoint');
});

test('todo list: TaskCreate (id from the response) and TaskUpdate', async () => {
  for (const [i, subj] of [
    [1, 'Model'],
    [2, 'Endpoint'],
  ]) {
    await fire(ev('PreToolUse', 't2', { tool_name: 'TaskCreate', tool_use_id: 'u' + i, tool_input: { subject: subj, description: 'x' } }));
    await fire(
      ev('PostToolUse', 't2', {
        tool_name: 'TaskCreate',
        tool_use_id: 'u' + i,
        tool_input: { subject: subj },
        tool_response: 'Task #' + (10 + i) + ' created successfully: ' + subj,
      }),
    );
  }
  await fire(ev('PreToolUse', 't2', { tool_name: 'TaskUpdate', tool_input: { taskId: '11', status: 'completed' } }));
  await fire(
    ev('PreToolUse', 't2', {
      tool_name: 'TaskUpdate',
      tool_input: { taskId: '12', status: 'in_progress', activeForm: 'Working on the endpoint' },
    }),
  );
  let s = await sess('t2');
  assert.deepEqual(
    s.todos.map(x => [x.id, x.text, x.status]),
    [
      ['T11', 'Model', 'completed'],
      ['T12', 'Endpoint', 'in_progress'],
    ],
  );
  await fire(ev('PreToolUse', 't2', { tool_name: 'TaskUpdate', tool_input: { taskId: '11', status: 'deleted' } }));
  s = await sess('t2');
  assert.equal(s.todos.length, 1);
});

test('CLAUDE.md: global, project and subfolder; secrets hidden; unknown session 404', async () => {
  fs.writeFileSync(path.join(sb.env.CLAUDE_CONFIG_DIR, 'CLAUDE.md'), '# Global\nAnswer in English.');
  fs.writeFileSync(path.join(PROJ, 'CLAUDE.md'), '# Project\nUse Java 21.\nDB_PASSWORD=secret123456');
  fs.writeFileSync(path.join(PROJ, 'api', 'CLAUDE.md'), '# API\nREST, no GraphQL.');
  await fire({ hook_event_name: 'UserPromptSubmit', session_id: 'm1', cwd: path.join(PROJ, 'api'), prompt: 'x' });
  const r = (await request(port, { path: '/api/memory?s=m1' })).json;
  const labels = r.files.map(f => f.label);
  assert.ok(labels.includes('Global (~/.claude)'));
  assert.ok(labels.includes('Project'));
  assert.ok(labels.includes('api/'));
  const pj = r.files.find(f => f.label === 'Project');
  assert.match(pj.text, /Java 21/);
  assert.doesNotMatch(pj.text, /secret123456/);
  assert.equal((await request(port, { path: '/api/memory?s=none' })).status, 404);
});
