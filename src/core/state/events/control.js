'use strict';
// Everything that waits for you or comes from you: permissions, Claude's questions, plans, decisions from Smackr, ⏹ and budget.
const { short, redact } = require('../../redact');
const { summarize } = require('../../describe');
const rules = require('../../../control/rules');
const { t } = require('../../../i18n');
const { store, now, emit, changed, resolveAgent, setStatus, haltAll, freshStart, feed } = require('../store');

/** @typedef {import('../../../types').Session} Session */
/** @typedef {import('../../../types').Agent} Agent */
/** @typedef {import('../../../types').HookEvent} HookEvent */

const autoAllowedText = (tool, input, rule) =>
  t('Automatically allowed: {what} (rule “{rule}”)', { what: (tool || '') + ' ' + short(summarize(tool, input), 120), rule });

/** Claude asks for permission to use a tool (PermissionRequest, or PreToolUse for sessions launched from Smackr) */
function permissionRequest(s, a, p) {
  setStatus(a, 'waiting');
  a.risky = rules.isDangerous(p.tool_name, p.tool_input);
  const plan = p.tool_name === 'ExitPlanMode' && p.tool_input && p.tool_input.plan;
  a.plan = plan ? redact(String(plan)).slice(0, 20000) : null;
  a.waitMsg = a.plan
    ? t('proposes a plan — approve it or send it back with a comment')
    : (a.risky ? t('⚠ RISKY') + ' · ' : '') +
      t('asks for permission: {what}', { what: (p.tool_name || '') + ' ' + short(summarize(p.tool_name, p.tool_input), 160) });
  a.req = p.radar_req_id ? String(p.radar_req_id) : null;
  a.reqKind = a.req ? 'perm' : null;
  feed(s, {
    kind: 'ask',
    agent: a.id,
    text: a.waitMsg,
    tool: p.tool_name || '',
    req: a.req,
    risky: a.risky || undefined,
    plan: a.plan || undefined,
  });
  if (a.req) {
    emit('approval', s, a, {
      id: a.req,
      kind: 'perm',
      event: p.hook_event_name,
      tool: String(p.tool_name || ''),
      input: p.tool_input,
      detail: short(summarize(p.tool_name, p.tool_input), 200),
      wait: Number(p.radar_wait) || 0,
    });
  }
  emit('waiting', s, a);
}

/** Claude's multiple-choice question (AskUserQuestion) */
function askQuestion(s, a, p) {
  const raw = Array.isArray(p.tool_input && p.tool_input.questions) ? p.tool_input.questions : [];
  /** @type {import('../../../types').Question[]} */
  const qs = raw.slice(0, 4).map(q => ({
    q: short(q.question, 300),
    header: short(q.header, 40),
    multi: !!q.multiSelect,
    options: (Array.isArray(q.options) ? q.options : [])
      .slice(0, 8)
      .map(o => ({ label: short(o.label, 80), desc: short(o.description, 160) })),
  }));
  setStatus(a, 'waiting');
  a.waitMsg = t('asks: {q}', { q: qs[0] ? qs[0].q : t('needs your answer') });
  a.ask = qs;
  // the answer echoes the questions back unchanged; over 64 KB Smackr does not take the question → the terminal asks
  const fits = raw.length > 0 && Buffer.byteLength(JSON.stringify(raw)) <= 64 * 1024;
  a.req = p.radar_req_id && fits ? String(p.radar_req_id) : null;
  a.reqKind = a.req ? 'ask' : null;
  feed(s, { kind: 'question', agent: a.id, questions: qs, req: a.req, text: a.waitMsg });
  if (a.req)
    emit('approval', s, a, {
      id: a.req,
      kind: 'ask',
      questions: qs,
      questionsRaw: raw,
      detail: a.waitMsg,
      wait: Number(p.radar_wait) || 0,
    });
  emit('waiting', s, a);
}

/** Claude was stopped from Smackr (⏹) or automatically (budget, loop guard) */
function halted(s, a, auto = false) {
  s.stopAsked = 0;
  s.haltedAt = now();
  if (!auto) feed(s, { kind: 'system', text: t('⏹ stopped from Smackr') });
  haltAll(s);
}

const handlers = {
  /** @param {Session} s @param {HookEvent} p */
  Notification(s, p) {
    const a = resolveAgent(s, p);
    if (p.notification_type === 'idle_prompt') {
      setStatus(a, 'idle');
      a.detail = t('waiting for your next prompt');
      return;
    }
    const msg = short(p.message || t('waiting for your answer'), 220);
    const dup = a.status === 'waiting'; // permission is already shown — don't duplicate it
    setStatus(a, 'waiting');
    if (!dup || !a.waitMsg) a.waitMsg = msg;
    if (!dup) feed(s, { kind: 'ask', agent: a.id, text: msg });
    emit('waiting', s, a);
  },
  /** @param {Session} s @param {HookEvent} p @param {number} ts */
  PermissionRequest(s, p, ts) {
    const a = resolveAgent(s, p);
    if (p.radar_auto) {
      // an "Always allow" rule — no waiting
      feed(s, { kind: 'decision', agent: 'you', behavior: 'allow', text: autoAllowedText(p.tool_name, p.tool_input, p.radar_auto) });
      a.lastAt = ts;
      return;
    }
    permissionRequest(s, a, p);
  },
};

// ---------- called from outside (server, gate) ----------

/**
 * The status line reported the session's context: crossing the threshold upwards → a note and an alert,
 * once until it drops below again (after compaction or /clear).
 */
function contextLevel(sid, pct, threshold) {
  const s = store.sessions.get(String(sid));
  if (!s || !threshold || typeof pct !== 'number') return;
  if (pct < threshold) {
    s.ctxAlerted = false;
    return;
  }
  if (s.ctxAlerted) return;
  s.ctxAlerted = true;
  const text = t('Context at {pct}% — Claude will compact soon', { pct: Math.round(pct) });
  feed(s, { kind: 'system', text });
  emit('alert', s, s.agents.main, 'ctx', text);
  changed();
}

/** a decision from Smackr: record it in the conversation and clear "waiting" */
function decided(sid, agentId, behavior, via, extra = {}) {
  const s = store.sessions.get(sid);
  if (!s) return;
  const a = s.agents[agentId];
  const v = via ? ' (' + via + ')' : '';
  switch (behavior) {
    case 'allow':
    case 'deny':
      feed(s, { kind: 'decision', agent: 'you', text: (behavior === 'allow' ? t('Allowed') : t('Denied')) + v, behavior });
      if (a && a.status === 'waiting') {
        setStatus(a, 'working');
        a.detail = behavior === 'allow' ? t('✓ allowed — continuing…') : t('✗ denied');
      }
      break;
    case 'answer':
    case 'reply': {
      // free text may contain secrets → redact; e.g. "Answer · Format → Summary · Sections → Intro, Outro"
      const parts = behavior === 'reply' ? [extra.text || ''] : (extra.answers || []).map(x => x.h + ' → ' + x.v);
      feed(s, {
        kind: 'decision',
        agent: 'you',
        behavior: 'allow',
        text: short(redact([t('Answer'), ...parts].join(' · ')), 400) + v,
      });
      if (a) {
        setStatus(a, 'working');
        a.detail = t('✓ answered — continuing…');
      }
      break;
    }
    case 'next':
      feed(s, { kind: 'prompt', agent: 'you', text: short(extra.text || '', 400) + '  · ' + t('from Smackr') });
      if (a) {
        setStatus(a, 'working');
        a.detail = '💬 ' + short(extra.text || '', 160);
        freshStart(a);
      }
      break;
    case 'expired': // the hook stopped waiting — Claude asks in the terminal
      if (a) {
        a.req = null;
        a.reqKind = null;
      }
      break;
    case 'done':
      feed(s, { kind: 'system', text: t('finished from Smackr') });
      if (a) {
        a.req = null;
        a.reqKind = null;
      }
      break;
  }
  changed();
}

/** ⏹ requested — shown right away; Claude stops at its next tool call */
function stopRequested(sid) {
  const s = store.sessions.get(sid);
  if (!s) return;
  s.stopAsked = now();
  feed(s, { kind: 'system', text: t('⏹ stop requested — Claude stops at the next step') });
  changed();
}

/** was the session just stopped (then the task queue does not start) */
function recentlyHalted(sid) {
  const s = store.sessions.get(sid);
  return !!(s && s.haltedAt && now() - s.haltedAt < 60e3);
}

/** a process launched from Smackr has exited */
function launchExit(sid, code, err) {
  const s = store.sessions.get(sid);
  if (!s) return;
  feed(s, {
    kind: 'system',
    text: err
      ? t('launch failed: {err}', { err: short(err, 200) })
      : t('Claude process exited') +
        (code ? ' (' + t('code {code}', { code }) + ')' : '') +
        ' — ' +
        t('you can continue the conversation below'),
  });
  const a = s.agents.main;
  if (a.status === 'working' || a.status === 'waiting') {
    setStatus(a, 'idle');
    a.detail = t('process exited');
  }
  changed();
}

module.exports = {
  handlers,
  permissionRequest,
  askQuestion,
  halted,
  autoAllowedText,
  decided,
  contextLevel,
  stopRequested,
  recentlyHalted,
  launchExit,
};
