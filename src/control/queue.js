'use strict';
// Task queue per session: when Claude finishes it takes the next task from the queue.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const C = require('../config');
const { t: tr } = require('../i18n');

const FILE = () => path.join(C.DATA_DIR, 'queue.json');
let q = null;
function load() {
  if (q) return q;
  try {
    q = JSON.parse(fs.readFileSync(FILE(), 'utf8')) || {};
  } catch {
    q = {};
  }
  return q;
}
function save() {
  fs.mkdirSync(C.DATA_DIR, { recursive: true });
  const tmp = FILE() + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(q), { mode: 0o600 });
  fs.renameSync(tmp, FILE());
}
const list = sid => (load()[sid] || []).slice();
function add(sid, text) {
  const t = String(text || '').trim();
  if (!sid || !t) throw new Error(tr('empty task'));
  const l = load()[sid] || (q[sid] = []);
  if (l.length >= 30) throw new Error(tr('the queue is full ({n})', { n: 30 }));
  const item = { id: crypto.randomBytes(5).toString('hex'), text: t.slice(0, 8000), t: C.clock.now() };
  l.push(item);
  save();
  return item;
}
function remove(sid, id) {
  const l = load()[sid];
  if (!l) return;
  q[sid] = l.filter(x => x.id !== id);
  if (!q[sid].length) delete q[sid];
  save();
}
function move(sid, id, dir) {
  const l = load()[sid];
  if (!l) return;
  const i = l.findIndex(x => x.id === id),
    j = i + (dir < 0 ? -1 : 1);
  if (i < 0 || j < 0 || j >= l.length) return;
  [l[i], l[j]] = [l[j], l[i]];
  save();
}
function shift(sid) {
  const l = load()[sid];
  if (!l || !l.length) return null;
  const it = l.shift();
  if (!l.length) delete q[sid];
  save();
  return it;
}
function clear(sid) {
  load();
  delete q[sid];
  save();
}
module.exports = {
  list,
  add,
  remove,
  move,
  shift,
  clear,
  reset() {
    q = null;
  },
};
