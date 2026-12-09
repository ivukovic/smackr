'use strict';
// Controlling Claude: decisions (permission, question, next task), ⏹, rules, task queue, control settings.
const state = require('../../core/state');
const approve = require('../../control/approve');
const rules = require('../../control/rules');
const queue = require('../../control/queue');
const launch = require('../../control/launch');
const gate = require('../../control/gate');
const { json, httpError } = require('../http');
const { t } = require('../../i18n');

const doneHtml = (ok, allow, err) =>
  `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><body style="margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;background:#0e0c14;color:#dcd9e5;font:18px system-ui;text-align:center"><div><div style="font-size:54px">${ok ? (allow ? '✅' : '⛔') : '⌛'}</div><p>${ok ? (allow ? t('Allowed — Claude continues.') : t('Denied.')) : err || t('This link is no longer valid.')}</p><p style="color:#a79dcb;font-size:14px">${t('You can close this window.')}</p></div></body>`;

// one-time secret link from a notification (Windows, ntfy, Web Push) — the token itself is the permission, no login
function decisionLink(req, res, url) {
  const m = /^\/d\/([A-Za-z0-9_-]{16,64})\/(allow|deny)$/.exec(url);
  if (!m) return false;
  const r = approve.decide(m[1], m[2], { byTokenOnly: true, via: req.method === 'GET' ? t('notification') : t('phone') });
  if (req.method === 'POST') {
    json(res, r, r.ok ? 200 : 410);
    return true;
  }
  res.writeHead(r.ok ? 200 : 410, {
    'content-type': 'text/html; charset=utf-8',
    'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'",
  });
  res.end(doneHtml(r.ok, m[2] === 'allow', r.error));
  return true;
}

function routes(r, app) {
  const session = id => {
    const s = state.get(String(id || ''));
    if (!s) throw httpError(404, t('no such session'));
    return s;
  };

  r.post('/api/decide', ({ body }) => {
    const x = approve.decide(String(body.id || ''), String(body.behavior || ''), {
      via: '',
      answers: body.answers,
      picks: body.picks,
      text: body.text,
      message: body.message,
    });
    if (!x.ok) throw httpError(x.code || 409, x.error);
    return { ok: true, status: x.status };
  });
  r.post('/api/stop', ({ body }) => {
    const s = session(body.s);
    gate.requestStop(s.id);
    for (const a of Object.values(s.agents)) {
      const p = approve.forAgent(s.id, a.id);
      if (p) approve.decide(p.id, p.kind === 'next' ? 'done' : 'deny', { via: '⏹' });
    }
    state.stopRequested(s.id);
    const li = launch.info(s.id);
    if (li && li.running) launch.kill(s.id);
    app.broadcast();
    return { ok: true };
  });

  r.get('/api/rules', () => ({ rules: rules.list() }));
  r.get('/api/rules/suggest', ({ query }) => {
    const p = approve.get(String(query.get('req') || ''));
    if (!p || p.kind !== 'perm') throw httpError(404, t('no such request'));
    const s = state.get(p.sid);
    return {
      ...rules.suggest(p.tool, p.input),
      project: s ? s.project : null,
      projectName: s ? state.baseName(s.project) : '',
      danger: rules.isDangerous(p.tool, p.input),
    };
  });
  r.post('/api/rules', ({ body }) => {
    try {
      if (body.allowReq) {
        const p = approve.get(String(body.allowReq));
        if (p && rules.isDangerous(p.tool, p.input)) throw new Error(t('risky command — decide manually'));
      }
      const rule = rules.add({ tool: body.tool, pattern: body.pattern, project: body.project || null });
      if (body.allowReq) approve.decide(String(body.allowReq), 'allow', { via: t('rule') });
      app.broadcast();
      return { ok: true, rule, rules: rules.list() };
    } catch (e) {
      throw httpError(400, e.message);
    }
  });
  r.post('/api/rules/delete', ({ body }) => {
    rules.remove(String(body.id || ''));
    return { ok: true, rules: rules.list() };
  });

  r.post('/api/queue', ({ body }) => {
    const s = session(body.s);
    const op = String(body.op || 'add');
    try {
      if (op === 'add') {
        const text = String(body.text || '').trim();
        if (!text) throw new Error(t('empty task'));
        if (!queue.list(s.id).length) {
          // Claude is already waiting for the next task (away mode) → send right away
          const nx = Object.values(s.agents)
            .map(a => approve.forAgent(s.id, a.id, 'next'))
            .find(Boolean);
          if (nx) {
            approve.decide(nx.id, 'next', { via: '', text });
            return { ok: true, sent: true, queue: [] };
          }
          // a session launched from Smackr whose process exited → resume it
          const li = launch.info(s.id);
          if (li && !li.running) {
            launch.resume(s.id, text);
            return { ok: true, sent: true, queue: [] };
          }
        }
        queue.add(s.id, text);
      } else if (op === 'delete') queue.remove(s.id, String(body.id || ''));
      else if (op === 'up' || op === 'down') queue.move(s.id, String(body.id || ''), op === 'up' ? -1 : 1);
      else if (op === 'clear') queue.clear(s.id);
    } catch (e) {
      throw httpError(400, e.message);
    }
    app.broadcast();
    return { ok: true, queue: queue.list(s.id) };
  });

  r.post('/api/approve', ({ body }) => {
    try {
      approve.update(body);
      app.broadcast();
      return app.info();
    } catch (e) {
      return { ...app.info(), error: e.message };
    }
  });
}
module.exports = { routes, decisionLink };
