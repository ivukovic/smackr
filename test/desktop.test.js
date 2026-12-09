'use strict';
// Pop-up notifications on the computer (without really showing them — we capture the command).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const { sandbox, useSandbox } = require('./helpers');
useSandbox(sandbox('desktop'));
const C = require('../src/config');
const state = require('../src/core/state');
const desktop = require('../src/notify/desktop');

let shown = [];
test.beforeEach(() => {
  state.reset();
  desktop.reset();
  shown = [];
  desktop.setRunner((cmd, args) => shown.push({ cmd, args }));
  try {
    fs.unlinkSync(C.NOTIFY_FILE);
  } catch {
    /* none */
  }
  desktop.start();
});
const ev = (e, x = {}) => state.handle({ session_id: 's', cwd: '/w/shop', hook_event_name: e, ...x });

test('as soon as Claude asks for permission → notification right away (on by default, no settings)', () => {
  ev('PermissionRequest', { tool_name: 'Bash', tool_input: { command: 'npm run deploy' } });
  assert.equal(shown.length, 1);
  assert.ok(['powershell.exe', 'osascript', 'notify-send'].includes(shown[0].cmd));
});

test('permission + Notification for the same request = one notification', () => {
  ev('PermissionRequest', { tool_name: 'Bash' });
  ev('Notification', { notification_type: 'permission_prompt', message: 'Claude needs your permission' });
  assert.equal(shown.length, 1);
});

test('question (Notification) → notification; idle_prompt → none', () => {
  ev('Notification', { notification_type: 'idle_prompt', message: 'waiting' });
  assert.equal(shown.length, 0);
  ev('Notification', { message: 'Claude needs your input' });
  assert.equal(shown.length, 1);
});

test('"done" only when enabled; off → nothing', () => {
  ev('Stop');
  assert.equal(shown.length, 0);
  fs.mkdirSync(C.DATA_DIR, { recursive: true });
  fs.writeFileSync(C.NOTIFY_FILE, JSON.stringify({ desktopDone: true }));
  ev('UserPromptSubmit', { prompt: 'x' });
  ev('Stop');
  assert.equal(shown.length, 1);
  fs.writeFileSync(C.NOTIFY_FILE, JSON.stringify({ desktop: false }));
  ev('PermissionRequest', { tool_name: 'Bash', session_id: 'drugi' });
  state.handle({ session_id: 'z', hook_event_name: 'PermissionRequest', tool_name: 'Bash' });
  assert.equal(shown.length, 1);
});

test('Windows toast: stays on screen, Reply button, escaped correctly', () => {
  const b64 = desktop.windowsScript(`⏳ shop "x" & <y> 'z' is waiting for you`, "asks for permission: Bash rm 'a' && b");
  const ps = Buffer.from(b64, 'base64').toString('utf16le');
  assert.match(ps, /scenario="reminder"/);
  assert.match(ps, /content="Reply in Claude" activationType="protocol" arguments="https:\/\/claude\.ai\/code"/);
  assert.match(ps, /&quot;x&quot; &amp; &lt;y&gt; ''z'' is waiting for you/);
  assert.match(ps, /rm ''a'' &amp;&amp; b/);
  assert.equal((ps.match(/\$x\.LoadXml\('/g) || []).length, 1);
});
