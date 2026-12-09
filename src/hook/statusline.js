'use strict';
// "statusline" mode: Claude Code calls it on every status line refresh and sends JSON with the limits.
// Smackr reads the limits along the way; the screen keeps your status line (if you have one) or a short Smackr one.
const fs = require('fs');
const path = require('path');
const http = require('http');
const cp = require('child_process');
const C = require('../config');

function ownLine(p) {
  const rl = (p && p.rate_limits) || {};
  const parts = [];
  const f = rl.five_hour,
    w = rl.seven_day;
  const ok = v => v !== null && v !== undefined && v !== '' && Number.isFinite(Number(v));
  if (f && ok(f.used_percentage)) {
    let r = '';
    const ms = f.resets_at ? (Number(f.resets_at) < 1e12 ? Number(f.resets_at) * 1000 : Number(f.resets_at) || Date.parse(f.resets_at)) : 0;
    if (ms) r = ' ↺' + new Date(ms).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
    parts.push('5h ' + Math.round(f.used_percentage) + '%' + r);
  }
  if (w && ok(w.used_percentage)) parts.push('7d ' + Math.round(w.used_percentage) + '%');
  const ctx = p && p.context_window && p.context_window.used_percentage;
  if (ok(ctx)) parts.push('ctx ' + Math.round(ctx) + '%');
  const model = p && p.model && (p.model.display_name || p.model.id);
  return '◉ Smackr' + (model ? ' · ' + model : '') + (parts.length ? ' · ' + parts.join(' · ') : '');
}

function run() {
  const chunks = [];
  let posted = false,
    printed = false;
  const done = () => {
    if (posted && printed) process.exit(0);
  };
  setTimeout(() => process.exit(0), 3000).unref();
  process.stdin.on('data', c => chunks.push(c));
  process.stdin.on('error', () => {
    posted = printed = true;
    done();
  });
  process.stdin.on('end', () => {
    const raw = Buffer.concat(chunks);
    let p = null;
    try {
      p = JSON.parse(raw.toString('utf8').replace(/^﻿/, ''));
    } catch {
      /* ignore */
    }
    // 1) send Smackr only what it needs (limits, context, model) — no transcript, no paths
    if (p) {
      const body = Buffer.from(
        JSON.stringify({
          session_id: p.session_id,
          rate_limits: p.rate_limits,
          context_window: p.context_window && { used_percentage: p.context_window.used_percentage },
          model: p.model,
          cost: p.cost && { total_cost_usd: p.cost.total_cost_usd },
        }),
      );
      const req = http.request(
        {
          host: '127.0.0.1',
          port: C.PORT,
          path: '/status',
          method: 'POST',
          timeout: 400,
          headers: { 'content-type': 'application/json', 'content-length': body.length },
        },
        res => {
          res.resume();
          res.on('end', () => {
            posted = true;
            done();
          });
        },
      );
      req.on('error', () => {
        posted = true;
        done();
      });
      req.on('timeout', () => {
        req.destroy();
        posted = true;
        done();
      });
      req.end(body);
    } else posted = true;
    // 2) show your original status line (if there is one), otherwise Smackr's
    let orig = null;
    try {
      orig = JSON.parse(fs.readFileSync(path.join(C.DATA_DIR, 'statusline-orig.json'), 'utf8'));
    } catch {
      /* none */
    }
    if (orig && orig.command) {
      const r = cp.spawnSync(orig.command, { shell: true, input: raw, encoding: 'utf8', timeout: 2500, windowsHide: true });
      process.stdout.write(r.stdout || '');
    } else process.stdout.write(ownLine(p) + '\n');
    printed = true;
    done();
  });
}

module.exports = { run, ownLine };
