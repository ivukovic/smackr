'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const { sandbox, useSandbox } = require('./helpers');

const sb = sandbox('hooks');
useSandbox(sb);
const C = require('../src/config');
const hooks = require('../src/hook/install');

const F = C.SETTINGS_FILE;
const read = () => JSON.parse(fs.readFileSync(F, 'utf8'));
const radarCount = cfg =>
  Object.values(cfg.hooks || {})
    .flat()
    .flatMap(g => g.hooks)
    .filter(h => hooks.isRadarHook(h.command)).length;

test.beforeEach(() => {
  try {
    fs.unlinkSync(F);
  } catch {
    /* none */
  }
});

test('write into empty settings, and status', () => {
  assert.equal(hooks.status().installed, false);
  hooks.write(true);
  assert.equal(hooks.status().installed, true);
  const cfg = read();
  assert.equal(radarCount(cfg), hooks.TOOL_EVENTS.length + hooks.OTHER_EVENTS.length);
  assert.equal(cfg.hooks.PreToolUse[0].matcher, '*');
  assert.equal(cfg.hooks.Stop[0].matcher, undefined);
});

test('does not touch other hooks or other settings; idempotent', () => {
  fs.writeFileSync(
    F,
    JSON.stringify({
      model: 'opus',
      permissions: { allow: ['Bash(ls)'] },
      hooks: {
        Stop: [{ hooks: [{ type: 'command', command: 'echo mine' }] }],
        PreToolUse: [{ matcher: 'Bash', hooks: [{ type: 'command', command: './guard.sh' }] }],
      },
    }),
  );
  hooks.write(true);
  hooks.write(true);
  hooks.write(true);
  const cfg = read();
  assert.equal(cfg.model, 'opus');
  assert.deepEqual(cfg.permissions, { allow: ['Bash(ls)'] });
  assert.ok(cfg.hooks.Stop.some(g => g.hooks.some(h => h.command === 'echo mine')));
  assert.ok(cfg.hooks.PreToolUse.some(g => g.matcher === 'Bash' && g.hooks[0].command === './guard.sh'));
  assert.equal(radarCount(cfg), hooks.TOOL_EVENTS.length + hooks.OTHER_EVENTS.length, 'no duplicates');
});

test('replaces old Smackr hooks (radar-hook.js, another path, .exe)', () => {
  fs.writeFileSync(
    F,
    JSON.stringify({
      hooks: {
        Stop: [{ hooks: [{ type: 'command', command: 'node "C:\\Users\\i\\AppData\\Local\\Smackr\\radar-hook.js"' }] }],
        PreToolUse: [{ matcher: '*', hooks: [{ type: 'command', command: 'node "D:/old/smackr.js" hook' }] }],
        PostToolUse: [{ matcher: '*', hooks: [{ type: 'command', command: 'C:/Tools/Smackr.exe hook' }] }],
      },
    }),
  );
  hooks.write(true);
  const cmds = Object.values(read().hooks)
    .flat()
    .flatMap(g => g.hooks)
    .map(h => h.command);
  assert.ok(
    cmds.every(c => c === hooks.HOOK_CMD),
    cmds.join('\n'),
  );
});

test('removing takes out only the Smackr hooks', () => {
  fs.writeFileSync(F, JSON.stringify({ hooks: { Stop: [{ hooks: [{ type: 'command', command: 'echo mine' }] }] } }));
  hooks.write(true);
  hooks.write(false);
  assert.deepEqual(read().hooks, { Stop: [{ hooks: [{ type: 'command', command: 'echo mine' }] }] });
  fs.writeFileSync(F, '{}');
  hooks.write(true);
  hooks.write(false);
  assert.equal(read().hooks, undefined, 'an empty hooks object is not left behind');
});

test('an invalid settings.json is left alone', () => {
  fs.writeFileSync(F, '{ "model": "opus", ');
  assert.throws(() => hooks.write(true), /not valid JSON/);
  assert.equal(fs.readFileSync(F, 'utf8'), '{ "model": "opus", ');
  assert.equal(hooks.status().installed, false);
});

test('settings.json with a BOM (Windows Notepad)', () => {
  fs.writeFileSync(F, '\uFEFF{"model":"opus"}');
  hooks.write(true);
  assert.equal(read().model, 'opus');
});

test('backup before a change, at most 10', () => {
  fs.writeFileSync(F, '{"a":1}');
  for (let i = 0; i < 13; i++) hooks.write(i % 2 === 0);
  const b = fs.readdirSync(C.DATA_DIR).filter(f => f.startsWith('settings.backup-'));
  assert.ok(b.length >= 1 && b.length <= 10, String(b.length));
});

test('basic (--basic) set of events', () => {
  hooks.write(true, { basic: true });
  const st = hooks.status();
  assert.equal(st.installed, true);
  assert.equal(st.basic, true);
  assert.equal(read().hooks.SubagentStart, undefined);
});

test('hook command: forward slashes, quotes around the path', () => {
  assert.match(hooks.HOOK_CMD, /^node ".*" hook --smackr$/);
  assert.ok(!hooks.HOOK_CMD.includes('\\'));
  assert.ok(hooks.isRadarHook('node "C:/a b/smackr.js" hook'));
  assert.ok(hooks.isRadarHook('"C:/Program Files/Smackr.exe" hook'));
  assert.ok(!hooks.isRadarHook('node guard.js'));
  assert.ok(!hooks.isRadarHook('echo radar'));
  // before the rename to Smackr (Claude Radar ≤ 2.15)
  assert.ok(hooks.isRadarHook('node "C:/Tools/claude-radar.js" hook --claude-radar'));
  assert.ok(hooks.isRadarHook('"C:/Program Files/ClaudeRadar/ClaudeRadar.exe" hook --claude-radar'));
  assert.ok(hooks.isRadarHook('node "/dev/src/main.js" hook --smackr'));
});
