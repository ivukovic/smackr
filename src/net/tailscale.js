'use strict';
// Tailscale Serve: Smackr reachable over HTTPS only from your devices in the tailnet (for the phone/PWA).
const cp = require('child_process');
const path = require('path');
const fs = require('fs');
const C = require('../config');
const { t } = require('../i18n');

// remembered Tailscale address of this computer (e.g. my-pc.tail1a2b.ts.net) — for links in notifications and the QR code
let tsHost = '';
try {
  tsHost = fs.readFileSync(C.TS_HOST_FILE, 'utf8').trim();
} catch {
  /* none */
}
function rememberHost(h) {
  if (!h || h === tsHost) return;
  tsHost = h;
  try {
    fs.mkdirSync(C.DATA_DIR, { recursive: true });
    fs.writeFileSync(C.TS_HOST_FILE, h);
  } catch {
    /* ignore */
  }
}
const host = () => tsHost;

function find() {
  const cands =
    process.platform === 'win32'
      ? [path.join(process.env.ProgramFiles || 'C:\\Program Files', 'Tailscale', 'tailscale.exe'), 'tailscale']
      : process.platform === 'darwin'
        ? ['/Applications/Tailscale.app/Contents/MacOS/Tailscale', '/usr/local/bin/tailscale', '/opt/homebrew/bin/tailscale', 'tailscale']
        : ['tailscale'];
  for (const c of cands) {
    try {
      const r = cp.spawnSync(c, ['version'], { timeout: 4000, windowsHide: true });
      if (r.status === 0) return c;
    } catch {
      /* none */
    }
  }
  return null;
}

// download page for every platform (it offers the right store on a phone)
const DOWNLOAD_URL = 'https://tailscale.com/download';

/**
 * Set up Tailscale Serve for Smackr and report where things stand.
 * state: missing (not installed) · stopped (not signed in / not running) · approve (HTTPS must be allowed once) · error · ok
 * @param {number} port @param {{ openBrowser?: (url: string) => void }} [o]
 * @returns {{ state: string, url: string, note: string, user?: string, approveUrl?: string }}
 */
function setup(port, { openBrowser } = {}) {
  const ts = find();
  if (!ts) return { state: 'missing', url: '', note: t('Tailscale was not found on this computer.') };
  const run = (args, timeout = 8000) => cp.spawnSync(ts, args, { timeout, windowsHide: true, encoding: 'utf8' });
  let dns = '',
    user = '';
  try {
    const st = JSON.parse(run(['status', '--json']).stdout || '{}');
    const self = st.Self || {};
    dns = String(self.DNSName || '').replace(/\.$/, '');
    const u = (st.User || {})[String(self.UserID)];
    user = String((u && u.LoginName) || '');
  } catch {
    /* not logged in */
  }
  if (!dns) return { state: 'stopped', url: '', note: t('Tailscale is not logged in or not running.') };
  const st = run(['serve', 'status']);
  const serving = new RegExp('(127\\.0\\.0\\.1|localhost):' + port + '\\b').test((st.stdout || '') + (st.stderr || ''));
  if (!serving) {
    const r = run(['serve', '--bg', String(port)], 20000);
    const out = (r.stdout || '') + (r.stderr || '');
    const link = (out.match(/https:\/\/login\.tailscale\.com\/\S+/) || [])[0];
    if (link) {
      if (openBrowser) openBrowser(link);
      return {
        state: 'approve',
        user,
        url: '',
        note: t('Tailscale needs you to allow HTTPS/Serve once — confirm it in the browser, then restart Smackr.'),
        approveUrl: link,
      };
    }
    if (r.status !== 0)
      return { state: 'error', user, url: '', note: t('tailscale serve failed: {err}', { err: out.trim().slice(0, 300) }) };
  }
  return { state: 'ok', user, url: 'https://' + dns + '/', note: '' };
}

module.exports = { rememberHost, host, find, setup, DOWNLOAD_URL };
