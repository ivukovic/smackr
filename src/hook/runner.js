'use strict';
// HOOK — Claude Code runs it on every event. It never blocks Claude:
// it does not write to stdout, always exits with 0, gives up after ~1.5 s.
const fs = require('fs');
const http = require('http');
const crypto = require('crypto');
const C = require('../config');

const KEEP = [
  'hook_event_name',
  'session_id',
  'cwd',
  'tool_name',
  'tool_use_id',
  'agent_id',
  'agent_type',
  'notification_type',
  'source',
  'reason',
  'trigger',
  'stop_hook_active',
  'permission_mode',
  'radar_req_id',
  'radar_wait',
  'radar_kind',
  'radar_task_id',
];

// prepare the payload: no tool output; in minimal mode no content at all
function prepare(p, minimal) {
  if (p.tool_name === 'TaskCreate' && p.tool_response !== undefined) {
    let raw = '';
    try {
      raw = typeof p.tool_response === 'string' ? p.tool_response : JSON.stringify(p.tool_response);
    } catch {
      /* nothing */
    }
    const m = /"(?:task_?[iI]d|id)"\s*:\s*"?(\w{1,20})|#(\d{1,9})/.exec(raw);
    if (m) p.radar_task_id = m[1] || m[2];
  }
  if (p.tool_response && typeof p.tool_response === 'object') {
    const r = p.tool_response;
    p.tool_response = {
      is_error: r.is_error === true || r.isError === true || r.success === false || (typeof r.error === 'string' && r.error.length > 0),
    };
  } else if (p.tool_response !== undefined) p.tool_response = {};
  delete p.transcript_path;
  delete p.agent_transcript_path;
  if (!minimal) return p;
  const m = {};
  for (const k of KEEP) if (p[k] !== undefined) m[k] = p[k];
  if (p.tool_input !== undefined)
    m.tool_input_hash = crypto.createHash('sha256').update(JSON.stringify(p.tool_input)).digest('base64url').slice(0, 16);
  if (p.tool_response) m.tool_response = p.tool_response;
  if (p.hook_event_name === 'Notification') m.message = 'waiting for you';
  return m;
}

function mark(ok, err) {
  try {
    fs.mkdirSync(C.DATA_DIR, { recursive: true });
    fs.writeFileSync(C.HOOK_LAST, JSON.stringify({ t: Date.now(), ok, err: err || '' }));
    if (!ok && err) {
      try {
        if (fs.statSync(C.HOOK_ERRLOG).size > 50e3) fs.writeFileSync(C.HOOK_ERRLOG, '');
      } catch {
        /* none */
      }
      fs.appendFileSync(C.HOOK_ERRLOG, new Date().toISOString() + '  ' + err + '\n');
    }
  } catch {
    /* ignore */
  }
}

// long-poll for a decision from Smackr for PermissionRequest
function waitDecision(id, deadline, out) {
  const left = deadline - Date.now();
  if (left <= 0) return out(null);
  const req = http.request(
    {
      host: '127.0.0.1',
      port: C.PORT,
      path: '/api/decision?id=' + encodeURIComponent(id) + '&wait=' + Math.min(25000, left),
      method: 'GET',
      timeout: Math.min(25000, left) + 3000,
    },
    res => {
      let b = '';
      res.on('data', c => (b += c));
      res.on('end', () => {
        let d = null;
        try {
          d = JSON.parse(b);
        } catch {
          /* ignore */
        }
        if (d && d.status !== 'pending' && d.status !== 'unknown') return out(d.out ? d : null);
        if (!d || d.status === 'pending') return waitDecision(id, deadline, out);
        out(null); // expired / answered in the terminal
      });
    },
  );
  req.on('error', () => out(null));
  req.on('timeout', () => {
    req.destroy();
    waitDecision(id, deadline, out);
  });
  req.end();
}

function run() {
  const minimal = /^(1|true|yes)$/i.test(C.env('MINIMAL') || '');
  let done = false;
  const finish = (ok, err) => {
    if (done) return;
    done = true;
    mark(ok, err);
    process.exit(0);
  };
  let killer = setTimeout(() => finish(false, 'timeout (Smackr does not respond)'), 1500);
  killer.unref();
  const chunks = [];
  process.stdin.on('error', () => finish(false, 'stdin is not readable'));
  process.stdin.on('data', c => chunks.push(c));
  process.stdin.on('end', () => {
    let p;
    try {
      p = JSON.parse(Buffer.concat(chunks).toString('utf8').replace(/^﻿/, ''));
    } catch (e) {
      return finish(false, 'invalid JSON from Claude Code: ' + e.message);
    }
    if (!p || typeof p !== 'object') return finish(false, 'empty event');
    // Control from Smackr (only when enabled): the hook waits for your decision, and Claude waits meanwhile
    //   permission (PermissionRequest), Claude's question (PreToolUse AskUserQuestion), next task (Stop, away mode)
    let approval = null;
    const ac = require('../control/approve').cfg();
    const ev = p.hook_event_name;
    const kind =
      ev === 'PermissionRequest' && ac.enabled
        ? 'perm'
        : ev === 'PreToolUse' && p.tool_name === 'AskUserQuestion' && ac.enabled
          ? 'ask'
          : ev === 'Stop' && ac.away
            ? 'next'
            : null;
    if (kind) {
      const secs = kind === 'next' ? ac.awaySec : ac.waitSec;
      approval = { id: require('../control/approve').newId(), deadline: Date.now() + secs * 1000 };
      p.radar_req_id = approval.id;
      p.radar_kind = kind;
      p.radar_wait = secs;
      clearTimeout(killer);
      killer = setTimeout(() => finish(true, ''), secs * 1000 + 8000);
      killer.unref();
    }
    const body = Buffer.from(JSON.stringify(prepare(p, minimal)));
    const req = http.request(
      {
        host: '127.0.0.1',
        port: C.PORT,
        path: '/event',
        method: 'POST',
        timeout: 800,
        headers: { 'content-type': 'application/json', 'content-length': body.length },
      },
      res => {
        const rb = [];
        res.on('data', c => rb.push(c));
        res.on('end', () => {
          const ok = res.statusCode < 300;
          // an immediate instruction from Smackr ("Always allow" rule, ⏹ stop) — the only cases where the hook writes anything
          let d = null;
          try {
            d = JSON.parse(Buffer.concat(rb).toString('utf8') || 'null');
          } catch {
            /* 204 */
          }
          if (ok && d && d.out) {
            process.stdout.write(d.out + '\n');
            return finish(true, '');
          }
          // session launched from Smackr: Smackr asks the hook to wait for your decision
          if (ok && d && d.wait && !approval) {
            const secs = Math.max(5, Math.min(1750, Number(d.secs) || 120));
            approval = { id: String(d.wait), deadline: Date.now() + secs * 1000 };
            clearTimeout(killer);
            killer = setTimeout(() => finish(true, ''), secs * 1000 + 8000);
            killer.unref();
          }
          if (!ok || !approval) return finish(ok, ok ? '' : 'Smackr rejected the event: HTTP ' + res.statusCode);
          waitDecision(approval.id, approval.deadline, r => {
            if (r && r.out) process.stdout.write(r.out + '\n');
            finish(true, '');
          });
        });
      },
    );
    req.on('error', (/** @type {NodeJS.ErrnoException} */ e) =>
      finish(false, e.code === 'ECONNREFUSED' ? 'Smackr is not running (start it)' : e.message),
    );
    req.on('timeout', () => {
      req.destroy();
      finish(false, 'timeout');
    });
    req.end(body);
  });
}

module.exports = { run, prepare };
