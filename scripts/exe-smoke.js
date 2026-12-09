#!/usr/bin/env node
'use strict';
// CI check of the built exe: run it in an isolated environment, send an event through its hook, check the state.
// Usage: node scripts/exe-smoke.js dist/Smackr.exe
const cp = require('child_process');
const path = require('path');
const fs = require('fs');
const { sandbox, freePort, request, waitFor } = require('../test/helpers');

(async () => {
  const exe = path.resolve(process.argv[2]);
  const sb = sandbox('exe');
  const port = await freePort();
  const env = { ...process.env, ...sb.env, SMACKR_PORT: String(port) };
  const v = cp.execFileSync(exe, ['version'], { env, encoding: 'utf8' });
  if (!/ exe/.test(v)) throw new Error('not in exe mode: ' + v);
  const srv = cp.spawn(exe, ['--no-open', '--no-tailscale'], { env, stdio: 'inherit' });
  try {
    await waitFor(async () => {
      try {
        return (await request(port, { path: '/api/info' })).status === 200;
      } catch {
        return false;
      }
    }, 15000);
    const info = (await request(port, { path: '/api/info' })).json;
    if (!info.exe || !info.hooks.installed) throw new Error('info: ' + JSON.stringify(info));
    const s = JSON.parse(fs.readFileSync(path.join(sb.env.CLAUDE_CONFIG_DIR, 'settings.json'), 'utf8'));
    const cmd = s.hooks.Stop[0].hooks[0].command;
    if (!/Smackr\.exe/i.test(cmd) || /node /.test(cmd)) throw new Error('hook command: ' + cmd);
    const r = cp.spawnSync(cmd, {
      shell: true,
      env,
      input: JSON.stringify({ hook_event_name: 'UserPromptSubmit', session_id: 'smoke', cwd: sb.root, prompt: 'exe works' }),
      encoding: 'utf8',
    });
    if (r.status !== 0) throw new Error('hook izlaz ' + r.status + ' ' + r.stderr);
    await waitFor(async () => (await request(port, { path: '/state' })).json.sessions.some(x => x.id === 'smoke'), 5000);
    console.log('OK — exe works: ' + v.trim() + ', hook: ' + cmd);
  } finally {
    srv.kill();
  }
})().catch(e => {
  console.error('EXE SMOKE FAILED:', e.message);
  process.exit(1);
});
