'use strict';
// Usage from transcripts, limits from the status line, and the forecast of when the limit is hit.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { sandbox, useSandbox, cleanup } = require('./helpers');

const sb = sandbox('usage');
useSandbox(sb);
const C = require('../src/config');
const usage = require('../src/core/usage');
const hooks = require('../src/hook/install');
const { ownLine } = require('../src/hook/statusline');

let T = Date.parse('2026-11-28T12:00:00Z');
C.clock.now = () => T;
const PDIR = path.join(C.CLAUDE_DIR, 'projects');
const iso = ms => new Date(ms).toISOString();
const rec = o =>
  JSON.stringify({
    type: 'assistant',
    timestamp: iso(o.t),
    sessionId: o.sid || 's1',
    cwd: o.cwd || '/w/shop',
    requestId: o.req || 'r' + o.id,
    isSidechain: !!o.side,
    agentId: o.agentId,
    message: {
      id: 'msg_' + o.id,
      model: o.model || 'claude-opus-4-7',
      usage: {
        input_tokens: o.in || 0,
        output_tokens: o.out || 0,
        cache_creation_input_tokens: o.cw || 0,
        cache_read_input_tokens: o.cr || 0,
      },
    },
  });
function write(rel, lines) {
  const f = path.join(PDIR, rel);
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(f, lines.join('\n') + '\n');
  return f;
}

test.beforeEach(() => {
  usage.reset();
  cleanup(PDIR);
  usage.configure({ projectRoot: c => c, agentName: () => null });
});

test('sums by project and agent, without duplicates and without cache reads', () => {
  write('-w-shop/s1.jsonl', [
    JSON.stringify({ type: 'user', timestamp: iso(T - 60e3), message: { role: 'user', content: 'x' } }),
    rec({ id: 1, t: T - 10 * 60e3, in: 100, out: 200, cw: 50, cr: 9999 }),
    rec({ id: 1, t: T - 10 * 60e3, in: 100, out: 200, cw: 50, cr: 9999 }), // same message.id = another content block → not counted twice
    rec({ id: 2, t: T - 5 * 60e3, in: 10, out: 40 }),
    rec({ id: 3, t: T - 4 * 60e3, out: 300, side: true, agentId: 'agentA' }), // old format: subagent in the same file
    '{broken line',
    rec({ id: 4, t: T - 9 * 86400e3, out: 99999 }), // older than 8 days
  ]);
  write('-w-shop/s1/subagents/agent-agentB.jsonl', [rec({ id: 5, t: T - 3 * 60e3, out: 1000, side: true })]);
  write('-w-luna/s2.jsonl', [rec({ id: 6, sid: 's2', cwd: '/w/luna', t: T - 2 * 3600e3, out: 500 })]);
  usage.scan(true);
  const r = usage.report();
  const shop = r.projects.find(p => p.project === '/w/shop');
  assert.equal(shop.week, 350 + 50 + 300 + 1000);
  assert.equal(r.projects.find(p => p.project === '/w/luna').week, 500);
  assert.deepEqual(shop.agents.map(a => a.id).sort(), ['main', 'sub:agentA', 'sub:agentB']);
  assert.equal(shop.agents.find(a => a.id === 'main').msgs, 2);
  assert.equal(r.week.total, 2200);
  assert.equal(r.projects[0].project, '/w/shop', 'sorted by usage in 5 h');
  assert.equal(r.hours.length, 24);
});

test('incremental reading: only new lines, an unfinished line waits', () => {
  const f = write('-w-a/s.jsonl', [rec({ id: 10, t: T - 60e3, out: 100 })]);
  usage.scan(true);
  const half = rec({ id: 11, t: T - 30e3, out: 50 });
  fs.appendFileSync(f, half.slice(0, 40));
  usage.scan(true);
  assert.equal(usage.report().week.total, 100);
  fs.appendFileSync(f, half.slice(40) + '\n');
  usage.scan(true);
  assert.equal(usage.report().week.total, 150);
});

test('forecast: limit before the reset', () => {
  const reset = T + 2 * 3600e3;
  for (let i = 0; i <= 20; i += 2) {
    T += 2 * 60e3;
    usage.setLimits({
      rate_limits: {
        five_hour: { used_percentage: 20 + i, resets_at: Math.floor(reset / 1000) },
        seven_day: { used_percentage: 30, resets_at: iso(T + 3 * 86400e3) },
      },
    });
  }
  const L = usage.report().limits;
  assert.equal(L.five.pct, 40);
  assert.ok(Math.abs(L.five.ratePerHour - 60) < 1, 'grows 1% a minute = 60% an hour: ' + L.five.ratePerHour);
  assert.equal(L.five.before, true);
  assert.ok(Math.abs(L.five.etaMs - 3600e3) < 2 * 60e3, 'about 60 min left');
  assert.equal(L.seven.pct, 30);
  // week: average since the start of the window (4 days, 30% used) → ~0.31%/h, does not jump on short slopes
  assert.ok(Math.abs(L.seven.ratePerHour - 30 / (4 * 24)) < 0.01, String(L.seven.ratePerHour));
  assert.equal(L.seven.before, false);
});

test('forecast: you make it to the reset (slow rate) and "not enough data"', () => {
  const reset = T + 3600e3;
  usage.setLimits({ rate_limits: { five_hour: { used_percentage: 50, resets_at: reset } } });
  assert.equal(usage.report().limits.five.ratePerHour, null, 'one sample is not enough');
  for (let i = 1; i <= 5; i++) {
    T += 2 * 60e3;
    usage.setLimits({ rate_limits: { five_hour: { used_percentage: 50 + i * 0.5, resets_at: reset } } });
  }
  const f = usage.report().limits.five;
  assert.equal(f.before, false);
  assert.ok(f.pctAtReset > 52 && f.pctAtReset < 70, String(f.pctAtReset));
});

test('remaining tokens: estimate from usage in the window and the percentage', () => {
  write('-w-x/s.jsonl', [rec({ id: 20, t: T - 30 * 60e3, out: 250000 })]);
  usage.setLimits({ rate_limits: { five_hour: { used_percentage: 25, resets_at: T + 4 * 3600e3 } } });
  usage.scan(true);
  const w = usage.report().window;
  assert.equal(w.total, 250000);
  assert.equal(Math.round(w.capacity), 1000000);
  assert.equal(Math.round(w.remaining), 750000);
});

test('resets_at in seconds, milliseconds and ISO form', () => {
  assert.equal(usage.toMs(1738425600), 1738425600000);
  assert.equal(usage.toMs(1738425600000), 1738425600000);
  assert.equal(usage.toMs('2025-02-01T16:00:00Z'), 1738425600000);
  assert.equal(usage.toMs(null), null);
  assert.equal(usage.setLimits({ session_id: 'x' }), false, 'no change without rate_limits');
});

test('status line: wraps the existing one and restores it on removal', () => {
  const F = C.SETTINGS_FILE;
  fs.writeFileSync(F, JSON.stringify({ model: 'opus', statusLine: { type: 'command', command: '~/.claude/my-status.sh', padding: 0 } }));
  hooks.writeStatusline(true);
  let cfg = JSON.parse(fs.readFileSync(F, 'utf8'));
  assert.ok(hooks.isRadarStatus(cfg.statusLine.command));
  assert.equal(cfg.statusLine.padding, 0);
  assert.equal(hooks.statuslineStatus().wraps, '~/.claude/my-status.sh');
  hooks.writeStatusline(true); // again: must not remember itself as the "original"
  assert.equal(hooks.statuslineStatus().wraps, '~/.claude/my-status.sh');
  hooks.writeStatusline(false);
  cfg = JSON.parse(fs.readFileSync(F, 'utf8'));
  assert.deepEqual(cfg.statusLine, { type: 'command', command: '~/.claude/my-status.sh', padding: 0 });
  assert.equal(cfg.model, 'opus');
  fs.writeFileSync(F, '{}');
  hooks.writeStatusline(true);
  hooks.writeStatusline(false);
  assert.equal(JSON.parse(fs.readFileSync(F, 'utf8')).statusLine, undefined);
});

test('Smackr status line when you do not have your own', () => {
  const l = ownLine({
    model: { display_name: 'Opus' },
    context_window: { used_percentage: 22.4 },
    rate_limits: { five_hour: { used_percentage: 34.2, resets_at: 1738425600 }, seven_day: { used_percentage: 12 } },
  });
  assert.match(l, /Opus · 5h 34% ↺\d\d:\d\d · 7d 12% · ctx 22%/);
  assert.equal(ownLine(null), '◉ Smackr');
});
