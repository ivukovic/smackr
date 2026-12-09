'use strict';
// Persistence: state in state.json (atomic write), tool statistics, clearing old sessions.
const fs = require('fs');
const C = require('../../config');
const stats = require('../tool-stats');
const { store, now, changed } = require('./store');

function load() {
  stats.load();
  try {
    const arr = JSON.parse(fs.readFileSync(C.STATE_FILE, 'utf8'));
    if (Array.isArray(arr)) {
      store.sessions = new Map(
        arr
          .filter(s => s && s.id && s.agents)
          .map(s => {
            s.feed = s.feed || [];
            s.seq = s.seq || 0;
            return [s.id, s];
          }),
      );
    }
  } catch {
    /* first start or damaged file — start fresh */
  }
}

function save(force = false) {
  if (!store.dirty && !force) return;
  try {
    fs.mkdirSync(C.DATA_DIR, { recursive: true, mode: 0o700 });
    const tmp = C.STATE_FILE + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify([...store.sessions.values()]), { mode: 0o600 });
    fs.renameSync(tmp, C.STATE_FILE); // atomic — a crash mid-write cannot corrupt the state
    stats.save();
    store.dirty = false;
  } catch {
    /* disk full or locked — we will try again */
  }
}

/** remove finished and long-idle sessions */
function clearOld(maxIdleMs = 2 * 3600e3) {
  const t = now();
  for (const [id, s] of store.sessions) if (s.ended || t - s.lastAt > maxIdleMs) store.sessions.delete(id);
  changed();
}

module.exports = { load, save, clearOld };
