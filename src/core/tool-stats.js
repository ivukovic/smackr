'use strict';
// Tool statistics per project: daily buckets, the last 14 days are kept (stats.json).
const fs = require('fs');
const path = require('path');
const C = require('../config');

const now = () => C.clock.now();
const FILE = () => path.join(C.DATA_DIR, 'stats.json');
let stats = {}; // project -> day (YYYY-MM-DD) -> tool -> { n, err, dur, durN }
const dayKey = t => new Date(t).toISOString().slice(0, 10);
function statTool(project, tool, what, dur) {
  const d = dayKey(now());
  const p = stats[project] || (stats[project] = {});
  const day = p[d] || (p[d] = {});
  const x = day[tool] || (day[tool] = { n: 0, err: 0, dur: 0, durN: 0 });
  if (what === 'n') x.n++;
  if (what === 'err') x.err++;
  if (dur != null && dur >= 0 && dur < 3600e3) {
    x.dur += dur;
    x.durN++;
  }
}
// totals per tool for a project over the last N days
function toolStats(days = 7) {
  const cutoff = dayKey(now() - (days - 1) * 86400e3);
  const out = {};
  for (const [proj, byDay] of Object.entries(stats)) {
    const agg = {};
    for (const [d, tools] of Object.entries(byDay)) {
      if (d < cutoff) continue;
      for (const [tool, x] of Object.entries(tools)) {
        const a = agg[tool] || (agg[tool] = { n: 0, err: 0, dur: 0, durN: 0 });
        a.n += x.n;
        a.err += x.err;
        a.dur += x.dur;
        a.durN += x.durN;
      }
    }
    const list = Object.entries(agg)
      .map(([tool, a]) => ({ tool, n: a.n, err: a.err, errRate: a.n ? a.err / a.n : 0, avgMs: a.durN ? a.dur / a.durN : null }))
      .sort((a, b) => b.n - a.n);
    if (list.length) out[proj] = { tools: list, calls: list.reduce((s, x) => s + x.n, 0), errors: list.reduce((s, x) => s + x.err, 0) };
  }
  return out;
}
function pruneStats() {
  const cutoff = dayKey(now() - 14 * 86400e3);
  for (const byDay of Object.values(stats)) for (const d of Object.keys(byDay)) if (d < cutoff) delete byDay[d];
}

function load() {
  try {
    stats = JSON.parse(fs.readFileSync(FILE(), 'utf8')) || {};
  } catch {
    stats = {};
  }
}
function save() {
  pruneStats();
  fs.writeFileSync(FILE(), JSON.stringify(stats), { mode: 0o600 });
}
module.exports = {
  statTool,
  toolStats,
  load,
  save,
  reset() {
    stats = {};
  },
};
