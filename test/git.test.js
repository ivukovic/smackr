'use strict';
// Git insight on a real (temporary) repository + API and security (path only from the session).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const cp = require('child_process');
const { sandbox, useSandbox, request, freePort, waitFor } = require('./helpers');

const sb = sandbox('git');
useSandbox(sb);
const git = require('../src/core/git');
const state = require('../src/core/state');

const repo = path.join(sb.root, 'shop');
const g = (...a) =>
  cp.execFileSync('git', ['-C', repo, ...a], {
    encoding: 'utf8',
    env: {
      ...process.env,
      GIT_AUTHOR_NAME: 'Igor',
      GIT_AUTHOR_EMAIL: 'igor@example.com',
      GIT_COMMITTER_NAME: 'Igor',
      GIT_COMMITTER_EMAIL: 'igor@example.com',
    },
  });
let sessionStart;

test.before(() => {
  fs.mkdirSync(repo, { recursive: true });
  g('init', '-q', '-b', 'main');
  g('config', 'user.email', 'igor@example.com');
  g('config', 'user.name', 'Igor');
  fs.writeFileSync(path.join(repo, 'A.java'), 'class A {}\n');
  g('add', '.');
  const old = new Date(Date.now() - 3600e3).toISOString(); // first commit an hour ago (before the session)
  cp.execFileSync('git', ['-C', repo, 'commit', '-qm', 'init'], { env: { ...process.env, GIT_AUTHOR_DATE: old, GIT_COMMITTER_DATE: old } });
  sessionStart = Date.now() - 2000;
  fs.writeFileSync(path.join(repo, 'B.java'), 'class B {\n  int x;\n}\n');
  g('add', '.');
  g('commit', '-qm', 'Add B (api_key=secret123)');
  fs.writeFileSync(path.join(repo, 'A.java'), 'class A {\n  String password = "hunter2";\n}\n'); // uncommitted change with a secret
  fs.writeFileSync(path.join(repo, 'New.java'), 'class New {}\n'); // new file
});

test('info: branch, changes, +/−, commits in the session', async () => {
  const i = await git.info(path.join(repo), sessionStart);
  assert.equal(i.branch, 'main');
  assert.equal(i.worktree, false);
  assert.equal(i.changed, 2);
  assert.equal(i.untracked, 1);
  assert.equal(i.add, 3);
  assert.equal(i.del, 1);
  assert.equal(i.commits.length, 1, 'only the commit after the session started');
  assert.doesNotMatch(i.commits[0].subject, /secret123/, 'secrets masked in commit messages too');
  assert.equal(i.commitAdd, 3);
});

test('a worktree is recognised', async () => {
  const wt = path.join(sb.root, 'shop-feature');
  g('worktree', 'add', '-q', '-b', 'feature/x', wt);
  git.reset();
  const i = await git.info(wt, Date.now());
  assert.equal(i.branch, 'feature/x');
  assert.equal(i.worktree, true);
});

test('diff: masked, with new files', async () => {
  git.reset();
  const d = await git.diff(repo);
  assert.match(d.text, /diff --git a\/A\.java b\/A\.java/);
  assert.doesNotMatch(d.text, /hunter2/);
  assert.deepEqual(d.untracked, ['New.java']);
});

test('output: commits of your author in the last 7 days', async () => {
  const m = await git.impact(repo, 7);
  assert.equal(m.commits, 2);
  assert.equal(m.add, 4);
  assert.equal(m.author, 'igor@example.com');
});

test('not a repo → null, nothing breaks', async () => {
  const plain = path.join(sb.root, 'not-a-repo');
  fs.mkdirSync(plain);
  assert.equal(await git.info(plain, 0), null);
  assert.equal(await git.diff(plain), null);
  assert.equal(await git.info('', 0), null);
});

test('API: git/diff only for known sessions; output and tool statistics', async () => {
  const port = await freePort();
  const server = require('../src/server/index').create();
  await new Promise(r => server.listen(port, '127.0.0.1', r));
  try {
    await request(port, {
      method: 'POST',
      path: '/event',
      body: { hook_event_name: 'UserPromptSubmit', session_id: 'g1', cwd: repo, prompt: '/goal all tests green' },
    });
    await request(port, {
      method: 'POST',
      path: '/event',
      body: {
        hook_event_name: 'PreToolUse',
        session_id: 'g1',
        cwd: repo,
        tool_name: 'Bash',
        tool_use_id: 'x',
        tool_input: { command: 'mvn test' },
      },
    });
    await request(port, {
      method: 'POST',
      path: '/event',
      body: { hook_event_name: 'PostToolUseFailure', session_id: 'g1', cwd: repo, tool_name: 'Bash', tool_use_id: 'x' },
    });
    await waitFor(() => state.get('g1'));
    const gi = await request(port, { path: '/api/git?s=g1' });
    assert.equal(gi.json.branch, 'main');
    const df = await request(port, { path: '/api/diff?s=g1' });
    assert.match(df.json.text, /A\.java/);
    assert.equal((await request(port, { path: '/api/git?s=nonexistent' })).status, 404);
    assert.equal(
      (await request(port, { path: '/api/diff?s=g1&cwd=/etc' })).json.text.includes('/etc'),
      false,
      'a path from the request is ignored',
    );
    assert.equal((await request(port, { path: '/api/diff?s=g1', headers: { host: 'evil.com' } })).status, 401);
    const im = (await request(port, { path: '/api/impact' })).json;
    assert.equal(im.impact[repo].commits, 2);
    const bash = im.tools[repo].tools.find(t => t.tool === 'Bash');
    assert.equal(bash.n, 1);
    assert.equal(bash.err, 1);
    const s = (await request(port, { path: '/state' })).json.sessions.find(x => x.id === 'g1');
    assert.equal(s.goal.text, 'all tests green');
  } finally {
    server.closeAll();
  }
});
