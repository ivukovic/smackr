'use strict';
// Launching Claude from Smackr (from the phone): `claude -p` in a known project, optionally in a new git worktree.
// Security: off until you turn it on; only projects Smackr already knows; the task goes through stdin (never on the command line);
// all arguments are fixed (UUID, mode); tools that change anything need your approval in Smackr (PreToolUse).
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const cp = require('child_process');
const C = require('../config');
const { t } = require('../i18n');
const log = require('../log');

const FILE = () => path.join(C.DATA_DIR, 'launch.json');
const RUNS = () => path.join(C.DATA_DIR, 'runs.json');
const DEF = { enabled: false, maxRuns: 4 };
const MODES = { ask: 'default', edits: 'acceptEdits', plan: 'plan' };
const runs = new Map(); // sid -> { sid, cwd, project, mode, worktree, branch, startedAt, pid, running, exit, proc }
/** @type {(run: any) => void} */
let onChange = () => {};

function cfg() {
  try {
    return { ...DEF, ...JSON.parse(fs.readFileSync(FILE(), 'utf8')) };
  } catch {
    return { ...DEF };
  }
}
function update(p) {
  const c = cfg();
  if (p.enabled !== undefined) c.enabled = !!p.enabled;
  fs.mkdirSync(C.DATA_DIR, { recursive: true });
  fs.writeFileSync(FILE(), JSON.stringify(c, null, 2), { mode: 0o600 });
  return c;
}
function loadRuns() {
  try {
    for (const r of JSON.parse(fs.readFileSync(RUNS(), 'utf8'))) if (r && r.sid) runs.set(r.sid, { ...r, running: false, proc: null });
  } catch {
    /* none */
  }
}
function saveRuns() {
  const list = [...runs.values()].slice(-100).map(({ proc, ...r }) => r);
  try {
    fs.mkdirSync(C.DATA_DIR, { recursive: true });
    fs.writeFileSync(RUNS(), JSON.stringify(list), { mode: 0o600 });
  } catch {
    /* nothing */
  }
}

// find claude: SMACKR_CLAUDE or PATH (Windows: claude.exe / claude.cmd)
function findClaude() {
  if (C.env('CLAUDE')) return C.env('CLAUDE');
  const exts = process.platform === 'win32' ? ['.exe', '.cmd', '.bat', ''] : [''];
  const dirs = String(process.env.PATH || '')
    .split(path.delimiter)
    .filter(Boolean);
  if (process.platform === 'win32') dirs.push(path.join(require('os').homedir(), '.local', 'bin'));
  for (const d of dirs)
    for (const e of exts) {
      const f = path.join(d, 'claude' + e);
      try {
        if (fs.statSync(f).isFile()) return f;
      } catch {
        /* keep looking */
      }
    }
  return null;
}

const slug = t =>
  String(t)
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/đ/g, 'd')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 30) || 'task';
function git(cwd, args) {
  return cp
    .execFileSync('git', args, { cwd, encoding: 'utf8', timeout: 20000, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true })
    .trim();
}

// new worktree next to the project: <parent>/<project>.smackr/<slug>-<abcd>, branch smackr/<slug>-<abcd>
function makeWorktree(root, task) {
  const id = slug(task) + '-' + crypto.randomBytes(2).toString('hex');
  const dir = path.join(path.dirname(root), path.basename(root) + '.smackr', id);
  fs.mkdirSync(path.dirname(dir), { recursive: true });
  git(root, ['worktree', 'add', '-b', 'smackr/' + id, dir]);
  return { dir, branch: 'smackr/' + id };
}

function spawnClaude(run, text, resume) {
  const exe = findClaude();
  if (!exe) throw new Error(t('claude not found (install Claude Code or set SMACKR_CLAUDE)'));
  const args = ['-p', '--permission-mode', MODES[run.mode] || 'default'];
  if (resume) args.push('--resume', run.sid);
  else args.push('--session-id', run.sid);
  const isCmd = /\.(cmd|bat)$/i.test(exe);
  // .cmd on Windows needs a shell; the arguments are fixed (UUID and mode) and the task goes through stdin
  const proc = cp.spawn(isCmd ? '"' + exe + '"' : exe, args, {
    cwd: run.cwd,
    shell: isCmd,
    windowsHide: true,
    detached: process.platform !== 'win32',
    env: { ...process.env, SMACKR_LAUNCHED: '1' },
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  const out = fs.createWriteStream(path.join(C.DATA_DIR, 'runs-' + run.sid + '.log'), { flags: 'a', mode: 0o600 });
  out.write('\n=== ' + new Date().toISOString() + (resume ? ' resume' : ' start') + ' ===\n');
  proc.stdout.pipe(out, { end: false });
  proc.stderr.pipe(out, { end: false });
  proc.on('error', e => {
    run.running = false;
    run.error = e.message;
    log.error('Pokretanje Claudea: ' + e.message);
    saveRuns();
    onChange(run);
  });
  proc.on('exit', code => {
    run.running = false;
    run.exit = code;
    run.endedAt = C.clock.now();
    run.proc = null;
    out.end();
    saveRuns();
    onChange(run);
  });
  proc.stdin.end(text);
  Object.assign(run, { proc, pid: proc.pid, running: true, exit: null, error: null });
  saveRuns();
  onChange(run);
  return run;
}

function start({ root, task, mode = 'ask', worktree = false }) {
  const c = cfg();
  if (!c.enabled) throw new Error(t('launching from Smackr is off (turn it on in settings)'));
  task = String(task || '').trim();
  if (!task) throw new Error(t('empty task'));
  if (!MODES[mode]) throw new Error(t('unknown mode'));
  if ([...runs.values()].filter(r => r.running).length >= c.maxRuns)
    throw new Error(t('{n} sessions launched from Smackr are already running', { n: c.maxRuns }));
  if (!fs.existsSync(root)) throw new Error(t('the project folder does not exist'));
  let cwd = root,
    branch = null;
  if (worktree) {
    const w = makeWorktree(root, task);
    cwd = w.dir;
    branch = w.branch;
  }
  const run = {
    sid: crypto.randomUUID(),
    cwd,
    project: root,
    mode,
    worktree: !!worktree,
    branch,
    task: task.slice(0, 300),
    startedAt: C.clock.now(),
  };
  runs.set(run.sid, run);
  return spawnClaude(run, task.slice(0, 20000), false);
}
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/**
 * Any Claude Code session (not only one launched from Smackr) continues as a launched one: `claude -p --resume <id>`.
 * The id must be a UUID and the folder must exist; nothing else from the request reaches the command.
 */
function resumeAny({ sid, cwd, project, task, mode = 'ask' }) {
  sid = String(sid || '');
  if (!UUID.test(sid)) throw new Error(t('not a Claude Code session id'));
  if (!MODES[mode]) throw new Error(t('unknown mode'));
  if (!String(task || '').trim()) throw new Error(t('empty task'));
  const c = cfg();
  if (!c.enabled) throw new Error(t('launching from Smackr is off'));
  if ([...runs.values()].filter(r => r.running).length >= c.maxRuns)
    throw new Error(t('{n} sessions launched from Smackr are already running', { n: c.maxRuns }));
  const run = runs.get(sid);
  if (run) run.mode = mode;
  else {
    if (!cwd || !fs.existsSync(cwd)) throw new Error(t('the folder no longer exists'));
    runs.set(sid, {
      sid,
      cwd,
      project: project || cwd,
      mode,
      worktree: false,
      branch: null,
      task: String(task).slice(0, 300),
      startedAt: C.clock.now(),
      adopted: true,
    });
  }
  try {
    return resume(sid, task);
  } catch (e) {
    if (!run) runs.delete(sid); // not started → it stays an ordinary session
    throw e;
  }
}
function resume(sid, text) {
  const run = runs.get(sid);
  if (!run) throw new Error(t('this session was not launched from Smackr'));
  if (!cfg().enabled) throw new Error(t('launching from Smackr is off'));
  if (run.running) throw new Error(t('Claude is still working'));
  if (!fs.existsSync(run.cwd)) throw new Error(t('the folder no longer exists'));
  return spawnClaude(
    run,
    String(text || '')
      .trim()
      .slice(0, 20000),
    true,
  );
}
function kill(sid) {
  const run = runs.get(sid);
  if (!run || !run.running || !run.proc) return false;
  try {
    if (process.platform === 'win32') cp.execFile('taskkill', ['/pid', String(run.pid), '/T', '/F'], { windowsHide: true }, () => {});
    else process.kill(-run.pid, 'SIGTERM');
  } catch {
    try {
      run.proc.kill();
    } catch {
      /* already finished */
    }
  }
  return true;
}
const get = sid => runs.get(sid) || null;
const isLaunched = sid => runs.has(sid);
const info = sid => {
  const r = runs.get(sid);
  return r ? { running: !!r.running, mode: r.mode, worktree: r.worktree, branch: r.branch, exit: r.exit, error: r.error || null } : null;
};

module.exports = {
  cfg,
  update,
  start,
  resume,
  resumeAny,
  kill,
  get,
  isLaunched,
  info,
  findClaude,
  loadRuns,
  MODES,
  setOnChange(fn) {
    onChange = fn;
  },
  _runs: runs,
  reset() {
    for (const r of runs.values()) if (r.running) kill(r.sid);
    runs.clear();
  },
};
