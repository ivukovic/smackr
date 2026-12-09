'use strict';
// Smackr — entry point.
//
//   smackr                 start (sets up hooks and Tailscale, opens the browser)
//   smackr autostart [off] start automatically at login
//   smackr uninstall       remove hooks and autostart
//   smackr doctor          check the setup (exit code 1 on a problem)
//   smackr --demo          sample sessions in a throwaway folder
//   smackr build-exe       build a standalone Smackr.exe
//   smackr hook            (internal — called by Claude Code)
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const cp = require('child_process');

// --demo: a throwaway data folder, Claude config folder and port — never touches ~/.smackr or ~/.claude
const DEMO = process.argv.includes('--demo');
if (DEMO) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'smackr-demo-'));
  process.env.SMACKR_DATA_DIR = dir;
  process.env.CLAUDE_CONFIG_DIR = path.join(dir, 'claude');
  if (!process.env.SMACKR_PORT) process.env.SMACKR_PORT = '4799';
}
const C = require('./config');

const CMD = process.argv[2] || '';
// the demo never writes hooks or the status line and never sets up Tailscale
const has = f => process.argv.includes(f) || (DEMO && ['--no-hooks', '--no-statusline', '--no-tailscale'].includes(f));

function openBrowser(url) {
  if (has('--no-open')) return;
  try {
    /** @type {[string, string[]]} */
    const c =
      process.platform === 'win32' ? ['explorer.exe', [url]] : process.platform === 'darwin' ? ['open', [url]] : ['xdg-open', [url]];
    cp.spawn(c[0], c[1], { detached: true, stdio: 'ignore' })
      .on('error', () => {})
      .unref();
  } catch {
    /* ignore */
  }
}

// leftovers of the old (PowerShell/tray) version — shortcuts that would start it
function cleanupOldWindowsInstall(log) {
  if (process.platform !== 'win32') return;
  const ad = process.env.APPDATA || '';
  let n = 0;
  for (const f of [
    path.join(ad, 'Microsoft', 'Windows', 'Start Menu', 'Programs', 'Startup', 'Smackr.lnk'),
    path.join(os.homedir(), 'Desktop', 'Smackr.lnk'),
    path.join(os.homedir(), 'OneDrive', 'Desktop', 'Smackr.lnk'),
  ]) {
    try {
      fs.unlinkSync(f);
      n++;
    } catch {
      /* none */
    }
  }
  try {
    fs.rmSync(path.join(ad, 'Microsoft', 'Windows', 'Start Menu', 'Programs', 'Smackr'), { recursive: true, force: true });
  } catch {
    /* none */
  }
  if (n) log.info('  Removed shortcuts of the old version.');
}

function exitSoon(code) {
  // double-clicked .exe: give you time to read the message
  if (C.IS_EXE && process.platform === 'win32') {
    console.log('  (this window closes in 20 s)');
    setTimeout(() => process.exit(code), 20000);
  } else process.exit(code);
}

function start() {
  const log = require('./log');
  const state = require('./core/state');
  const push = require('./notify/ntfy');
  const hooks = require('./hook/install');
  const autostart = require('./win/autostart');
  const tailscale = require('./net/tailscale');
  const server = require('./server/index').create({ lan: has('--lan') });

  log.info('\n  Smackr ' + C.VERSION + (C.IS_EXE ? ' (exe)' : '') + '\n');
  fs.mkdirSync(C.DATA_DIR, { recursive: true });
  if (!DEMO) {
    cleanupOldWindowsInstall(log);
    if (autostart.migrateLegacy()) log.info('  Autostart moved from Claude Radar to Smackr.');
  }
  const cc = require('./hook/claude-version').check();
  if (cc.ok === false)
    log.error(
      '  Claude Code ' +
        cc.version +
        ' is too old — Smackr needs ' +
        cc.min +
        ' or newer.\n' +
        '             Run `claude update`, then start Smackr again. Hooks were NOT written.',
    );
  else if (!cc.found) log.info('  Claude Code: not found on PATH — its version was not checked (Smackr needs ' + cc.min + '+)');
  else log.info('  Claude Code: ' + (cc.version || '?') + (cc.ok ? ' ✓' : ''));
  if (!has('--no-hooks') && cc.ok !== false) {
    const hs = hooks.status();
    if (!hs.installed) {
      try {
        hooks.write(true);
        log.info('  Hooks:     written to ' + C.SETTINGS_FILE + '  →  restart Claude Code');
      } catch (e) {
        log.error('  Hooks:     ERROR — ' + e.message);
      }
    } else log.info('  Hooks:     ✓ (' + C.SETTINGS_FILE + ')');
  }
  if (!has('--no-statusline')) {
    const sl = hooks.statuslineStatus();
    if (!sl.installed && !sl.error) {
      try {
        hooks.writeStatusline(true);
        log.info('  Limits:    status line connected' + (hooks.statuslineStatus().wraps ? ' (your existing one is still shown)' : ''));
      } catch (e) {
        log.error('  Limits:    status line not connected — ' + e.message);
      }
    }
  }
  require('./core/usage').configure({
    projectRoot: cwd => state.projectRoot(cwd),
    agentName: (sid, agentId) => {
      const s = state.get(sid);
      if (!s) return null;
      const a = s.agents[(s.alias || {})[agentId] || agentId];
      return a ? a.name : null;
    },
  });
  state.load();
  push.start();
  require('./notify/desktop').start();
  require('./notify/webpush').start();
  require('./notify/webhooks').start();
  const saver = setInterval(() => state.save(), 15000);
  saver.unref();
  // also save ~1 s after a change: on Windows, closing the window or Task Manager kills Smackr without a signal
  let soon = null;
  state.on('change', () => {
    if (soon) return;
    soon = setTimeout(() => {
      soon = null;
      state.save();
    }, 1000);
    soon.unref();
  });
  for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP'])
    process.on(sig, () => {
      state.save(true);
      process.exit(0);
    });
  process.on('uncaughtException', e => {
    log.error('Unexpected error: ' + ((e && e.stack) || e));
  });

  server.on('error', (/** @type {NodeJS.ErrnoException} */ e) => {
    if (e.code !== 'EADDRINUSE') {
      log.error(String(e));
      return exitSoon(1);
    }
    http
      .get({ host: '127.0.0.1', port: C.PORT, path: '/api/info', timeout: 2000 }, r => {
        let b = '';
        r.on('data', c => (b += c));
        r.on('end', () => {
          let v = null;
          try {
            v = JSON.parse(b).version;
          } catch {
            /* not ours */
          }
          if (v) {
            log.info('  Smackr is already running (' + v + ') — opening it.');
            openBrowser('http://localhost:' + C.PORT);
            return process.exit(0);
          }
          log.error(
            '\n  Port ' +
              C.PORT +
              ' is taken by something else — probably an OLD version of Smackr.\n  Close it (Task Manager → node.exe, or restart the computer) and start again.\n',
          );
          exitSoon(1);
        });
      })
      .on('error', () => {
        log.error('  Port ' + C.PORT + ' is in use.');
        exitSoon(1);
      });
  });
  const host = server.ctx.lan ? '0.0.0.0' : '127.0.0.1';
  server.listen(C.PORT, host, () => {
    log.info('  Smackr:    http://localhost:' + C.PORT);
    if (DEMO) {
      require('./demo').load();
      log.info('  DEMO:      sample sessions in ' + C.DATA_DIR + ' — nothing of yours is touched');
    }
    if (server.ctx.lan) {
      const ips = Object.values(os.networkInterfaces())
        .flat()
        .filter(i => i && i.family === 'IPv4' && !i.internal)
        .map(i => i.address);
      for (const ip of ips) log.info(`  LAN:       http://${ip}:${C.PORT}/?token=${server.ctx.token}`);
    }
    if (!has('--no-tailscale')) {
      server.ctx.ts = tailscale.setup(C.PORT, { openBrowser });
      log.info('  Phone:     ' + (server.ctx.ts.url ? server.ctx.ts.url + '   (only your devices in Tailscale)' : server.ctx.ts.note));
    }
    if (!DEMO && !autostart.enabled()) log.info('\n  Tip:       ' + C.CLI + ' autostart   → starts automatically at login');
    log.info('\n  Leave this window open (or turn on autostart in ⚙). Ctrl+C = stop.\n');
    openBrowser('http://localhost:' + C.PORT);
  });
}

function help() {
  console.log(
    [
      'Smackr ' + C.VERSION,
      '',
      '  ' + C.CLI + '                 start Smackr',
      '  ' + C.CLI + ' autostart       start automatically at login   (autostart off = turn off)',
      '  ' + C.CLI + ' uninstall       remove hooks and autostart',
      '  ' + C.CLI + ' doctor          check the setup and say what to fix',
      '  ' + C.CLI + ' --demo          try Smackr with sample sessions (touches nothing of yours)',
      '  ' + C.CLI + ' build-exe       build a standalone Smackr.exe',
      '  ' + C.CLI + ' version',
      '',
      '  Options: --no-open  --no-tailscale  --no-hooks  --no-statusline  --lan',
    ].join('\n'),
  );
}

switch (CMD) {
  case 'hook':
    require('./hook/runner').run();
    break;
  case 'statusline':
    require('./hook/statusline').run();
    break;
  case 'uninstall': {
    try {
      require('./hook/install').write(false);
      require('./hook/install').writeStatusline(false);
      console.log('Hooks and status line removed from ' + C.SETTINGS_FILE + ' (your previous status line was restored).');
    } catch (e) {
      console.log(e.message);
      process.exitCode = 1;
    }
    require('./win/autostart').set(false);
    console.log('Autostart turned off.\nData (history, settings) stays in ' + C.DATA_DIR + ' — delete the folder if you do not need it.');
    break;
  }
  case 'autostart': {
    const on = process.argv[3] !== 'off';
    require('./win/autostart').set(on);
    console.log(on ? 'Autostart turned on: ' + require('./win/autostart').file() : 'Autostart turned off.');
    break;
  }
  case 'doctor':
    require('./doctor').run();
    break;
  case 'build-exe':
    if (!require('./win/exe').build()) process.exitCode = 1;
    break;
  case 'version':
  case '--version':
  case '-v':
    console.log('Smackr ' + C.VERSION + (C.IS_EXE ? ' exe' : ' node'));
    break;
  case 'help':
  case '--help':
  case '-h':
    help();
    break;
  default:
    if (CMD && !CMD.startsWith('--')) {
      console.log('Unknown command: ' + CMD + '\n');
      help();
      process.exitCode = 1;
      break;
    }
    start();
}
