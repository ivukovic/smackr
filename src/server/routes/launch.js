'use strict';
// A new Claude session from Smackr — only in projects Smackr already knows.
const { t } = require('../../i18n');
const state = require('../../core/state');
const launch = require('../../control/launch');
const { httpError } = require('../http');

module.exports = function launchRoutes(r, app) {
  r.post('/api/launch', ({ body }) => {
    const known = new Set(
      state
        .snapshot()
        .sessions.map(x => x.project)
        .filter(Boolean),
    );
    const root = String(body.project || '');
    if (!known.has(root)) throw httpError(400, t('unknown project'));
    let run;
    try {
      run = launch.start({ root, task: body.task, mode: String(body.mode || 'ask'), worktree: !!body.worktree });
    } catch (e) {
      throw httpError(400, e.message);
    }
    app.broadcast();
    return { ok: true, sid: run.sid, cwd: run.cwd, branch: run.branch };
  });
  // continue any session (ended or idle) as a launched one; the session must be one Smackr knows
  r.post('/api/resume', ({ body }) => {
    const s = state.get(String(body.s || ''));
    if (!s) throw httpError(404, t('no such session'));
    if (!s.ended && Object.values(s.agents).some(a => a.status === 'working' || a.status === 'waiting'))
      throw httpError(400, t('Claude is still working'));
    let run;
    try {
      run = launch.resumeAny({ sid: s.id, cwd: s.cwd, project: s.project, task: body.task, mode: String(body.mode || 'ask') });
    } catch (e) {
      throw httpError(400, e.message);
    }
    app.broadcast();
    return { ok: true, sid: run.sid };
  });
  r.post('/api/launch/cfg', ({ body }) => ({ ok: true, launch: launch.update(body), claude: !!launch.findClaude() }));
};
