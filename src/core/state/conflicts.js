'use strict';
// Conflict: two or more live sessions working in the same checkout (the same git root) can overwrite each other.
// Worktrees have their own root, so sessions in different worktrees of one repository are not a conflict.
const { t } = require('../../i18n');
const { store, now, feed } = require('./store');
const { projectRoot } = require('../project');

const LIVE_MS = 10 * 60e3;

/** @param {import('../../types').Session} s */
const live = (s, at) =>
  !s.ended && Object.values(s.agents).some(a => (a.status === 'working' || a.status === 'waiting') && at - a.lastAt < LIVE_MS);

// the checkout is the git root of the session's folder (a launched worktree session keeps its repo as `project`)
const checkout = s => {
  const r = (s.cwd ? projectRoot(s.cwd) : '') || s.project;
  return r && r !== 'unknown' ? r : '';
};

/** the other live sessions in the same checkout @returns {import('../../types').Session[]} */
function conflictsOf(s, at = now()) {
  if (!live(s, at)) return [];
  const root = checkout(s);
  return root ? [...store.sessions.values()].filter(o => o !== s && live(o, at) && checkout(o) === root) : [];
}

/** after an event: one conversation note per session when a conflict starts; cleared when it ends */
function noteConflicts(s) {
  const at = now();
  const root = checkout(s);
  if (!root) return;
  for (const x of [...store.sessions.values()].filter(o => checkout(o) === root)) {
    const others = conflictsOf(x, at);
    if (!others.length) x.conflict = false;
    else if (!x.conflict) {
      x.conflict = true;
      feed(x, {
        kind: 'error',
        agent: 'main',
        text: t('Another session is working in the same checkout: {title}', { title: others.map(o => o.title || o.id).join(', ') }),
      });
    }
  }
}

module.exports = { conflictsOf, noteConflicts };
