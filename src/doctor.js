'use strict';
// `smackr doctor`: every check the ⚙ diagnostics show, in the terminal, with a hint for each problem.
// Exit code 1 when something is broken (✗). Network: only 127.0.0.1 (is Smackr running?).
const fs = require('fs');
const http = require('http');
const C = require('./config');

const MARK = { ok: '✓', warn: '!', bad: '✗' };

function get(p) {
  return new Promise(res => {
    const r = http.get({ host: '127.0.0.1', port: C.PORT, path: p, timeout: 2000 }, x => {
      let b = '';
      x.on('data', c => (b += c));
      x.on('end', () => {
        try {
          res(JSON.parse(b));
        } catch {
          res(null);
        }
      });
    });
    r.on('error', () => res(null));
    r.on('timeout', () => r.destroy());
  });
}

/** @returns {Promise<{ level: 'ok'|'warn'|'bad', text: string, hint?: string }[]>} */
async function checks() {
  const out = [];
  const add = (level, text, hint) => out.push({ level, text, hint });
  const hooks = require('./hook/install');
  const cc = require('./hook/claude-version').check();
  if (cc.ok === false)
    add('bad', `Claude Code ${cc.version} is too old (Smackr needs ${cc.min}+)`, 'run `claude update`, then start Smackr');
  else if (cc.version) add('ok', 'Claude Code ' + cc.version);
  else add('warn', 'Claude Code not found on PATH — version not checked', 'install Claude Code, or set SMACKR_CLAUDE to its path');

  const hs = hooks.status();
  if (hs.installed) add('ok', 'Hooks in ' + hs.file);
  else add('bad', 'Hooks are not written' + (hs.error ? ': ' + hs.error : ''), 'start Smackr (it writes them), or ⚙ → Write hooks');
  const sl = hooks.statuslineStatus();
  if (sl.installed) add('ok', 'Status line connected (limits and context)');
  else add('warn', 'Status line not connected — no limits or context alerts', 'Usage and limits → Connect status line');

  let last = null;
  try {
    last = JSON.parse(fs.readFileSync(C.HOOK_LAST, 'utf8'));
  } catch {
    /* never called */
  }
  if (!last) add('warn', 'Claude Code has not called a hook yet', 'restart Claude Code after the hooks are written, then give it a task');
  else if (!last.ok) add('bad', 'The last hook call failed: ' + last.err, 'is Smackr running? see smackr.log in ' + C.DATA_DIR);
  else add('ok', 'The last hook call reached Smackr (' + new Date(last.t).toLocaleString() + ')');

  const info = await get('/api/info');
  if (info && info.version) {
    add('ok', `Smackr ${info.version} is running on http://localhost:${C.PORT}`);
    if (info.version !== C.VERSION) add('warn', `It is version ${info.version}, this program is ${C.VERSION}`, 'restart Smackr');
    const ts = info.tailscale || {};
    if (ts.url) add('ok', 'Phone access via Tailscale: ' + ts.url);
    else add('warn', 'No phone access yet' + (ts.note ? ' — ' + ts.note : ''), '📱 Devices shows the Tailscale setup steps');
  } else add('bad', `Smackr is not running on port ${C.PORT}`, 'start it: ' + C.CLI);

  const n = require('./notify/ntfy').prefs();
  const subs = require('./notify/webpush').subs().length;
  if (n.enabled && n.topic) add('ok', 'ntfy notifications to topic ' + n.topic);
  if (subs) add('ok', subs + ' device(s) with Web Push');
  if (!(n.enabled && n.topic) && !subs) add('warn', 'No phone notifications', '⚙ → Web Push on the phone, or ntfy');
  const hooksOut = require('./notify/webhooks').list().length;
  if (hooksOut) add('ok', hooksOut + ' webhook(s)');

  add(
    require('./win/autostart').enabled() ? 'ok' : 'warn',
    'Autostart ' + (require('./win/autostart').enabled() ? 'on' : 'off'),
    C.CLI + ' autostart',
  );
  try {
    fs.mkdirSync(C.DATA_DIR, { recursive: true });
    const probe = require('path').join(C.DATA_DIR, '.doctor-probe');
    fs.writeFileSync(probe, 'x');
    fs.unlinkSync(probe);
    add('ok', 'Data folder writable: ' + C.DATA_DIR);
  } catch (e) {
    add('bad', 'Data folder not writable: ' + C.DATA_DIR + ' (' + e.message + ')', 'check the folder permissions');
  }
  return out;
}

async function run() {
  const list = await checks();
  console.log('Smackr ' + C.VERSION + ' — doctor\n');
  for (const c of list) console.log(`  ${MARK[c.level]} ${c.text}` + (c.hint && c.level !== 'ok' ? `\n      → ${c.hint}` : ''));
  const bad = list.filter(c => c.level === 'bad').length;
  console.log('\n' + (bad ? `  ${bad} problem(s) found.` : '  Everything essential is in order.'));
  process.exitCode = bad ? 1 : 0;
}

module.exports = { run, checks };
