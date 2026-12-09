'use strict';
// Token usage from Claude Code transcripts (~/.claude/projects/**/*.jsonl) + real limits from the status line.
// Transcripts are read incrementally (only new bytes), locally and read-only.
const fs = require('fs');
const path = require('path');
const C = require('../config');

const PROJECTS = () => path.join(C.CLAUDE_DIR, 'projects');
const KEEP_MS = 8 * 24 * 3600e3; // keep the last 8 days
const H5 = 5 * 3600e3;
let projectRootFn = cwd => cwd || 'unknown';
/** @type {(sid: string, agentId: string) => string|null} */
let agentNameFn = () => null;

const files = new Map(); // path -> { size, offset, partial, sessionId }
const seen = new Set(); // dedupe: message.id + requestId (several lines per message share the same usage)
let entries = []; // { t, sid, cwd, agent, model, in, out, cw, cr }
let lastScan = 0;

// ---------- real limits from Claude Code (status line) ----------
const limits = { five: null, seven: null, at: 0 };
const samples = []; // { t, five, seven } — for the rate at which the percentage grows
const sessionsCtx = new Map(); // sid -> { ctx, model, cost, t }

function setLimits(p, t = C.clock.now()) {
  const rl = p && p.rate_limits;
  if (p && p.session_id) {
    sessionsCtx.set(String(p.session_id), {
      ctx: num(p.context_window && p.context_window.used_percentage),
      model: (p.model && (p.model.display_name || p.model.id)) || '',
      cost: num(p.cost && p.cost.total_cost_usd),
      t,
    });
  }
  if (!rl || typeof rl !== 'object') return false;
  const win = w => (w && isFinite(Number(w.used_percentage)) ? { pct: Number(w.used_percentage), resetsAt: toMs(w.resets_at) } : null);
  const five = win(rl.five_hour),
    seven = win(rl.seven_day);
  if (!five && !seven) return false;
  if (five) limits.five = five;
  if (seven) limits.seven = seven;
  limits.at = t;
  const last = samples[samples.length - 1];
  if (!last || t - last.t > 20e3 || (five && last.five !== five.pct)) {
    samples.push({ t, five: five ? five.pct : null, seven: seven ? seven.pct : null });
    while (samples.length && t - samples[0].t > 8 * 24 * 3600e3) samples.shift();
    if (samples.length > 5000) samples.splice(0, samples.length - 5000);
  }
  return true;
}
const num = v => (v === undefined || v === null || !isFinite(Number(v)) ? null : Number(v));
// resets_at arrives as unix seconds, milliseconds or an ISO string
function toMs(v) {
  if (v === undefined || v === null || v === '') return null;
  if (typeof v === 'number') return v < 1e12 ? v * 1000 : v;
  const n = Number(v);
  if (isFinite(n)) return n < 1e12 ? n * 1000 : n;
  const d = Date.parse(v);
  return isFinite(d) ? d : null;
}

// ---------- reading transcripts ----------
function walk(dir, out, depth = 0) {
  let list;
  try {
    list = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const d of list) {
    const p = path.join(dir, d.name);
    if (d.isDirectory() && depth < 4) walk(p, out, depth + 1);
    else if (d.isFile() && d.name.endsWith('.jsonl')) out.push(p);
  }
}
const texts = new Map(); // sid -> [{ t, agent, text }] — Claude's text replies for the conversation
const seenText = new Set();
function captureText(o, m, file) {
  if (!Array.isArray(m.content)) return;
  const txt = m.content
    .filter(c => c && c.type === 'text' && c.text)
    .map(c => c.text)
    .join('\n')
    .trim();
  if (!txt) return;
  const key = o.uuid || m.id + '|' + txt.length;
  if (seenText.has(key)) return;
  seenText.add(key);
  const t = Date.parse(o.timestamp) || 0;
  if (!t || C.clock.now() - t > KEEP_MS) return;
  const subFile = /[\\/]subagents[\\/]/.test(file);
  const agentId = o.agentId || (subFile ? path.basename(file, '.jsonl').replace(/^agent-/, '') : '');
  const sid = String(o.sessionId || '');
  let list = texts.get(sid);
  if (!list) texts.set(sid, (list = []));
  list.push({ t, agent: subFile || o.isSidechain ? 'sub:' + (agentId || 'subagent') : 'main', text: redactText(txt) });
  if (list.length > 150) list.splice(0, list.length - 150);
}
// reply: mask secrets, shorten to a sensible length, keep line breaks
function redactText(t) {
  const r = require('./redact').redact(t);
  return r.length > 1500 ? r.slice(0, 1499) + '…' : r;
}

function parseLine(line, file) {
  if (!line || line.indexOf('"usage"') < 0) return;
  let o;
  try {
    o = JSON.parse(line);
  } catch {
    return;
  }
  const m = o && o.message;
  if (!o || o.type !== 'assistant' || !m || !m.usage) return;
  captureText(o, m, file);
  const key = (m.id || '') + '|' + (o.requestId || '') || o.uuid;
  if (key !== '|') {
    if (seen.has(key)) return;
    seen.add(key);
  }
  const t = Date.parse(o.timestamp) || 0;
  if (!t || C.clock.now() - t > KEEP_MS) return;
  const u = m.usage;
  // subagent: separate transcript (…/subagents/agent-*.jsonl) or an isSidechain record
  const subFile = /[\\/]subagents[\\/]/.test(file);
  const isSub = subFile || o.isSidechain === true;
  const agentId = o.agentId || (subFile ? path.basename(file, '.jsonl').replace(/^agent-/, '') : '');
  entries.push({
    t,
    sid: String(o.sessionId || ''),
    cwd: String(o.cwd || ''),
    agent: isSub ? 'sub:' + (agentId || 'subagent') : 'main',
    model: String(m.model || ''),
    in: +u.input_tokens || 0,
    out: +u.output_tokens || 0,
    cw: +u.cache_creation_input_tokens || 0,
    cr: +u.cache_read_input_tokens || 0,
  });
}
function readNew(file, st) {
  let f = files.get(file);
  if (!f || st.size < f.offset) f = { offset: 0, partial: '' }; // new or truncated file
  if (st.size === f.offset) {
    files.set(file, f);
    return;
  }
  const fd = fs.openSync(file, 'r');
  try {
    const len = Math.min(st.size - f.offset, 64 * 1024 * 1024);
    const buf = Buffer.alloc(len);
    fs.readSync(fd, buf, 0, len, f.offset);
    f.offset += len;
    const text = f.partial + buf.toString('utf8');
    const lines = text.split('\n');
    f.partial = lines.pop(); // an unfinished last line waits for the next read
    for (const l of lines) parseLine(l, file);
  } finally {
    fs.closeSync(fd);
  }
  files.set(file, f);
}
function scan(force, minInterval = 10e3) {
  const t = C.clock.now();
  if (!force && t - lastScan < minInterval) return;
  lastScan = t;
  const list = [];
  walk(PROJECTS(), list);
  for (const file of list) {
    let st;
    try {
      st = fs.statSync(file);
    } catch {
      continue;
    }
    if (t - st.mtimeMs > KEEP_MS && !files.has(file)) continue;
    try {
      readNew(file, st);
    } catch {
      /* locked or deleted file */
    }
  }
  entries = entries.filter(e => t - e.t <= KEEP_MS);
  if (seen.size > 400000) seen.clear();
}

// ---------- calculations ----------
const tok = e => e.in + e.out + e.cw; // "effective" tokens (without cache reads)
const sumOf = list =>
  list.reduce(
    (a, e) => {
      a.in += e.in;
      a.out += e.out;
      a.cw += e.cw;
      a.cr += e.cr;
      a.msgs++;
      return a;
    },
    { in: 0, out: 0, cw: 0, cr: 0, msgs: 0 },
  );
const total = s => s.in + s.out + s.cw;

// rate of percentage growth (linear regression over the last ~45 min) → when the limit is hit
function projectPct(key, win, t) {
  if (!win) return null;
  const pts = samples.filter(
    s => s[key] !== null && t - s.t <= 45 * 60e3 && (!win.resetsAt || s.t > win.resetsAt - (key === 'five' ? H5 : 7 * 24 * 3600e3)),
  );
  const out = { pct: win.pct, resetsAt: win.resetsAt, ratePerHour: null, etaMs: null, hitsAt: null, before: null, pctAtReset: null };
  // 5 h: current rate (last ~45 min). Week: average since the start of the weekly window — steadier over days.
  const weekStart = key === 'seven' && win.resetsAt ? win.resetsAt - 7 * 24 * 3600e3 : null;
  let perMs = null;
  if (weekStart && t - weekStart > 3600e3) perMs = win.pct / (t - weekStart);
  else if (pts.length >= 2 && pts[pts.length - 1].t - pts[0].t >= 3 * 60e3) {
    const n = pts.length,
      mx = pts.reduce((a, p) => a + p.t, 0) / n,
      my = pts.reduce((a, p) => a + p[key], 0) / n;
    let sxy = 0,
      sxx = 0;
    for (const p of pts) {
      sxy += (p.t - mx) * (p[key] - my);
      sxx += (p.t - mx) ** 2;
    }
    perMs = sxx ? sxy / sxx : 0;
  }
  if (perMs !== null) {
    out.ratePerHour = Math.max(0, perMs * 3600e3);
    if (perMs > 0 && win.pct < 100) {
      out.etaMs = (100 - win.pct) / perMs;
      out.hitsAt = t + out.etaMs;
      out.before = win.resetsAt ? out.hitsAt < win.resetsAt : null;
      if (win.resetsAt) out.pctAtReset = Math.min(100, win.pct + perMs * Math.max(0, win.resetsAt - t));
    } else if (win.resetsAt) out.pctAtReset = win.pct;
  }
  return out;
}

function report() {
  scan();
  const t = C.clock.now();
  const fiveStart = limits.five && limits.five.resetsAt ? limits.five.resetsAt - H5 : t - H5;
  const dayStart = new Date(t);
  dayStart.setHours(0, 0, 0, 0);
  const in5 = entries.filter(e => e.t >= fiveStart);
  const today = entries.filter(e => e.t >= dayStart.getTime());
  const last30 = entries.filter(e => t - e.t <= 30 * 60e3);
  const s5 = sumOf(in5);

  // projects → agents
  const projects = new Map();
  for (const e of entries) {
    const root = projectRootFn(e.cwd);
    let p = projects.get(root);
    if (!p)
      projects.set(
        root,
        (p = {
          project: root,
          name: baseName(root),
          five: 0,
          today: 0,
          week: 0,
          last30: 0,
          lastAt: 0,
          sessions: new Set(),
          agents: new Map(),
          models: {},
        }),
      );
    const v = tok(e);
    p.week += v;
    if (e.t >= fiveStart) p.five += v;
    if (e.t >= dayStart.getTime()) p.today += v;
    if (t - e.t <= 30 * 60e3) p.last30 += v;
    p.lastAt = Math.max(p.lastAt, e.t);
    p.sessions.add(e.sid);
    p.models[e.model] = (p.models[e.model] || 0) + v;
    const ak = e.agent === 'main' ? 'main' : e.agent;
    let a = p.agents.get(ak);
    if (!a)
      p.agents.set(
        ak,
        (a = {
          id: ak,
          name: ak === 'main' ? 'Claude (main)' : agentNameFn(e.sid, ak.slice(4)) || 'subagent ' + ak.slice(4, 12),
          five: 0,
          week: 0,
          msgs: 0,
          lastAt: 0,
          sub: ak !== 'main',
        }),
      );
    a.week += v;
    if (e.t >= fiveStart) a.five += v;
    a.msgs++;
    a.lastAt = Math.max(a.lastAt, e.t);
  }
  const projList = [...projects.values()]
    .map(p => ({
      ...p,
      sessions: p.sessions.size,
      agents: [...p.agents.values()].sort((a, b) => b.five - a.five || b.week - a.week),
      topModel: Object.entries(p.models).sort((a, b) => b[1] - a[1])[0]?.[0] || '',
    }))
    .sort((a, b) => b.five - a.five || b.week - a.week);

  // chart: last 24 h by hour, top 5 projects
  const top = projList.slice(0, 5).map(p => p.project);
  const hours = [];
  for (let i = 23; i >= 0; i--) {
    const start = Math.floor((t - i * 3600e3) / 3600e3) * 3600e3;
    const by = {};
    let other = 0;
    for (const e of entries)
      if (e.t >= start && e.t < start + 3600e3) {
        const r = projectRootFn(e.cwd);
        if (top.includes(r)) by[r] = (by[r] || 0) + tok(e);
        else other += tok(e);
      }
    hours.push({ start, by, other });
  }

  const burnPerMin = total(sumOf(last30)) / 30;
  const five = projectPct('five', limits.five, t);
  const seven = projectPct('seven', limits.seven, t);
  // estimate of remaining tokens: tokens in this 5-hour window / percentage used
  let remaining5 = null,
    capacity5 = null;
  if (limits.five && limits.five.pct >= 3 && total(s5) > 0) {
    capacity5 = total(s5) / (limits.five.pct / 100);
    remaining5 = Math.max(0, capacity5 - total(s5));
  }
  // without real limits: estimate from the token rate against the largest 5-hour window so far
  let tokenEta = null;
  if (!limits.five && burnPerMin > 0) {
    const maxBlock = maxFiveHourBlock();
    if (maxBlock > total(s5)) tokenEta = { cap: maxBlock, etaMs: ((maxBlock - total(s5)) / burnPerMin) * 60e3 };
  }
  return {
    now: t,
    scannedFiles: files.size,
    entries: entries.length,
    limits: { five, seven, at: limits.at, stale: limits.at ? t - limits.at > 15 * 60e3 : true },
    window: { start: fiveStart, tokens: s5, total: total(s5), remaining: remaining5, capacity: capacity5 },
    today: { total: total(sumOf(today)) },
    week: { total: total(sumOf(entries)) },
    burnPerMin,
    tokenEta,
    projects: projList,
    hours,
    top,
  };
}
function maxFiveHourBlock() {
  const sorted = [...entries].sort((a, b) => a.t - b.t);
  let best = 0,
    i = 0,
    acc = 0;
  for (let j = 0; j < sorted.length; j++) {
    acc += tok(sorted[j]);
    while (sorted[j].t - sorted[i].t > H5) {
      acc -= tok(sorted[i]);
      i++;
    }
    best = Math.max(best, acc);
  }
  return best;
}
const baseName = p =>
  p
    ? String(p)
        .replace(/[\\/]+$/, '')
        .split(/[\\/]/)
        .pop() || p
    : 'unknown';

// tokens of one session (input + output + cache writes; cache reads are not counted)
function sessionTokens(sid) {
  scan(false, 15e3);
  let n = 0;
  for (const e of entries) if (e.sid === sid) n += (e.in || 0) + (e.out || 0) + (e.cw || 0);
  return n;
}
const fiveNow = () => (limits.five ? { ...limits.five } : null);
function contextFor(sid) {
  return sessionsCtx.get(String(sid)) || null;
}
/** @param {{ projectRoot?: (cwd: string) => string, agentName?: (sid: string, agentId: string) => string|null }} [o] */
function configure({ projectRoot, agentName } = {}) {
  if (projectRoot) projectRootFn = projectRoot;
  if (agentName) agentNameFn = agentName;
}
function reset() {
  texts.clear();
  seenText.clear();
  files.clear();
  seen.clear();
  entries = [];
  lastScan = 0;
  limits.five = limits.seven = null;
  limits.at = 0;
  samples.length = 0;
  sessionsCtx.clear();
}

module.exports = {
  sessionTokens,
  fiveNow,
  texts: sid => (texts.get(String(sid)) || []).slice(),
  scan,
  report,
  setLimits,
  configure,
  reset,
  contextFor,
  toMs,
  _samples: samples,
};
