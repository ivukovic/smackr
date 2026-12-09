'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { sandbox, useSandbox } = require('./helpers');
useSandbox(sandbox('auto'));
const a = require('../src/win/autostart');

test('Windows .vbs: paths with spaces quoted correctly, no window', () => {
  const c = a.content('win32', false, 'C:\\My Tools\\smackr.js', 'C:\\Program Files\\nodejs\\node.exe');
  assert.equal(
    c,
    `' Smackr — starts at login, without a window\r\nCreateObject("WScript.Shell").Run """C:\\Program Files\\nodejs\\node.exe"" ""C:\\My Tools\\smackr.js"" --no-open", 0, False\r\n`,
  );
  const e = a.content('win32', true, 'C:\\Tools\\Smackr.exe');
  assert.match(e, /Run """C:\\Tools\\Smackr\.exe"" --no-open", 0, False/);
  assert.doesNotMatch(e, /node/);
});

test('macOS plist: XML escaping', () => {
  const c = a.content('darwin', false, '/Users/i/A&B/smackr.js', '/usr/local/bin/node');
  assert.match(c, /<string>\/Users\/i\/A&amp;B\/smackr\.js<\/string>/);
  assert.match(c, /<key>RunAtLoad<\/key><true\/>/);
});

test('Linux .desktop', () => {
  assert.match(a.content('linux', false, '/opt/r/smackr.js', '/usr/bin/node'), /Exec="\/usr\/bin\/node" "\/opt\/r\/smackr\.js" --no-open/);
  assert.match(a.content('linux', true, '/opt/r/smackr'), /Exec="\/opt\/r\/smackr" --no-open/);
});

test('on/off', () => {
  assert.equal(a.enabled(), false);
  a.set(true);
  assert.equal(a.enabled(), true);
  a.set(false);
  assert.equal(a.enabled(), false);
});
