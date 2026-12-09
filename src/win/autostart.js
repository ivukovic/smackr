'use strict';
// Start at login: Windows (Startup .vbs, no window), macOS (LaunchAgent), Linux (XDG autostart).
const fs = require('fs');
const path = require('path');
const os = require('os');
const C = require('../config');

function file(platform = process.platform) {
  if (platform === 'win32')
    return path.join(
      process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming'),
      'Microsoft',
      'Windows',
      'Start Menu',
      'Programs',
      'Startup',
      'Smackr.vbs',
    );
  if (platform === 'darwin') return path.join(os.homedir(), 'Library', 'LaunchAgents', 'com.smackr.plist');
  return path.join(os.homedir(), '.config', 'autostart', 'smackr.desktop');
}
const xml = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

function content(platform = process.platform, exe = C.IS_EXE, self = C.SELF, node = process.execPath) {
  if (platform === 'win32') {
    const q = s => '""' + s + '""'; // VBScript: "" inside a string = "
    const cmd = exe ? `"${q(self)} --no-open"` : `"${q(node)} ${q(self)} --no-open"`;
    return `' Smackr — starts at login, without a window\r\nCreateObject("WScript.Shell").Run ${cmd}, 0, False\r\n`;
  }
  if (platform === 'darwin') {
    const args = (exe ? [self] : [node, self])
      .concat('--no-open')
      .map(a => `<string>${xml(a)}</string>`)
      .join('');
    return `<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">\n<plist version="1.0"><dict><key>Label</key><string>com.smackr</string><key>ProgramArguments</key><array>${args}</array><key>RunAtLoad</key><true/></dict></plist>\n`;
  }
  return `[Desktop Entry]\nType=Application\nName=Smackr\nExec=${exe ? '' : `"${node}" `}"${self}" --no-open\nX-GNOME-Autostart-enabled=true\n`;
}

// autostart under the old name (Claude Radar, up to 2.15)
function legacyFile(platform = process.platform) {
  const f = file(platform);
  return f
    .replace('Smackr.vbs', 'ClaudeRadar.vbs')
    .replace('com.smackr.plist', 'com.claude-radar.plist')
    .replace('smackr.desktop', 'claude-radar.desktop');
}
/** replace the old autostart with the new one (on the first start after the rename) */
function migrateLegacy() {
  const old = legacyFile();
  if (!fs.existsSync(old)) return false;
  try {
    fs.unlinkSync(old);
    set(true);
    return true;
  } catch {
    return false;
  }
}

const enabled = () => fs.existsSync(file());
function set(on) {
  const f = file();
  if (!on) {
    try {
      fs.unlinkSync(f);
    } catch {
      /* none */
    }
    return false;
  }
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(f, content());
  return true;
}

module.exports = { file, legacyFile, content, enabled, set, migrateLegacy };
