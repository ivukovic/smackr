'use strict';
// State: sessions → agents → what they are doing. Everything comes from Claude Code hook events (handle).
//   store.js       storage and basic operations (sessions, agents, conversation, listeners)
//   events/*.js    event handling by kind (session, tools, permissions and decisions, subagents)
//   view.js        snapshot for the UI · persist.js persistence · debug.js diagnostics
const { detectLoop } = require('../loops');
const { summarize } = require('../describe');
const { projectRoot, baseName, clearCache } = require('../project');
const stats = require('../tool-stats');
const { store, now, on, changed, getSession, resetListeners } = require('./store');
const view = require('./view');
const { noteConflicts } = require('./conflicts');
const persist = require('./persist');
const debug = require('./debug');
const control = require('./events/control');
const tools = require('./events/tools');

/** @typedef {import('../../types').HookEvent} HookEvent */

/** @type {Record<string, (s: any, p: HookEvent, t: number) => void>} */
const HANDLERS = {
  ...require('./events/session').handlers,
  ...tools.handlers,
  ...control.handlers,
  ...require('./events/subagents').handlers,
};

const MODES = new Set(['default', 'plan', 'acceptEdits', 'auto', 'dontAsk', 'bypassPermissions']);

/** handle one hook event @param {HookEvent} p @returns {boolean} */
function handle(p) {
  const ev = p && p.hook_event_name;
  if (!ev || typeof ev !== 'string') return false;
  debug.record(p);
  const ts = now();
  const s = getSession(p);
  s.lastAt = ts;
  if (s.ended && ev !== 'SessionEnd') s.ended = false;
  // permission mode (Shift+Tab, --permission-mode): not every event carries it, so keep the last one seen
  if (MODES.has(p.permission_mode)) s.mode = p.permission_mode;
  const h = HANDLERS[ev];
  if (h) h(s, p, ts); // unknown event: recorded in diagnostics, but does not change state
  noteConflicts(s);
  changed();
  return true;
}

function reset() {
  stats.reset();
  store.sessions = new Map();
  store.dirty = false;
  store.taskCounter = 0;
  debug.clear();
  clearCache();
  resetListeners();
}

module.exports = {
  // handling and views
  handle,
  on,
  snapshot: view.snapshot,
  sessionFeed: view.sessionFeed,
  effectiveStatus: view.effectiveStatus,
  setDecorator: view.setDecorator,
  get: id => store.sessions.get(id),
  sessions: () => store.sessions,
  // control from Smackr
  decided: control.decided,
  contextLevel: control.contextLevel,
  stopRequested: control.stopRequested,
  recentlyHalted: control.recentlyHalted,
  launchExit: control.launchExit,
  peekLoop: tools.peekLoop,
  // persistence and maintenance
  load: persist.load,
  save: persist.save,
  clearOld: persist.clearOld,
  reset,
  // helpers
  toolStats: stats.toolStats,
  debugEvents: debug.events,
  shape: debug.shape,
  detectLoop,
  summarize,
  projectRoot,
  baseName,
};
