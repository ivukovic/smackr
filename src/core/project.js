'use strict';
// A session's project = the git root above the folder Claude works in (or that folder if there is no git).
const fs = require('fs');
const os = require('os');
const path = require('path');

// project = git root above cwd (or cwd if there is no git)
const rootCache = new Map();
function projectRoot(cwd) {
  if (!cwd) return 'unknown';
  if (rootCache.has(cwd)) return rootCache.get(cwd);
  const home = os.homedir();
  let d = cwd,
    root = cwd;
  try {
    while (d && d !== home) {
      if (fs.existsSync(path.join(d, '.git'))) {
        root = d;
        break;
      }
      const up = path.dirname(d);
      if (up === d) break;
      d = up;
    }
  } catch {
    /* ignore */
  }
  rootCache.set(cwd, root);
  return root;
}
const baseName = p =>
  p
    ? p
        .replace(/[\\/]+$/, '')
        .split(/[\\/]/)
        .pop() || p
    : 'unknown';

module.exports = { projectRoot, baseName, clearCache: () => rootCache.clear() };
