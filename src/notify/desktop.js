'use strict';
// Pop-up notification on the computer — works even when Smackr is not open in a browser.
// Windows: a real toast (stays on screen until you close it), macOS: Notification Center, Linux: notify-send.
const fs = require('fs');
const cp = require('child_process');
const C = require('../config');
const { t: tr } = require('../i18n');
const state = require('../core/state');
const log = require('../log');

const REPLY_URL = 'https://claude.ai/code';
const DEF = { desktop: true, desktopDone: false };
const last = new Map();
let runner = (cmd, args) => {
  const p = cp.spawn(cmd, args, { detached: true, stdio: 'ignore', windowsHide: true });
  p.on('error', e => log.warn('Desktop notification was not shown: ' + e.message));
  p.unref();
};

function cfg() {
  try {
    return { ...DEF, ...JSON.parse(fs.readFileSync(C.NOTIFY_FILE, 'utf8').replace(/^﻿/, '')) };
  } catch {
    return { ...DEF };
  }
}

const xml = s =>
  String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

// Windows toast via built-in WinRT (no extra modules); scenario "reminder" = stays until you close it
function windowsScript(title, body, url = REPLY_URL, decide = null) {
  const acts = decide
    ? `<action content="${xml(tr('✓ Allow'))}" activationType="protocol" arguments="${xml(decide + '/allow')}"/><action content="${xml(tr('✗ Deny'))}" activationType="protocol" arguments="${xml(decide + '/deny')}"/><action content="${xml(tr('Reply in Claude'))}" activationType="protocol" arguments="${xml(url)}"/>`
    : `<action content="${xml(tr('Reply in Claude'))}" activationType="protocol" arguments="${xml(url)}"/><action content="${xml(tr('Close'))}" activationType="system" arguments="dismiss"/>`;
  const toast =
    `<toast scenario="reminder" activationType="protocol" launch="${xml(url)}">` +
    `<visual><binding template="ToastGeneric"><text>${xml(title)}</text><text>${xml(body)}</text></binding></visual>` +
    `<actions>${acts}</actions>` +
    `<audio src="ms-winsoundevent:Notification.Reminder"/></toast>`;
  const ps = [
    "$ErrorActionPreference='Stop'",
    '[Windows.UI.Notifications.ToastNotificationManager, Windows.UI.Notifications, ContentType = WindowsRuntime] > $null',
    '[Windows.Data.Xml.Dom.XmlDocument, Windows.Data.Xml.Dom.XmlDocument, ContentType = WindowsRuntime] > $null',
    '$x = New-Object Windows.Data.Xml.Dom.XmlDocument',
    "$x.LoadXml('" + toast.replace(/'/g, "''") + "')",
    "$app = '{1AC14E77-02E7-4E5D-B744-2EB1AE5198B7}\\WindowsPowerShell\\v1.0\\powershell.exe'",
    '[Windows.UI.Notifications.ToastNotificationManager]::CreateToastNotifier($app).Show([Windows.UI.Notifications.ToastNotification]::new($x))',
  ].join('; ');
  return Buffer.from(ps, 'utf16le').toString('base64'); // -EncodedCommand: no trouble with quotes or non-ASCII characters
}
const appleEsc = s =>
  String(s ?? '')
    .replace(/\\/g, '\\\\')
    .replace(/"/g, '\\"');

function show(title, body, decide) {
  if (process.platform === 'win32')
    runner('powershell.exe', [
      '-NoProfile',
      '-NonInteractive',
      '-WindowStyle',
      'Hidden',
      '-EncodedCommand',
      windowsScript(title, body, REPLY_URL, decide),
    ]);
  else if (process.platform === 'darwin')
    runner('osascript', ['-e', `display notification "${appleEsc(body)}" with title "${appleEsc(title)}" sound name "Glass"`]);
  else runner('notify-send', ['-u', 'critical', '-a', 'Smackr', title, body]);
}

function notify(kind, s, a, detail) {
  const c = cfg();
  if (!c.desktop || (kind === 'done' && !c.desktopDone)) return;
  const key = s.id + '|' + a.id + '|' + kind + (kind === 'alert' ? detail.sub : ''),
    t = C.clock.now();
  if (last.get(key) > t - 30e3) return; // PermissionRequest + Notification for the same request = one notification
  last.set(key, t);
  if (last.size > 2000) last.clear();
  const proj = state.baseName(s.project);
  const who = a.parent ? ' / ' + a.name : '';
  if (kind === 'waiting') {
    const p = require('../control/approve').forAgent(s.id, a.id, 'perm'); // can be approved from Smackr → buttons in the notification
    show(
      `⏳ ${proj}${who} ` + tr('is waiting for you'),
      a.waitMsg || tr('Claude needs your answer.'),
      p ? `http://localhost:${C.PORT}/d/${p.token}` : null,
    );
  } else if (kind === 'loop') show(`↻ ${proj}${who}: ` + tr('loop'), detail || tr('The agent keeps repeating the same steps.'));
  else if (kind === 'done') show(`✓ ${proj}: ` + tr('done'), s.title || tr('Claude is waiting for the next prompt.'));
  else if (kind === 'alert') show(...require('./ntfy').alertText(detail.sub, proj, who, detail.text));
}

function start() {
  state.on('waiting', (s, a) => notify('waiting', s, a));
  state.on('loop', (s, a, msg) => notify('loop', s, a, msg));
  state.on('done', (s, a) => notify('done', s, a));
  state.on('alert', (s, a, sub, text) => notify('alert', s, a, { sub, text }));
}

module.exports = {
  start,
  notify,
  show,
  windowsScript,
  cfg,
  setRunner(fn) {
    runner = fn;
  },
  reset() {
    last.clear();
  },
};
