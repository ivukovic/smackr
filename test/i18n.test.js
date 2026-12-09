'use strict';
// Translations: English by default, Croatian as an option; the dictionary covers every string in the code.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { sandbox, useSandbox, request, freePort } = require('./helpers');

const sb = sandbox('i18n');
useSandbox(sb);
const i18n = require('../src/i18n');
const state = require('../src/core/state');

const SRC = path.join(__dirname, '..', 'src');
const HR = JSON.parse(fs.readFileSync(path.join(SRC, 'ui', 'i18n', 'hr.json'), 'utf8'));

function files(dir) {
  return fs
    .readdirSync(dir, { withFileTypes: true })
    .flatMap(e => (e.isDirectory() ? files(path.join(dir, e.name)) : /\.(js|html)$/.test(e.name) ? [path.join(dir, e.name)] : []));
}
/** every static source string passed to t()/tr() or put in a data-i18n attribute */
function usedKeys() {
  const keys = new Set();
  const unq = s => s.replace(/\\'/g, "'").replace(/\\"/g, '"').replace(/\\\\/g, '\\');
  for (const f of files(SRC)) {
    const s = fs.readFileSync(f, 'utf8');
    for (const m of s.matchAll(/\btr?\(\s*'((?:[^'\\]|\\.)*)'/g)) keys.add(unq(m[1]));
    for (const m of s.matchAll(/\btr?\(\s*"((?:[^"\\]|\\.)*)"/g)) keys.add(unq(m[1]));
    for (const m of s.matchAll(/data-i18n(?:-title|-placeholder|-html)?="([^"]+)"/g))
      keys.add(m[1].replace(/&lt;/g, '<').replace(/&gt;/g, '>'));
  }
  return keys;
}

test('English by default; Croatian after switching; placeholders filled in', () => {
  i18n.reset();
  assert.equal(i18n.current(), 'en');
  assert.equal(i18n.t('waiting for you'), 'waiting for you');
  assert.equal(i18n.t('{n} files', { n: 3 }), '3 files');
  i18n.setLang('hr');
  assert.equal(i18n.t('waiting for you'), 'čeka tebe');
  assert.equal(i18n.t('{n} files', { n: 3 }), '3 datoteke');
  assert.equal(i18n.t('a string nobody translated'), 'a string nobody translated', 'falls back to English');
  i18n.reset();
  assert.equal(i18n.current(), 'hr', 'the choice is remembered');
  assert.throws(() => i18n.setLang('xx'), /unknown language/);
  i18n.setLang('en');
});

test('the Croatian dictionary covers every string in the code, with the same placeholders', () => {
  const used = usedKeys();
  assert.ok(used.size > 400, 'found the strings');
  const missing = [...used].filter(k => !(k in HR));
  assert.deepEqual(missing, [], 'missing in hr.json');
  for (const [en, hr] of Object.entries(HR)) {
    const vars = s => (s.match(/\{\w+\}/g) || []).sort().join();
    assert.equal(vars(hr), vars(en), 'placeholders differ: ' + en);
  }
});

test('feed texts follow the server language; messages to Claude stay English', () => {
  const approve = require('../src/control/approve');
  i18n.setLang('hr');
  state.handle({ hook_event_name: 'UserPromptSubmit', session_id: 'l1', cwd: '/w/l', prompt: 'x' });
  state.handle({ hook_event_name: 'PermissionRequest', session_id: 'l1', cwd: '/w/l', tool_name: 'Bash', tool_input: { command: 'ls' } });
  assert.match(state.get('l1').agents.main.waitMsg, /^traži dozvolu: Bash ls/);
  const out = JSON.parse(approve.hookOutput({ kind: 'perm', event: 'PermissionRequest', status: 'deny', message: 'nope' }));
  assert.match(out.hookSpecificOutput.decision.message, /^Denied from Smackr\. User comment:\nnope$/);
  i18n.setLang('en');
});

test('API: language can be read and changed; the dictionary is public (the pairing page needs it)', async () => {
  const port = await freePort();
  const server = require('../src/server/index').create({ tsUsers: '' });
  await new Promise(r => server.listen(port, '127.0.0.1', r));
  try {
    assert.equal((await request(port, { path: '/api/lang' })).json.lang, 'en');
    assert.equal((await request(port, { method: 'POST', path: '/api/lang', body: { lang: 'hr' } })).json.lang, 'hr');
    assert.equal((await request(port, { path: '/api/info' })).json.lang, 'hr');
    assert.equal((await request(port, { method: 'POST', path: '/api/lang', body: { lang: 'de' } })).status, 400);
    const ts = { host: 'pc.tail1234.ts.net', 'tailscale-user-login': 'me@example.com' };
    const d = await request(port, { path: '/i18n/hr.json', headers: ts });
    assert.equal(d.status, 200);
    assert.match(d.headers['content-type'], /application\/json/);
    assert.equal(d.json['Pair this device'], 'Upari ovaj uređaj');
    assert.equal((await request(port, { path: '/js/i18n.js', headers: ts })).status, 200);
  } finally {
    i18n.setLang('en');
    server.closeAll();
  }
});

test('the translator is never shadowed: a local `t` in a file that imports t() breaks every t() in its scope', () => {
  for (const f of files(SRC).filter(x => x.endsWith('.js'))) {
    const src = fs.readFileSync(f, 'utf8');
    if (!/import \{ t \} from '\.\/i18n\.js'|const \{ t \} = require\(/.test(src)) continue;
    const bad = src.split('\n').findIndex(l => /\b(const|let|var) t\s*=|\bfunction \w*\(\s*t\s*[,)]|\(\s*t\s*\)\s*=>/.test(l));
    assert.equal(bad, -1, `${path.relative(SRC, f)}:${bad + 1} declares its own t`);
  }
});
