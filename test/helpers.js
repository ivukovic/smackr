'use strict';
// Shared by the tests: isolated folders (never touches the real ~/.claude), a free port, HTTP helpers.
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const net = require('net');

/** test/fixtures/fake-claude, on Windows behind a claude.cmd like npm's */
function fakeClaude(dir) {
  const js = path.join(__dirname, 'fixtures', 'fake-claude');
  if (process.platform !== 'win32') return js;
  const cmd = path.join(dir, 'claude.cmd');
  fs.writeFileSync(cmd, '@"' + process.execPath + '" "' + js + '" %*\r\n');
  return cmd;
}
function sandbox(name = 'radar') {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), name + '-'));
  const env = {
    SMACKR_DATA_DIR: path.join(root, 'data'),
    CLAUDE_CONFIG_DIR: path.join(root, 'claude'),
    HOME: root,
    USERPROFILE: root,
    APPDATA: path.join(root, 'appdata'),
  };
  fs.mkdirSync(env.CLAUDE_CONFIG_DIR, { recursive: true });
  // `claude --version` at startup answers from the fake (FAKE_CLAUDE_VERSION), never from a real Claude Code
  env.SMACKR_CLAUDE = fakeClaude(root);
  return { root, env };
}
function useSandbox(sb, port) {
  Object.assign(process.env, sb.env);
  if (port) process.env.SMACKR_PORT = String(port);
}
function freePort() {
  return new Promise(res => {
    const s = net.createServer();
    s.listen(0, '127.0.0.1', () => {
      const p = /** @type {import('net').AddressInfo} */ (s.address()).port;
      s.close(() => res(p));
    });
  });
}
/** @param {number} port @param {{ method?: string, path?: string, headers?: Record<string, string|number>, body?: any }} [o] */
function request(port, { method = 'GET', path: p = '/', headers = {}, body } = {}) {
  return new Promise((resolve, reject) => {
    const data = body === undefined ? null : Buffer.from(typeof body === 'string' ? body : JSON.stringify(body));
    const h = { ...headers };
    if (data) {
      h['content-length'] = data.length;
      if (!h['content-type']) h['content-type'] = 'application/json';
    }
    const req = http.request({ host: '127.0.0.1', port, method, path: p, headers: h }, res => {
      let b = '';
      res.on('data', c => (b += c));
      res.on('end', () => {
        let j = null;
        try {
          j = JSON.parse(b);
        } catch {
          /* not JSON */
        }
        resolve({ status: res.statusCode, headers: res.headers, body: b, json: j });
      });
    });
    req.on('error', reject);
    if (data) req.end(data);
    else req.end();
  });
}
const sleep = ms => new Promise(r => setTimeout(r, ms));
async function waitFor(fn, ms = 3000) {
  const t = Date.now();
  while (Date.now() - t < ms) {
    const v = await fn();
    if (v) return v;
    await sleep(50);
  }
  throw new Error('waitFor: timed out');
}
const fixture = name =>
  fs
    .readFileSync(path.join(__dirname, 'fixtures', name), 'utf8')
    .trim()
    .split('\n')
    .filter(Boolean)
    .map(l => JSON.parse(l));

/** stop a child process and wait until it has really exited (Windows keeps files locked until then) @param {import('child_process').ChildProcess | null | undefined} p */
function stop(p) {
  if (!p || p.exitCode !== null || p.signalCode !== null) return Promise.resolve();
  return new Promise(res => {
    const t = setTimeout(res, 5000);
    p.once('exit', () => {
      clearTimeout(t);
      res(undefined);
    });
    p.kill();
  });
}
/** best-effort removal of a temp folder — on Windows a just-exited process may still hold a file for a moment @param {string} dir */
function cleanup(dir) {
  try {
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  } catch {
    /* still locked — it is only a temp folder */
  }
}
module.exports = { sandbox, useSandbox, freePort, request, sleep, waitFor, fixture, stop, cleanup };
