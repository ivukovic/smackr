'use strict';
// Diagnostics: the shape of recent events WITHOUT content (only types and lengths), for /api/debug.
const { now } = require('./store');

const KEEP_VALUES = new Set([
  'hook_event_name',
  'tool_name',
  'notification_type',
  'agent_type',
  'source',
  'reason',
  'trigger',
  'permission_mode',
  'stop_hook_active',
]);
const ring = [];

/** shape of a value: "<string 42>", "<id 36>", … — actual values are kept only for harmless fields */
function shape(v, key, depth = 0) {
  if (KEEP_VALUES.has(key) && (typeof v === 'string' || typeof v === 'boolean')) return v;
  if (v === null) return null;
  if (Array.isArray(v)) {
    if (depth > 3) return `<array ${v.length}>`;
    return v
      .slice(0, 3)
      .map(x => shape(x, '', depth + 1))
      .concat(v.length > 3 ? [`<+${v.length - 3}>`] : []);
  }
  if (typeof v === 'object') {
    if (depth > 3) return '<object>';
    const o = {};
    for (const k of Object.keys(v).slice(0, 40)) o[k] = shape(v[k], k, depth + 1);
    return o;
  }
  if (typeof v === 'string') return /_id$|^id$/.test(key) ? `<id ${v.length}>` : `<string ${v.length}>`;
  return typeof v === 'number' ? '<number>' : typeof v === 'boolean' ? v : `<${typeof v}>`;
}

function record(p) {
  ring.push({ t: now(), shape: shape(p, '') });
  if (ring.length > 300) ring.shift();
}

module.exports = {
  shape,
  record,
  events: () => ring.slice(),
  clear: () => {
    ring.length = 0;
  },
};
