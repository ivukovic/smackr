'use strict';
// Git insight per session: branch, worktree, changes, +/− lines, commits in the session, diff and output per project.
// Read-only (git status / diff / log), never changes the repo. Paths come only from known sessions.
const cp = require('child_process');
const { redact } = require('./redact');

const cache = new Map(); // key -> { t, v }
const TTL = 8000;

function run(cwd, args, { timeout = 5000, max = 4 * 1024 * 1024 } = {}) {
  return new Promise(resolve => {
    cp.execFile(
      'git',
      ['-C', cwd, '-c', 'core.quotepath=off', '--no-pager', ...args],
      { timeout, maxBuffer: max, windowsHide: true, encoding: 'utf8', env: { ...process.env, GIT_OPTIONAL_LOCKS: '0', LC_ALL: 'C' } },
      (err, stdout) => resolve(err ? null : stdout),
    );
  });
}
async function cached(key, fn, ttl = TTL) {
  const c = cache.get(key);
  if (c && Date.now() - c.t < ttl) return c.v;
  const v = await fn();
  cache.set(key, { t: Date.now(), v });
  if (cache.size > 500) cache.clear();
  return v;
}
function parseShortstat(s) {
  const m = { files: 0, add: 0, del: 0 };
  if (!s) return m;
  const f = /(\d+) files? changed/.exec(s),
    a = /(\d+) insertions?\(\+\)/.exec(s),
    d = /(\d+) deletions?\(-\)/.exec(s);
  if (f) m.files = +f[1];
  if (a) m.add = +a[1];
  if (d) m.del = +d[1];
  return m;
}

// repo state for one session
async function info(cwd, sinceMs) {
  if (!cwd) return null;
  return cached('i|' + cwd + '|' + Math.floor((sinceMs || 0) / 60000), async () => {
    const top = ((await run(cwd, ['rev-parse', '--show-toplevel'])) || '').trim();
    if (!top) return null;
    const [branch, gitDir, common, status, stat, ab, log] = await Promise.all([
      run(cwd, ['rev-parse', '--abbrev-ref', 'HEAD']),
      run(cwd, ['rev-parse', '--git-dir']),
      run(cwd, ['rev-parse', '--git-common-dir']),
      run(cwd, ['status', '--porcelain=v1', '-uall']),
      run(cwd, ['diff', 'HEAD', '--shortstat']),
      run(cwd, ['rev-list', '--left-right', '--count', '@{upstream}...HEAD']),
      sinceMs
        ? run(cwd, ['log', '--since=' + new Date(sinceMs).toISOString(), '--pretty=format:%h%x09%ct%x09%s', '--shortstat', '-n', '30'])
        : null,
    ]);
    const files = (status || '')
      .split('\n')
      .filter(Boolean)
      .map(l => ({ st: l.slice(0, 2).trim() || '?', path: l.slice(3) }));
    const commits = [];
    if (log) {
      let cur = null;
      for (const l of log.split('\n')) {
        const m = /^([0-9a-f]{4,40})\t(\d+)\t(.*)$/.exec(l);
        if (m) {
          cur = { hash: m[1], t: +m[2] * 1000, subject: redact(m[3]).slice(0, 160), add: 0, del: 0 };
          commits.push(cur);
        } else if (cur && /changed/.test(l)) {
          const s = parseShortstat(l);
          cur.add = s.add;
          cur.del = s.del;
        }
      }
    }
    const abm = /^(\d+)\s+(\d+)/.exec((ab || '').trim());
    const d = parseShortstat(stat);
    const g = String(gitDir || '').trim(),
      c = String(common || '').trim();
    return {
      root: top,
      branch: (branch || '').trim() || 'HEAD',
      worktree: !!(g && c && g !== c && !/^\.git\/?$/.test(g)),
      changed: files.length,
      untracked: files.filter(f => f.st === '??').length,
      add: d.add,
      del: d.del,
      files: files.slice(0, 60),
      behind: abm ? +abm[1] : null,
      ahead: abm ? +abm[2] : null,
      commits,
      commitAdd: commits.reduce((a, x) => a + x.add, 0),
      commitDel: commits.reduce((a, x) => a + x.del, 0),
    };
  });
}

// working-copy diff against HEAD (+ list of new files), redacted and capped
async function diff(cwd) {
  if (!cwd) return null;
  return cached(
    'd|' + cwd,
    async () => {
      const top = ((await run(cwd, ['rev-parse', '--show-toplevel'])) || '').trim();
      if (!top) return null;
      const [d, untracked] = await Promise.all([
        run(cwd, ['diff', 'HEAD', '--no-color', '--no-ext-diff', '--unified=3', '--find-renames'], { max: 8 * 1024 * 1024 }),
        run(cwd, ['ls-files', '--others', '--exclude-standard']),
      ]);
      let text = d || '';
      const LIMIT = 400 * 1024;
      const truncated = text.length > LIMIT;
      if (truncated) text = text.slice(0, LIMIT);
      return { text: redact(text), truncated, untracked: (untracked || '').split('\n').filter(Boolean).slice(0, 100) };
    },
    4000,
  );
}

// output per project: commits in the last N days (your git identity), +/− lines
async function impact(root, days = 7) {
  if (!root) return null;
  return cached(
    'm|' + root + '|' + days,
    async () => {
      const email = ((await run(root, ['config', 'user.email'])) || '').trim();
      const args = ['log', '--since=' + days + '.days', '--no-merges', '--pretty=format:@%h', '--shortstat'];
      if (email) args.push('--author=' + email);
      const out = await run(root, args, { timeout: 8000 });
      if (out === null) return null;
      let commits = 0,
        add = 0,
        del = 0;
      for (const l of out.split('\n')) {
        if (l.startsWith('@')) commits++;
        else if (/changed/.test(l)) {
          const s = parseShortstat(l);
          add += s.add;
          del += s.del;
        }
      }
      return { commits, add, del, author: email };
    },
    60000,
  );
}

module.exports = {
  info,
  diff,
  impact,
  parseShortstat,
  _run: run,
  reset() {
    cache.clear();
  },
};
