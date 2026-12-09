'use strict';
// Routes only for Claude Code on this computer: hook events, status line and waiting for a decision.
// Checks: loopback address, Host localhost, JSON, no Origin header (a browser cannot fake these).
const C = require('../../config');
const log = require('../../log');
const state = require('../../core/state');
const usage = require('../../core/usage');
const approve = require('../../control/approve');
const gate = require('../../control/gate');
const launch = require('../../control/launch');
const ntfy = require('../../notify/ntfy');
const presence = require('../../notify/presence');
const { json, readJson, query } = require('../http');

module.exports = function hookIngest(app) {
  const fromClaude = req =>
    req.method === 'POST' &&
    app.auth.isMachine(req) &&
    !req.headers.origin &&
    String(req.headers['content-type'] || '').startsWith('application/json');
  const forbid = res => {
    res.writeHead(403);
    res.end();
  };

  // returns true if the route was handled
  return async function (req, res, url) {
    if (url === '/status') {
      if (!fromClaude(req)) return (forbid(res), true);
      let b;
      try {
        b = await readJson(req);
      } catch {
        res.writeHead(400);
        res.end();
        return true;
      }
      res.writeHead(204);
      res.end();
      try {
        const changed = usage.setLimits(b);
        const cx = b && b.session_id ? usage.contextFor(b.session_id) : null;
        if (cx) state.contextLevel(b.session_id, cx.ctx, ntfy.prefs().ctxPct);
        if (changed) app.broadcast();
      } catch (e) {
        log.error('Status line error: ' + e.message);
      }
      return true;
    }
    if (url === '/event') {
      if (!fromClaude(req)) return (forbid(res), true);
      let b;
      try {
        b = await readJson(req);
      } catch (e) {
        res.writeHead((e && e.status) || 400);
        res.end();
        return true;
      }
      let d = null;
      try {
        d = gate.directive(b);
      } catch (e) {
        log.error('Decision for the hook: ' + e.message);
      }
      if (d && d.out) json(res, { out: d.out });
      else if (d && d.wait) json(res, d);
      else {
        res.writeHead(204);
        res.end();
      }
      app.lastEventAt = C.clock.now();
      // you typed a prompt in a terminal → you are at the computer (sessions launched from Smackr do not count)
      if (b.hook_event_name === 'UserPromptSubmit' && !launch.isLaunched(String(b.session_id || ''))) presence.seen();
      try {
        state.handle(b);
      } catch (e) {
        log.error('Error handling an event: ' + ((e && e.stack) || e));
      }
      return true;
    }
    if (url === '/api/decision') {
      // the hook long-polls for your decision
      if (req.method !== 'GET' || !app.auth.isMachine(req) || req.headers.origin) return (forbid(res), true);
      const q = query(req);
      approve.wait(String(q.get('id') || ''), Math.max(0, Math.min(25000, Number(q.get('wait')) || 0)), p =>
        json(res, { status: p ? p.status : 'unknown', out: p ? approve.hookOutput(p) : '' }),
      );
      return true;
    }
    return false;
  };
};
