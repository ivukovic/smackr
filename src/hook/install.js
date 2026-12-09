'use strict';
// Writes/removes Smackr hooks in Claude Code settings.json. Never touches other hooks or other settings.
const fs = require('fs');
const path = require('path');
const C = require('../config');

const fwd = p => p.replace(/\\/g, '/');
// the command Claude Code runs; forward slashes work in bash, cmd and PowerShell
// "--smackr" is the marker Smackr uses to recognise its own hooks (the program ignores it)
const HOOK_CMD = (C.IS_EXE ? C.quoteIfSpace(fwd(C.SELF)) : 'node "' + fwd(C.SELF) + '"') + ' hook --smackr';
// also recognises old versions (Claude Radar: --claude-radar, radar-hook.js, claude-radar*.js/.exe at any path)
const isRadarHook = c =>
  /\shook --(smackr|claude-radar)\b|radar-hook\.js|(claude-?radar|smackr)[^"\s]*\.(js|exe)"?\s+hook\b/i.test(String(c || ''));

const TOOL_EVENTS = ['PreToolUse', 'PostToolUse', 'PostToolUseFailure', 'PermissionRequest'];
const OTHER_EVENTS = [
  'SessionStart',
  'SessionEnd',
  'UserPromptSubmit',
  'Notification',
  'Stop',
  'SubagentStart',
  'SubagentStop',
  'PreCompact',
];
const BASIC_TOOL = ['PreToolUse', 'PostToolUse'];
const BASIC_OTHER = ['SessionStart', 'SessionEnd', 'UserPromptSubmit', 'Notification', 'Stop', 'SubagentStop', 'PreCompact'];

function events(basic) {
  return basic ? { tool: BASIC_TOOL, other: BASIC_OTHER } : { tool: TOOL_EVENTS, other: OTHER_EVENTS };
}

function read(file = C.SETTINGS_FILE) {
  if (!fs.existsSync(file)) return { cfg: {}, raw: null };
  const raw = fs.readFileSync(file, 'utf8');
  const cfg = raw.trim() ? JSON.parse(raw.replace(/^﻿/, '')) : {};
  if (!cfg || typeof cfg !== 'object' || Array.isArray(cfg)) throw new Error('settings.json is not a JSON object');
  return { cfg, raw };
}

function status(file = C.SETTINGS_FILE, cmd = HOOK_CMD) {
  try {
    const { cfg } = read(file);
    const h = cfg.hooks || {};
    const has = ev => (h[ev] || []).some(g => (g.hooks || []).some(x => x.command === cmd));
    const full = [...OTHER_EVENTS, ...TOOL_EVENTS].every(has);
    const basic = [...BASIC_OTHER, ...BASIC_TOOL].every(has);
    const any = Object.values(h).some(arr => Array.isArray(arr) && arr.some(g => (g.hooks || []).some(x => isRadarHook(x.command))));
    return { installed: full || basic, basic: basic && !full, foreign: any && !(full || basic), file, cmd };
  } catch (e) {
    return { installed: false, error: e.message, file, cmd };
  }
}

// install=true → replace/add Smackr hooks; false → only remove
function write(install, { file = C.SETTINGS_FILE, cmd = HOOK_CMD, basic = false, backupDir = C.DATA_DIR } = {}) {
  let cfg, raw;
  try {
    ({ cfg, raw } = read(file));
  } catch (e) {
    throw new Error(file + ' is not valid JSON — nothing was changed (' + e.message + ')');
  }
  if (raw !== null) {
    fs.mkdirSync(backupDir, { recursive: true });
    fs.writeFileSync(path.join(backupDir, 'settings.backup-' + new Date().toISOString().replace(/[:.]/g, '-') + '.json'), raw);
    pruneBackups(backupDir);
  } else fs.mkdirSync(path.dirname(file), { recursive: true });
  const before = JSON.stringify(cfg.hooks || {});
  cfg.hooks = cfg.hooks && typeof cfg.hooks === 'object' ? cfg.hooks : {};
  for (const ev of Object.keys(cfg.hooks)) {
    if (!Array.isArray(cfg.hooks[ev])) continue;
    cfg.hooks[ev] = cfg.hooks[ev]
      .map(g => ({ ...g, hooks: (g.hooks || []).filter(h => !isRadarHook(h.command)) }))
      .filter(g => g.hooks.length);
    if (!cfg.hooks[ev].length) delete cfg.hooks[ev];
  }
  if (install) {
    const e = events(basic);
    for (const ev of [...e.other, ...e.tool]) {
      // PermissionRequest can wait for your decision from Smackr (up to 30 min); the others finish in a fraction of a second
      // these can wait for your decision from Smackr (up to ~30 min); the hook exits right away when nothing is waiting
      const entry = {
        hooks: [{ type: 'command', command: cmd, timeout: ['PermissionRequest', 'PreToolUse', 'Stop'].includes(ev) ? 1800 : 5 }],
      };
      if (e.tool.includes(ev)) entry.matcher = '*';
      (cfg.hooks[ev] = cfg.hooks[ev] || []).push(entry);
    }
  }
  if (!Object.keys(cfg.hooks).length) delete cfg.hooks;
  const tmp = file + '.radar-tmp';
  fs.writeFileSync(tmp, JSON.stringify(cfg, null, 2) + '\n');
  fs.renameSync(tmp, file);
  return { changed: before !== JSON.stringify(cfg.hooks || {}) };
}

// keep only the last 10 backups
function pruneBackups(dir) {
  try {
    const f = fs
      .readdirSync(dir)
      .filter(x => x.startsWith('settings.backup-'))
      .sort();
    for (const x of f.slice(0, Math.max(0, f.length - 10))) fs.unlinkSync(path.join(dir, x));
  } catch {
    /* ignore */
  }
}

// ---------- status line (source of the real limits: rate_limits.five_hour / seven_day) ----------
// If you already have a status line, Smackr wraps it: yours is still shown, Smackr just reads the limits along the way.
const STATUS_CMD = (C.IS_EXE ? C.quoteIfSpace(fwd(C.SELF)) : 'node "' + fwd(C.SELF) + '"') + ' statusline --smackr';
const isRadarStatus = c => /\sstatusline --(smackr|claude-radar)\b/.test(String(c || ''));
const ORIG_FILE = () => path.join(C.DATA_DIR, 'statusline-orig.json');

function statuslineStatus(file = C.SETTINGS_FILE) {
  try {
    const { cfg } = read(file);
    const sl = cfg.statusLine;
    let orig = null;
    try {
      orig = JSON.parse(fs.readFileSync(ORIG_FILE(), 'utf8'));
    } catch {
      /* none */
    }
    // installed = our status line with the CURRENT path (an old path or old name → needs refreshing)
    return {
      installed: !!(sl && sl.command === STATUS_CMD),
      ours: !!(sl && isRadarStatus(sl.command)),
      wraps: orig && orig.command ? orig.command : '',
    };
  } catch (e) {
    return { installed: false, error: e.message };
  }
}
function writeStatusline(install, { file = C.SETTINGS_FILE } = {}) {
  const { cfg, raw } = read(file);
  if (raw !== null) {
    fs.mkdirSync(C.DATA_DIR, { recursive: true });
    fs.writeFileSync(path.join(C.DATA_DIR, 'settings.backup-' + new Date().toISOString().replace(/[:.]/g, '-') + '.json'), raw);
    pruneBackups(C.DATA_DIR);
  } else fs.mkdirSync(path.dirname(file), { recursive: true });
  const cur = cfg.statusLine;
  if (install) {
    if (cur && cur.command && !isRadarStatus(cur.command)) {
      fs.mkdirSync(C.DATA_DIR, { recursive: true });
      fs.writeFileSync(ORIG_FILE(), JSON.stringify(cur, null, 2)); // remember your status line
    }
    cfg.statusLine = { type: 'command', command: STATUS_CMD, ...(cur && cur.padding !== undefined ? { padding: cur.padding } : {}) };
  } else {
    let orig = null;
    try {
      orig = JSON.parse(fs.readFileSync(ORIG_FILE(), 'utf8'));
    } catch {
      /* none */
    }
    if (cur && isRadarStatus(cur.command)) {
      if (orig && orig.command) cfg.statusLine = orig;
      else delete cfg.statusLine;
    }
    try {
      fs.unlinkSync(ORIG_FILE());
    } catch {
      /* none */
    }
  }
  const tmp = file + '.radar-tmp';
  fs.writeFileSync(tmp, JSON.stringify(cfg, null, 2) + '\n');
  fs.renameSync(tmp, file);
}

module.exports = {
  HOOK_CMD,
  STATUS_CMD,
  isRadarHook,
  isRadarStatus,
  status,
  write,
  statuslineStatus,
  writeStatusline,
  TOOL_EVENTS,
  OTHER_EVENTS,
};
