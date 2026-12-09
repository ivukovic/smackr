'use strict';
// Shared settings and paths. Everything can be overridden with env variables (useful for tests and special installs).
const os = require('os');
const path = require('path');
const fs = require('fs');

let IS_EXE = false;
try {
  IS_EXE = require('node:sea').isSea();
} catch {
  /* older Node or not an exe */
}

const VERSION = '3.5.0';
const HOME = os.homedir();
// environment variables: SMACKR_*; the old CLAUDE_RADAR_* names still work
const env = name => process.env['SMACKR_' + name] ?? process.env['CLAUDE_RADAR_' + name];
const LEGACY_DATA_DIR = path.join(HOME, '.claude-radar'); // before the rename to Smackr (up to 2.15)
const DATA_DIR = env('DATA_DIR') || path.join(HOME, '.smackr');
// first start after the rename: take over the old data (sessions, devices, rules, settings)
if (!env('DATA_DIR')) {
  try {
    if (!fs.existsSync(DATA_DIR) && fs.existsSync(LEGACY_DATA_DIR)) fs.renameSync(LEGACY_DATA_DIR, DATA_DIR);
  } catch {
    /* locked or another partition — start with a new folder */
  }
}
// Claude Code itself supports CLAUDE_CONFIG_DIR — we honour it so the hooks end up where Claude Code reads them
const CLAUDE_DIR = process.env.CLAUDE_CONFIG_DIR || path.join(HOME, '.claude');

// path to this program: the exe or the .js file Node started
const SELF = IS_EXE ? process.execPath : path.resolve(process.argv[1] || __filename);
const quoteIfSpace = p => (/\s/.test(p) ? '"' + p + '"' : p);
const CLI = IS_EXE ? quoteIfSpace(SELF) : 'node "' + SELF + '"';

const num = (v, d) => (Number.isFinite(Number(v)) && v !== undefined && v !== '' ? Number(v) : d);

module.exports = {
  VERSION,
  IS_EXE,
  SELF,
  CLI,
  HOME,
  DATA_DIR,
  CLAUDE_DIR,
  quoteIfSpace,
  env,
  PORT: num(env('PORT'), 4777),
  SETTINGS_FILE: path.join(CLAUDE_DIR, 'settings.json'),
  STATE_FILE: path.join(DATA_DIR, 'state.json'),
  HOOK_LAST: path.join(DATA_DIR, 'hook-last.json'),
  HOOK_ERRLOG: path.join(DATA_DIR, 'hook-errors.log'),
  NOTIFY_FILE: path.join(DATA_DIR, 'notify.json'),
  TOKEN_FILE: path.join(DATA_DIR, 'token'),
  TS_HOST_FILE: path.join(DATA_DIR, 'ts-host'),
  LOG_FILE: path.join(DATA_DIR, 'smackr.log'),
  STALE_MS: num(env('STALE_MS'), 3 * 60 * 1000),
  LOOP_WINDOW: 12,
  LOOP_REPEAT: num(env('LOOP_REPEAT'), 3),
  ERROR_STREAK: 3,
  LOOP_TTL: 5 * 60 * 1000,
  HISTORY: 40,
  MAX_SESSIONS: 300,
  // a clock tests can replace
  clock: { now: () => Date.now() },
};
