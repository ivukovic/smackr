'use strict';
// Session lifecycle: start, your prompt, Claude done, compaction, end.
const { short, redact } = require('../../redact');
const { t } = require('../../../i18n');
const { emit, setStatus, freshStart, feed } = require('../store');

/** @typedef {import('../../../types').Session} Session */
/** @typedef {import('../../../types').HookEvent} HookEvent */

const START_TEXT = { resume: 'session resumed', compact: 'after compaction', clear: 'after /clear' };

/** /goal <goal> and /loop <what> — Claude works on its own over several steps */
function slashCommands(s, raw, ts) {
  let m;
  if ((m = /^\/goal(?:\s+([\s\S]+))?$/i.exec(raw))) {
    const g = short(m[1] || '', 160);
    if (/^(clear|stop|off)$/i.test(g)) s.goal = null;
    else if (g) s.goal = { text: g, at: ts };
  }
  if ((m = /^\/loop(?:\s+([\s\S]+))?$/i.exec(raw))) s.looping = { text: short(m[1] || t('repeats the task'), 140), at: ts };
}

const handlers = {
  /** @param {Session} s @param {HookEvent} p */
  SessionStart(s, p) {
    const a = s.agents.main;
    setStatus(a, 'idle');
    s.ended = false;
    a.detail = t(START_TEXT[p.source] || 'session started');
    feed(s, { kind: 'system', text: a.detail });
  },

  /** @param {Session} s @param {HookEvent} p @param {number} ts */
  UserPromptSubmit(s, p, ts) {
    const a = s.agents.main;
    const prompt = short(p.prompt, 200);
    if (!s.title && prompt) s.title = prompt.replace(/^\/(goal|loop)\s+/i, ''); // title without the command
    setStatus(a, 'working');
    a.tool = null;
    a.detail = prompt ? '💬 ' + prompt : 'novi prompt';
    s.haltedAt = 0;
    s.ended = false;
    feed(s, { kind: 'prompt', agent: 'you', text: prompt || '(prompt)' });
    slashCommands(s, String(p.prompt || '').trim(), ts);
    freshStart(a);
  },

  /** @param {Session} s @param {HookEvent} p */
  Stop(s, p) {
    const a = s.agents.main;
    setStatus(a, 'idle');
    a.tool = null;
    a.detail = t('done — waiting for your next prompt');
    const last = p.last_assistant_message ? short(p.last_assistant_message, 600) : '';

    if (p.radar_queued) {
      // the next task from the queue starts right away
      feed(s, { kind: 'done', agent: 'main', text: t('Done — taking the next task from the queue.'), summary: last });
      feed(s, { kind: 'prompt', agent: 'you', text: short(p.radar_queued, 400) + '  · ' + t('from the queue') });
      setStatus(a, 'working');
      a.detail = '📋 ' + short(p.radar_queued, 160);
      freshStart(a);
      return;
    }
    if (p.radar_req_id) {
      // away mode: waits for your next task from Smackr
      a.req = String(p.radar_req_id);
      a.reqKind = 'next';
      a.detail = t('done — waiting for your next task (away mode)');
    }
    feed(s, { kind: 'done', agent: 'main', text: t('Done — waiting for your next prompt.'), req: a.req || null, summary: last });
    if (a.req) emit('approval', s, a, { id: a.req, kind: 'next', detail: last, wait: Number(p.radar_wait) || 0 });
    emit('done', s, a);
  },

  /** the turn ended because of an API error (rate limit, sign-in, server…) instead of a normal Stop */
  StopFailure(s, p) {
    const a = s.agents.main;
    const error = short(String(p.error || 'unknown'), 60);
    const details = p.error_details ? short(redact(String(p.error_details)), 300) : '';
    setStatus(a, 'error');
    a.tool = null;
    a.detail = t('⚠ API error: {error}', { error });
    const text = t('Claude stopped: API error {error}', { error }) + (details ? ' — ' + details : '');
    feed(s, { kind: 'error', agent: 'main', text });
    emit('alert', s, a, 'apierror', text);
  },

  /** @param {Session} s @param {HookEvent} p @param {number} ts */
  PreCompact(s, p, ts) {
    const a = s.agents.main;
    a.detail = t('compacting context ({trigger})', { trigger: p.trigger || 'auto' });
    a.lastAt = ts;
    feed(s, { kind: 'system', text: a.detail });
  },

  /** @param {Session} s @param {HookEvent} p */
  SessionEnd(s, p) {
    s.ended = true;
    s.endedReason = String(p.reason || '');
    s.looping = null;
    feed(s, { kind: 'system', text: t('session closed') });
    for (const a of Object.values(s.agents))
      if (a.status !== 'done') {
        setStatus(a, 'ended');
        a.tool = null;
      }
  },
};

module.exports = { handlers };
