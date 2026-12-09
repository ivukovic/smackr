'use strict';
// Overview: state, conversations, git, usage, CLAUDE.md, diagnostics.
const { t } = require('../../i18n');
const os = require('os');
const path = require('path');
const state = require('../../core/state');
const usage = require('../../core/usage');
const git = require('../../core/git');
const { memoryFiles } = require('../../core/memory');
const hooks = require('../../hook/install');
const approve = require('../../control/approve');
const { httpError } = require('../http');

const session = q => {
  const s = state.get(String(q.get('s') || ''));
  if (!s) throw httpError(404, t('no such session'));
  return s;
};

module.exports = function sessions(r, app) {
  r.get('/stream', ({ req, res, acc }) => {
    res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache', connection: 'keep-alive' });
    res.write('retry: 2000\n\ndata: ' + JSON.stringify(app.snap()) + '\n\n');
    res.radarDev = acc.device ? acc.device.id : null;
    app.clients.add(res);
    req.on('close', () => app.clients.delete(res));
  });
  r.get('/state', () => app.snap());
  r.get('/api/info', () => app.info());
  r.get('/api/feed', ({ query }) => {
    const sid = String(query.get('s') || '');
    const f = state.sessionFeed(sid, Number(query.get('after')) || 0);
    if (!f) throw httpError(404, t('no such session'));
    try {
      usage.scan(false, 3000);
    } catch {
      /* ignore */
    }
    const s = state.get(sid);
    // Claude's messages from the transcript, alongside hook events
    const says = usage.texts(sid).map(x => {
      let agent = 'main';
      if (x.agent !== 'main' && s) {
        const id = x.agent.slice(4);
        agent = (s.alias || {})[id] || (s.agents[id] ? id : 'main');
      }
      return { kind: 'say', agent, text: x.text, t: x.t, n: 0 };
    });
    f.feed = f.feed.concat(says).sort((a, b) => a.t - b.t || (a.n || 0) - (b.n || 0));
    // the question wizard needs the full questions (labels uncut, option previews) of requests still waiting
    f.asks = approve.asksFor(sid);
    return f;
  });
  r.get('/api/memory', ({ query }) => ({ files: memoryFiles(session(query)) }));
  // git: the path comes ONLY from a known session (never from the request)
  r.get('/api/git', async ({ query }) => {
    const s = session(query);
    if (!s.cwd) throw httpError(404, t('no such session'));
    const g = await git.info(s.cwd, s.startedAt);
    if (!g) throw httpError(404, t('not a git repository'));
    return g;
  });
  r.get('/api/diff', async ({ query }) => {
    const s = session(query);
    if (!s.cwd) throw httpError(404, t('no such session'));
    const g = await git.diff(s.cwd);
    if (!g) throw httpError(404, t('not a git repository'));
    return g;
  });
  r.get('/api/impact', async () => {
    const roots = new Set([...state.sessions().values()].map(s => s.project).filter(p => p && p !== 'unknown'));
    try {
      for (const p of usage.report().projects.slice(0, 15)) if (p.project && p.project !== 'unknown') roots.add(p.project);
    } catch {
      /* ignore */
    }
    const list = await Promise.all(
      [...roots].slice(0, 25).map(x =>
        git
          .impact(x)
          .then(v => [x, v])
          .catch(() => [x, null]),
      ),
    );
    return { impact: Object.fromEntries(list.filter(x => x[1])), tools: state.toolStats(7) };
  });
  r.get('/api/usage', () => ({ ...usage.report(), statusline: hooks.statuslineStatus() }));
  r.get('/api/debug', ({ res }) => {
    const d = {
      info: app.info(),
      events: state.debugEvents(),
      os: { platform: process.platform, release: os.release(), node: process.version },
    };
    res.writeHead(200, {
      'content-type': 'application/json',
      'content-disposition': 'attachment; filename="smackr-dijagnostika.json"',
    });
    res.end(JSON.stringify(d, null, 2));
  });
  r.post('/clear', ({ res }) => {
    state.clearOld();
    res.writeHead(204);
    res.end();
  });
  r.post('/api/test-event', () => {
    const cwd = path.join(os.homedir(), 'test-project');
    state.handle({
      hook_event_name: 'UserPromptSubmit',
      session_id: 'smackr-test-event',
      cwd,
      prompt: t('Test event from Smackr — the server works. Remove it with the “clear” button.'),
    });
    state.handle({ hook_event_name: 'Stop', session_id: 'smackr-test-event', cwd });
    state.handle({ hook_event_name: 'SessionEnd', session_id: 'smackr-test-event', cwd, reason: 'test' });
    return { ok: true };
  });
};
