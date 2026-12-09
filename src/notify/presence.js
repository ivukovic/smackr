'use strict';
// "At the computer": Smackr opened on this computer is being used, or you typed a prompt into Claude Code in a
// terminal, within the last 2 minutes. Meanwhile the phone stays quiet for waiting/done/context — loops and API errors
// still go out, and away mode always wins. What was held back goes out when you leave, if it still matters.
const C = require('../config');

const WINDOW = 2 * 60e3;
let lastAt = 0;

function seen(t = C.clock.now()) {
  lastAt = t;
}
const atComputer = (t = C.clock.now()) => t - lastAt < WINDOW;

/** should a phone push of this kind wait? @param {string} kind @param {string} [sub] alert kind */
function quiet(kind, sub) {
  if (!atComputer()) return false;
  if (!require('./ntfy').prefs().quietAtPc || require('../control/approve').cfg().away) return false;
  return kind === 'waiting' || kind === 'done' || (kind === 'alert' && sub === 'ctx');
}

/** run fn once you are no longer at the computer (checks again if you came back meanwhile) */
function afterLeaving(fn) {
  const wait = Math.max(1000, lastAt + WINDOW - C.clock.now() + 1000);
  setTimeout(() => (atComputer() ? afterLeaving(fn) : fn()), wait).unref();
}

/** a push held back while you were at the computer: send it after you leave, only if it is still true */
function holdBack(kind, s, a, send) {
  const since = kind === 'waiting' ? a.waitSince : a.idleSince;
  afterLeaving(() => {
    if (kind === 'waiting' && !(a.status === 'waiting' && a.waitSince === since)) return;
    if (kind === 'done' && !(a.status === 'idle' && a.idleSince === since && !s.ended)) return;
    send();
  });
}

module.exports = { seen, atComputer, quiet, holdBack, WINDOW, reset: () => (lastAt = 0) };
