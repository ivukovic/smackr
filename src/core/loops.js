'use strict';
// Loop detection: the same tool call repeated several times, or ping-pong between two calls.
const crypto = require('crypto');
const C = require('../config');

// call signature for loop detection — only a hash is stored, never the raw input
function sig(tool, input, hash) {
  if (hash) return tool + '#' + hash;
  let raw;
  try {
    raw = JSON.stringify(input ?? {});
  } catch {
    raw = '';
  }
  return tool + '#' + crypto.createHash('sha256').update(raw).digest('base64url').slice(0, 16);
}

function detectLoop(sigs, repeat = C.LOOP_REPEAT) {
  if (!sigs.length) return null;
  const last = sigs[sigs.length - 1];
  const c = sigs.filter(x => x === last).length;
  if (c >= repeat) return { kind: 'repeat', count: c };
  if (sigs.length >= 6) {
    const l = sigs.slice(-6);
    if (l[0] !== l[1] && l[0] === l[2] && l[2] === l[4] && l[1] === l[3] && l[3] === l[5]) return { kind: 'pingpong', count: 3 };
  }
  return null;
}
module.exports = { sig, detectLoop };
