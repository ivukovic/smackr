'use strict';
// Push notifications against a fake ntfy server.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const http = require('http');
const { sandbox, useSandbox, freePort, sleep, waitFor } = require('./helpers');

const sb = sandbox('push');
useSandbox(sb);
const C = require('../src/config');
const state = require('../src/core/state');
const push = require('../src/notify/ntfy');

let ntfyPort,
  ntfy,
  got = [];
test.before(async () => {
  ntfyPort = await freePort();
  ntfy = http.createServer((q, r) => {
    let b = '';
    q.on('data', c => (b += c));
    q.on('end', () => {
      got.push({ body: JSON.parse(b), auth: q.headers.authorization });
      r.end('{}');
    });
  });
  await new Promise(r => ntfy.listen(ntfyPort, '127.0.0.1', r));
});
test.after(() => {
  ntfy.close();
  push.stop();
});
test.beforeEach(() => {
  state.reset();
  push.stop();
  got = [];
  fs.mkdirSync(C.DATA_DIR, { recursive: true });
  fs.writeFileSync(
    C.NOTIFY_FILE,
    '﻿' + JSON.stringify({ enabled: true, server: `http://127.0.0.1:${ntfyPort}`, topic: 'radar-test', token: 'tk', delaySec: 0.3 }),
  );
  push.start();
});
const ev = (sid, e, x = {}) => state.handle({ session_id: sid, cwd: '/w/shop', hook_event_name: e, ...x });

test('waiting for you → push after the delay, without the prompt content', async () => {
  ev('a', 'UserPromptSubmit', { prompt: 'SECRET PROMPT' });
  ev('a', 'PermissionRequest', { tool_name: 'Bash', tool_input: { command: 'deploy' } });
  await waitFor(() => got.length === 1);
  assert.equal(got[0].body.topic, 'radar-test');
  assert.match(got[0].body.title, /shop: waiting for you/);
  assert.equal(got[0].auth, 'Bearer tk');
  assert.equal(got[0].body.actions[0].url, 'https://claude.ai/code', 'the Reply in Claude button');
  assert.doesNotMatch(JSON.stringify(got[0].body), /SECRET|deploy/);
});

test('answered on the computer before the delay → the phone stays quiet', async () => {
  push.update({ delaySec: 0.3 });
  ev('b', 'PermissionRequest', { tool_name: 'Bash', tool_input: { command: 'ls' } });
  ev('b', 'PreToolUse', { tool_name: 'Bash', tool_input: { command: 'ls' } });
  await sleep(600);
  assert.equal(got.length, 0);
});

test('loop → right away; done → after the delay; the same notification at most once a minute', async () => {
  for (let i = 0; i < 6; i++) ev('c', 'PreToolUse', { tool_name: 'Read', tool_input: { file_path: 'X' } });
  await waitFor(() => got.length === 1);
  assert.match(got[0].body.title, /loop/);
  ev('c', 'Stop');
  await waitFor(() => got.length === 2);
  assert.match(got[1].body.title, /done/);
  ev('c', 'UserPromptSubmit', { prompt: 'opet' });
  ev('c', 'Stop');
  await sleep(600);
  assert.equal(got.length, 2, 'cooldown');
});

test('details on → the message contains the (masked) content', async () => {
  push.update({ details: true });
  ev('d', 'PermissionRequest', { tool_name: 'Bash', tool_input: { command: 'deploy --token abcdef123' } });
  await waitFor(() => got.length === 1);
  assert.match(got[0].body.message, /deploy/);
  assert.doesNotMatch(got[0].body.message, /abcdef123/);
});

test('off → nothing; the test notification reports an error', async () => {
  push.update({ enabled: false });
  ev('e', 'PermissionRequest', { tool_name: 'Bash' });
  await sleep(500);
  assert.equal(got.length, 0);
  assert.equal((await push.test()).ok, false);
  push.update({ enabled: true });
  assert.equal((await push.test()).ok, true);
});

test('ntfy is down → the error is logged, Smackr keeps working', async () => {
  push.update({ server: 'http://127.0.0.1:1' });
  ev('f', 'PermissionRequest', { tool_name: 'Bash' });
  await sleep(700);
  const r = await push.test();
  assert.equal(r.ok, false);
  assert.ok(state.get('f'));
});

test('API error → alert right away, without the error details unless "details" is on', async () => {
  ev('e', 'UserPromptSubmit', { prompt: 'x' });
  ev('e', 'StopFailure', { error: 'server_error', error_details: 'upstream 529 SECRETDETAIL' });
  await waitFor(() => got.length === 1);
  assert.match(got[0].body.title, /shop: API error/);
  assert.equal(got[0].body.message, 'Claude stopped because of an API error.');
  assert.doesNotMatch(JSON.stringify(got[0].body), /SECRETDETAIL/);
  push.update({ details: true });
  ev('f', 'StopFailure', { error: 'server_error', error_details: 'upstream 529' });
  await waitFor(() => got.length === 2);
  assert.match(got[1].body.message, /API error server_error — upstream 529/);
});

test('at the computer: waiting/done pushes are held back, loops still go out; away mode overrides', async () => {
  const presence = require('../src/notify/presence');
  push.update({ delaySec: 0 });
  presence.seen();
  ev('g', 'PermissionRequest', { tool_name: 'Bash', tool_input: { command: 'ls' } });
  for (let i = 0; i < 6; i++) ev('h', 'PreToolUse', { tool_name: 'Read', tool_input: { file_path: 'Y' } });
  await waitFor(() => got.length === 1);
  await sleep(300);
  assert.equal(got.length, 1);
  assert.match(got[0].body.title, /loop/);
  require('../src/control/approve').update({ away: true });
  ev('i', 'PermissionRequest', { tool_name: 'Bash', tool_input: { command: 'ls' } });
  await waitFor(() => got.length === 2);
  require('../src/control/approve').update({ away: false });
  presence.reset();
});
