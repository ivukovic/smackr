'use strict';
// Log to a file (with rotation) — important when Smackr runs in the background without a window (autostart).
const fs = require('fs');
const path = require('path');
const { LOG_FILE } = require('./config');

const MAX = 1024 * 1024;
let quiet = false;

function write(level, msg) {
  try {
    fs.mkdirSync(path.dirname(LOG_FILE), { recursive: true });
    try {
      if (fs.statSync(LOG_FILE).size > MAX) fs.renameSync(LOG_FILE, LOG_FILE + '.1');
    } catch {
      /* none */
    }
    fs.appendFileSync(LOG_FILE, new Date().toISOString() + ' ' + level + ' ' + msg + '\n');
  } catch {
    /* logging must not crash the app */
  }
}

module.exports = {
  setQuiet(v) {
    quiet = v;
  },
  info(msg) {
    write('INFO ', msg);
    if (!quiet) console.log(msg);
  },
  warn(msg) {
    write('WARN ', msg);
    if (!quiet) console.log(msg);
  },
  error(msg) {
    write('ERROR', msg);
    if (!quiet) console.error(msg);
  },
  file(msg) {
    write('INFO ', msg);
  }, // file only
};
