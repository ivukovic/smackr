'use strict';
// Outgoing webhooks against a fake receiver: URL rules, event and project filters, minimal content, templates, secret.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const http = require('http');
const { sandbox, useSandbox, freePort, waitFor } = require('./helpers');

const sb = sandbox('webhooks');
useSandbox(sb);
const C = require('../src/config');
const state = require('../src/core/state');
const wh = require('../src/notify/webhooks');

let port, srv, got;
test.before(async () => {
  port = await freePort();
  srv = http.createServer((q, r) => {
    let b = '';
    q.on('data', c => (b += c));
    q.on('end', () => {
      got.push({ path: q.url, type: q.headers['content-type'], secret: q.headers['x-smackr-secret'], body: b });
      r.writeHead(
        q.url === '/fail' ? 500 : q.url === '/redirect' ? 302 : 200,
        q.url === '/redirect' ? { location: 'https://evil.example/' } : {},
      );
      r.end();
    });
  });
  await new Promise(r => srv.listen(port, '127.0.0.1', r));
});
test.after(() => srv.close());
test.beforeEach(() => {
  got = [];
  state.reset();
  for (const w of wh.list()) wh.remove(w.id);
  wh.start();
});
const ev = (sid, e, x = {}) => state.handle({ session_id: sid, cwd: '/w/shop', hook_event_name: e, ...x });
const url = p => `http://127.0.0.1:${port}${p}`;

test('URL rules: https anywhere, http only to this computer, no credentials, at least one event', () => {
  assert.throws(() => wh.add({ url: 'http://example.com/x', events: ['done'] }), /https/);
  assert.throws(() => wh.add({ url: 'file:///etc/passwd', events: ['done'] }), /https/);
  assert.throws(() => wh.add({ url: 'https://user:pw@example.com/', events: ['done'] }), /password/);
  assert.throws(() => wh.add({ url: 'https://example.com/', events: [] }), /event/);
  assert.ok(wh.add({ url: 'https://hooks.slack.com/services/T/B/X', events: ['done', 'nonsense'] }).events.length === 1);
  assert.ok(wh.add({ url: url('/ok'), events: ['done'] }));
});

test('minimal content by default; secret header; the secret is never returned; file is 0600', async () => {
  wh.add({ url: url('/ok'), events: ['waiting'], secret: 's3cret' });
  ev('a', 'UserPromptSubmit', { prompt: 'SECRET PROMPT' });
  ev('a', 'PermissionRequest', { tool_name: 'Bash', tool_input: { command: 'deploy prod' } });
  await waitFor(() => got.length === 1);
  const b = JSON.parse(got[0].body);
  assert.equal(b.event, 'waiting');
  assert.equal(b.project, 'shop');
  assert.equal(b.text, 'The agent is waiting for your answer or permission.');
  assert.doesNotMatch(got[0].body, /SECRET|deploy/);
  assert.equal(got[0].secret, 's3cret');
  assert.equal(wh.publicList()[0].secret, undefined);
  assert.equal(wh.publicList()[0].hasSecret, true);
  if (process.platform !== 'win32') assert.equal(fs.statSync(path.join(C.DATA_DIR, 'webhooks.json')).mode & 0o777, 0o600);
});

test('event and project filters; details on; a template with placeholders stays valid JSON', async () => {
  wh.add({ url: url('/done'), events: ['done'], project: '/w/other' });
  wh.add({ url: url('/tpl'), events: ['alert'], details: true, template: '{"text": "{title} — {text}", "x": "{nope}"}' });
  ev('b', 'UserPromptSubmit', { prompt: 'x' });
  ev('b', 'Stop');
  ev('b', 'StopFailure', { error: 'rate_limit', error_details: '429 "quoted"' });
  await waitFor(() => got.length === 1);
  await new Promise(r => setTimeout(r, 200));
  assert.equal(got.length, 1, 'the done webhook is for another project');
  assert.equal(got[0].path, '/tpl');
  assert.equal(got[0].type, 'application/json');
  const b = JSON.parse(got[0].body);
  assert.match(b.text, /shop: API error — Claude stopped: API error rate_limit — 429 "quoted"/);
  assert.equal(b.x, '{nope}', 'unknown placeholders stay as they are');
});

test('failures: one retry, no redirects followed, the error is kept for ⚙', async () => {
  const w = wh.add({ url: url('/fail'), events: ['done'] });
  const r = wh.add({ url: url('/redirect'), events: ['done'] });
  ev('c', 'UserPromptSubmit', { prompt: 'x' });
  ev('c', 'Stop');
  await waitFor(() => got.filter(x => x.path === '/fail').length === 2, 6000);
  await waitFor(() => (wh.publicList().find(x => x.id === w.id).last || {}).ok === false, 6000);
  assert.match(wh.publicList().find(x => x.id === w.id).last.error, /HTTP 500/);
  await waitFor(() => (wh.publicList().find(x => x.id === r.id).last || {}).ok === false, 6000);
  assert.equal(got.filter(x => x.path !== '/fail' && x.path !== '/redirect').length, 0, 'the redirect was not followed');
});
