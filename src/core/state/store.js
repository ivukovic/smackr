'use strict';
// State storage and basic operations on sessions and agents (knows nothing about specific events).
const C = require('../../config');
const { projectRoot } = require('../project');
const { t } = require('../../i18n');

/** @typedef {import('../../types').Session} Session */
/** @typedef {import('../../types').Agent} Agent */
/** @typedef {import('../../types').HookEvent} HookEvent */

const now = () => C.clock.now();
const FEED_MAX = 400;

const store = {
  /** @type {Map<string, Session>} */
  sessions: new Map(),
  dirty: false, // has unsaved changes
  taskCounter: 0,
};

// ---------- listeners (notifications, server) ----------
/** @type {Record<string, Function[]>} */
// alert = (s, a, 'apierror'|'denied', text): an API error or auto mode blocking a step
const listeners = { loop: [], waiting: [], done: [], change: [], approval: [], alert: [] };
/** @param {string} kind @param {Function} fn */
function on(kind, fn) {
  listeners[kind].push(fn);
}
/** @param {string} kind @param {...any} args */
function emit(kind, ...args) {
  for (const fn of listeners[kind]) {
    try {
      fn(...args);
    } catch {
      /* a listener must not break the state */
    }
  }
}
/** mark as changed and notify listeners */
function changed() {
  store.dirty = true;
  emit('change');
}

// ---------- sessions and agents ----------
/** @returns {Agent} */
function newAgent(id, name, parent) {
  const ts = now();
  return {
    id,
    name,
    parent,
    status: 'idle',
    tool: null,
    detail: '',
    waitMsg: '',
    startedAt: ts,
    lastAt: ts,
    history: [],
    sigs: [],
    errStreak: 0,
    loop: null,
    loopHits: 0,
    toolCount: 0,
  };
}

/** session for an event (created if new) @param {HookEvent} p @returns {Session} */
function getSession(p) {
  const id = String(p.session_id || 'unknown');
  let s = store.sessions.get(id);
  if (!s) {
    const ts = now();
    s = {
      id,
      cwd: p.cwd || '',
      project: p.radar_project || projectRoot(p.cwd),
      title: '',
      startedAt: ts,
      lastAt: ts,
      ended: false,
      endedReason: '',
      agents: {},
      alias: {},
      feed: [],
      seq: 0,
    };
    s.agents.main = newAgent('main', t('main agent'), null);
    store.sessions.set(id, s);
    prune();
  } else if (p.cwd && !s.cwd) {
    s.cwd = p.cwd;
    s.project = projectRoot(p.cwd);
  }
  return s;
}

/** the agent that sent the event: main or a subagent @param {Session} s @param {HookEvent} p */
function resolveAgent(s, p) {
  if (!p.agent_id) return s.agents.main;
  const id = s.alias[p.agent_id] || p.agent_id;
  if (!s.agents[id]) s.agents[id] = newAgent(id, p.agent_type || 'subagent', 'main');
  return s.agents[id];
}

/** @param {Agent} a @param {import('../../types').AgentStatus} st */
function setStatus(a, st) {
  const ts = now();
  if (st === 'waiting' && a.status !== 'waiting') a.waitSince = ts;
  if (st === 'idle' && a.status !== 'idle') a.idleSince = ts;
  if (st !== a.status) {
    // a pending decision is valid until the status changes
    a.req = null;
    a.reqKind = null;
    a.ask = null;
    a.plan = null;
  }
  a.status = st;
  a.lastAt = ts;
  a.stuckPushed = false;
  if (st !== 'waiting') a.waitMsg = '';
}

/** all working or waiting agents stop (⏹, budget, loop guard) */
function haltAll(s) {
  for (const x of Object.values(s.agents)) {
    if (x.status === 'working' || x.status === 'waiting') {
      setStatus(x, 'idle');
      x.tool = null;
      x.detail = t('⏹ stopped');
    }
  }
}

/** agent starts afresh: forget loops and the error streak */
function freshStart(a) {
  a.sigs = [];
  a.loop = null;
  a.errStreak = 0;
}

// ---------- conversation (feed) ----------
/** add an item to the session conversation (gets a sequence number and time) */
function feed(s, item) {
  if (!s.feed) s.feed = [];
  item.n = s.seq = (s.seq || 0) + 1;
  item.t = now();
  s.feed.push(item);
  if (s.feed.length > FEED_MAX) s.feed.splice(0, s.feed.length - FEED_MAX);
  return item;
}
function feedItem(s, n) {
  if (!s.feed || !n) return null;
  for (let i = s.feed.length - 1; i >= 0; i--) if (s.feed[i].n === n) return s.feed[i];
  return null;
}

// ---------- maintenance ----------
function prune() {
  if (store.sessions.size <= C.MAX_SESSIONS) return;
  // drop finished ones first, then the oldest
  const sorted = [...store.sessions.values()].sort((a, b) => (a.ended === b.ended ? a.lastAt - b.lastAt : a.ended ? -1 : 1));
  while (store.sessions.size > C.MAX_SESSIONS && sorted.length) store.sessions.delete(sorted.shift().id);
}
function resetListeners() {
  for (const k of Object.keys(listeners)) listeners[k] = [];
}

module.exports = {
  store,
  now,
  on,
  emit,
  changed,
  newAgent,
  getSession,
  resolveAgent,
  setStatus,
  haltAll,
  freshStart,
  feed,
  feedItem,
  prune,
  resetListeners,
};
