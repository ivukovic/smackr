'use strict';
// Rename Claude Radar → Smackr: old data, variables and autostart keep working.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const cp = require('child_process');

const DIST = path.join(__dirname, '..', 'dist', 'smackr.js');
const clean = extra => {
  const env = { ...process.env, ...extra };
  for (const k of Object.keys(env)) if (/^(SMACKR|CLAUDE_RADAR)_/.test(k) && !(k in extra)) delete env[k];
  delete env.FORCE_COLOR; // node --test sets it in a terminal; console.log would colour numbers
  return env;
};
const home = () => fs.mkdtempSync(path.join(os.tmpdir(), 'smackr-home-'));
const run = (env, code) => cp.execFileSync(process.execPath, ['-e', code], { env, encoding: 'utf8' }).trim();
const CONFIG = JSON.stringify(path.join(__dirname, '..', 'src', 'config.js'));

test('the old ~/.claude-radar folder is taken over as ~/.smackr', () => {
  const h = home();
  fs.mkdirSync(path.join(h, '.claude-radar'));
  fs.writeFileSync(path.join(h, '.claude-radar', 'devices.json'), '{"requirePairing":true,"devices":[]}');
  const dir = run(clean({ HOME: h, USERPROFILE: h }), `console.log(require(${CONFIG}).DATA_DIR)`);
  assert.equal(dir, path.join(h, '.smackr'));
  assert.ok(fs.existsSync(path.join(h, '.smackr', 'devices.json')));
  assert.ok(!fs.existsSync(path.join(h, '.claude-radar')));
});

test('if ~/.smackr already exists, the old folder is left alone', () => {
  const h = home();
  fs.mkdirSync(path.join(h, '.claude-radar'));
  fs.mkdirSync(path.join(h, '.smackr'));
  run(clean({ HOME: h, USERPROFILE: h }), `require(${CONFIG})`);
  assert.ok(fs.existsSync(path.join(h, '.claude-radar')));
});

test('the old CLAUDE_RADAR_* variables still work, the new ones take precedence', () => {
  const h = home();
  assert.equal(run(clean({ HOME: h, CLAUDE_RADAR_PORT: '4999' }), `console.log(String(require(${CONFIG}).PORT))`), '4999');
  assert.equal(
    run(clean({ HOME: h, CLAUDE_RADAR_PORT: '4999', SMACKR_PORT: '5001' }), `console.log(String(require(${CONFIG}).PORT))`),
    '5001',
  );
  assert.equal(
    run(clean({ HOME: h, CLAUDE_RADAR_DATA_DIR: path.join(h, 'x') }), `console.log(require(${CONFIG}).DATA_DIR)`),
    path.join(h, 'x'),
  );
});

test('the bundled file is called smackr.js and reports the new name', () => {
  const out = cp.execFileSync(process.execPath, [DIST, 'version'], { env: clean({ HOME: home() }), encoding: 'utf8' });
  assert.match(out, /^Smackr 3\.\d+\.\d+/);
});
