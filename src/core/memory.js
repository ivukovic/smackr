'use strict';
// CLAUDE.md files Claude reads for a session — read-only, only known paths, secrets hidden.
const fs = require('fs');
const path = require('path');
const C = require('../config');
const { t } = require('../i18n');
const { redact } = require('./redact');

const MAX = 200e3;
function readCapped(file) {
  const st = fs.statSync(file);
  if (!st.isFile()) return null;
  const fd = fs.openSync(file, 'r');
  try {
    const buf = Buffer.alloc(Math.min(st.size, MAX));
    fs.readSync(fd, buf, 0, buf.length, 0);
    return { st, text: buf.toString('utf8'), cut: st.size > buf.length };
  } finally {
    fs.closeSync(fd);
  }
}
function memoryFiles(s) {
  const out = [],
    seen = new Set();
  const tryF = (p, label) => {
    const r = path.resolve(p);
    if (seen.has(r)) return;
    seen.add(r);
    try {
      const f = readCapped(r);
      if (f) out.push({ label, path: r, size: f.st.size, mtime: f.st.mtimeMs, text: redact(f.text), cut: f.cut });
    } catch {
      /* none */
    }
  };
  tryF(path.join(C.CLAUDE_DIR, 'CLAUDE.md'), t('Global (~/.claude)'));
  const dirs = [];
  if (s.project) dirs.push(s.project);
  // subfolders between the project root and the folder Claude works in
  if (s.cwd && s.project && s.cwd !== s.project && path.resolve(s.cwd).startsWith(path.resolve(s.project))) {
    for (let d = path.resolve(s.cwd); d.length > path.resolve(s.project).length; d = path.dirname(d)) dirs.push(d);
  }
  for (const d of dirs) {
    const rel = s.project ? path.relative(s.project, d) : '';
    tryF(path.join(d, 'CLAUDE.md'), rel ? rel + '/' : t('Project'));
    tryF(path.join(d, '.claude', 'CLAUDE.md'), (rel ? rel + '/' : '') + '.claude');
    tryF(path.join(d, 'CLAUDE.local.md'), (rel ? rel + '/' : '') + 'lokalno');
  }
  return out;
}
module.exports = { memoryFiles };
