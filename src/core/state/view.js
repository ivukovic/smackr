'use strict';
// State as seen by the UI: a snapshot of all sessions (sent via /state and the live stream) and one session's conversation.
const C = require('../../config');
const { t: tr } = require('../../i18n');
const { baseName } = require('../project');
const { store, now } = require('./store');
const { conflictsOf } = require('./conflicts');

/** @typedef {import('../../types').Session} Session */
/** @typedef {import('../../types').Agent} Agent */

/** @type {((s: Session) => object) | null} */
let decorate = null; // the server adds context, task queue, launched sessions

/** "working" without a signal for too long becomes "stuck" (unless one of its subagents is working) */
function effectiveStatus(s, a, t = now()) {
  if (a.status !== 'working') return a.status;
  if (t - a.lastAt <= C.STALE_MS) return 'working';
  const busyChild = Object.values(s.agents).some(x => x.parent === a.id && x.status === 'working' && t - x.lastAt <= C.STALE_MS);
  return busyChild ? 'working' : 'stuck';
}

/** last line of the conversation, for the session list */
function lastLine(s) {
  const f = s.feed && s.feed[s.feed.length - 1];
  if (!f) return '';
  const who =
    f.agent === 'you' || f.agent === 'ti'
      ? tr('You') + ': '
      : f.agent && f.agent !== 'main' && s.agents[f.agent]
        ? s.agents[f.agent].name + ': '
        : '';
  return (who + (f.kind === 'tool' ? f.tool + ' ' + f.text : f.text)).slice(0, 120);
}

/** @param {Session} s @param {Agent} a @param {number} t */
function agentView(s, a, t) {
  const waiting = a.status === 'waiting';
  return {
    id: a.id,
    name: a.name,
    parent: a.parent,
    status: effectiveStatus(s, a, t),
    tool: a.tool,
    detail: a.detail,
    waitMsg: a.waitMsg,
    waitSince: waiting ? a.waitSince || a.lastAt : null,
    plan: waiting && a.plan ? a.plan : null,
    risky: waiting && !!a.risky,
    req: a.req || null,
    reqKind: a.reqKind || null,
    ask: a.ask || null,
    startedAt: a.startedAt,
    lastAt: a.lastAt,
    toolCount: a.toolCount,
    loopHits: a.loopHits,
    loop: a.loop && t - a.loop.at < C.LOOP_TTL ? a.loop : null,
    history: a.history.slice(-15),
  };
}

/** @param {Session} s @param {number} t */
function sessionView(s, t) {
  return {
    id: s.id,
    cwd: s.cwd,
    stopAsked: s.stopAsked || 0,
    project: s.project,
    projectName: baseName(s.project),
    title: s.title,
    startedAt: s.startedAt,
    lastAt: s.lastAt,
    ended: s.ended,
    endedReason: s.endedReason,
    seq: s.seq || 0,
    last: lastLine(s),
    goal: s.goal || null,
    mode: s.mode || null,
    conflicts: conflictsOf(s, t).map(o => ({ id: o.id, title: o.title || '' })),
    looping: s.looping || null,
    todos: s.todos && s.todos.length ? s.todos : null,
    ...(decorate ? decorate(s) : {}),
    agents: Object.values(s.agents).map(a => agentView(s, a, t)),
  };
}

function snapshot() {
  const t = now();
  return { now: t, staleMs: C.STALE_MS, sessions: [...store.sessions.values()].map(s => sessionView(s, t)) };
}

/** one session's conversation; after = only newer items */
function sessionFeed(id, after = 0) {
  const s = store.sessions.get(id);
  if (!s) return null;
  return { session: sessionView(s, now()), feed: (s.feed || []).filter(f => f.n > after) };
}

module.exports = {
  snapshot,
  sessionFeed,
  effectiveStatus,
  setDecorator(fn) {
    decorate = fn;
  },
};
