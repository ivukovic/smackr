'use strict';
// Which Claude Code is installed, and is it new enough for Smackr's hooks.
// Smackr supports only the current Claude Code: an older one shows a dialog for every hook event it does not know,
// so below MIN Smackr does not write its hooks and asks you to run `claude update`.
const cp = require('child_process');
const { findClaude } = require('../control/launch');

const MIN = '2.1.340';

/** "2.1.340 (Claude Code)" → [2, 1, 340] */
const parse = s => {
  const m = /(\d+)\.(\d+)\.(\d+)/.exec(String(s || ''));
  return m ? m.slice(1).map(Number) : null;
};
const older = (a, b) => {
  for (let i = 0; i < 3; i++) if (a[i] !== b[i]) return a[i] < b[i];
  return false;
};

/** @type {{ found: boolean, version: string|null, min: string, ok: boolean|null } | null} */
let last = null;

/**
 * Runs `claude --version` (the same lookup as launching; 5 s timeout).
 * ok: true = new enough · false = too old · null = not found or unreadable (Smackr cannot tell, so it does not block)
 */
function check() {
  const exe = findClaude();
  if (!exe) return (last = { found: false, version: null, min: MIN, ok: null });
  const isCmd = /\.(cmd|bat)$/i.test(exe);
  // .cmd on Windows needs a shell: one fixed command line (no arguments from anywhere else)
  const opts = { encoding: /** @type {const} */ ('utf8'), timeout: 5000, windowsHide: true };
  const r = isCmd ? cp.spawnSync('"' + exe + '" --version', { ...opts, shell: true }) : cp.spawnSync(exe, ['--version'], opts);
  const v = parse(r.stdout);
  return (last = { found: true, version: v ? v.join('.') : null, min: MIN, ok: v ? !older(v, parse(MIN)) : null });
}

module.exports = { MIN, check, parse, last: () => last };
