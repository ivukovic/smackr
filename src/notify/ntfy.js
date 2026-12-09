'use strict';
// Push notifications to the phone via ntfy (ntfy.sh or your own server).
const fs = require('fs');
const crypto = require('crypto');
const C = require('../config');
const { t: tr } = require('../i18n');
const tailscale = require('../net/tailscale');
const presence = require('./presence');
const state = require('../core/state');
const log = require('../log');

const DEF = {
  enabled: true,
  server: 'https://ntfy.sh',
  topic: '',
  token: '',
  delaySec: 0,
  waiting: true,
  loop: true,
  done: true,
  stuck: false,
  alert: true,
  details: false,
  ctxPct: 80, // context alert threshold (%), 0 = off
  quietAtPc: true, // no phone pushes for waiting/done/context while you are at the computer
  click: '',
};
let cache = { mtime: -1, cfg: null };
const REPLY_URL = 'https://claude.ai/code';
const lastPush = new Map();

function readRaw() {
  try {
    return JSON.parse(fs.readFileSync(C.NOTIFY_FILE, 'utf8').replace(/^﻿/, ''));
  } catch {
    return null;
  }
}
// active settings (null = off)
function cfg() {
  try {
    const st = fs.statSync(C.NOTIFY_FILE);
    if (st.mtimeMs !== cache.mtime) cache = { mtime: st.mtimeMs, cfg: { ...DEF, ...(readRaw() || {}) } };
  } catch {
    cache = { mtime: -1, cfg: null };
  }
  const c = cache.cfg;
  return c && c.enabled && c.topic ? c : null;
}
/** all notification preferences, also when ntfy itself is off (context alert, quiet at the computer) */
function prefs() {
  return { ...DEF, ...(readRaw() || {}) };
}
function publicCfg() {
  const r = readRaw();
  if (!r) return null;
  const c = { ...DEF, ...r };
  delete c.token;
  return c;
}
function update(patch) {
  const cur = readRaw() || {};
  const allowed = [
    'enabled',
    'server',
    'topic',
    'token',
    'delaySec',
    'waiting',
    'loop',
    'done',
    'stuck',
    'alert',
    'details',
    'ctxPct',
    'quietAtPc',
    'click',
    'desktop',
    'desktopDone',
  ];
  for (const k of allowed) if (patch[k] !== undefined) cur[k] = patch[k];
  if (cur.delaySec !== undefined) cur.delaySec = Math.max(0, Math.min(3600, Number(cur.delaySec) || 0));
  if (cur.ctxPct !== undefined) {
    const v = Math.round(Number(cur.ctxPct) || 0);
    cur.ctxPct = v > 0 ? Math.max(50, Math.min(95, v)) : 0;
  }
  if (cur.quietAtPc !== undefined) cur.quietAtPc = !!cur.quietAtPc;
  if (cur.server && !/^https?:\/\//i.test(cur.server)) throw new Error(tr('the server must start with http:// or https://'));
  if (cur.enabled && !cur.topic) cur.topic = newTopic();
  fs.mkdirSync(C.DATA_DIR, { recursive: true });
  fs.writeFileSync(C.NOTIFY_FILE, JSON.stringify({ ...DEF, ...cur }, null, 2), { mode: 0o600 });
  cache.mtime = -1;
}
function newTopic() {
  const chars = 'abcdefghijkmnpqrstuvwxyz23456789';
  return 'smackr-' + [...crypto.randomBytes(24)].map(b => chars[b % chars.length]).join('');
}

async function send(c, title, message, priority, tags, actions) {
  const tsHost = tailscale.host();
  const click = c.click || (tsHost ? 'https://' + tsHost + '/' : '');
  const body = { topic: c.topic, title, message: message || ' ', priority, tags };
  if (actions) body.actions = actions;
  if (click) body.click = click;
  const headers = { 'content-type': 'application/json' };
  if (c.token) headers.authorization = 'Bearer ' + c.token;
  const r = await fetch(String(c.server).replace(/\/+$/, '') + '/', {
    method: 'POST',
    headers,
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(8000),
  });
  if (!r.ok) throw new Error('ntfy HTTP ' + r.status + ' ' + (await r.text()).slice(0, 200));
}

function push(kind, s, a, detail) {
  const c = cfg();
  if (!c || !c[kind]) return;
  if (presence.quiet(kind, kind === 'alert' ? detail.sub : '')) return presence.holdBack(kind, s, a, () => push(kind, s, a, detail));
  const key = s.id + '|' + a.id + '|' + kind + (kind === 'alert' ? detail.sub : ''),
    t = C.clock.now();
  if (lastPush.get(key) > t - 60e3) return; // the same notification at most once a minute
  lastPush.set(key, t);
  if (lastPush.size > 2000) lastPush.clear();
  const proj = state.baseName(s.project);
  const who = a.parent ? ' / ' + a.name : '';
  const M = {
    waiting: [
      `⏳ ${proj}${who}: ` + tr('waiting for you'),
      c.details ? a.waitMsg || s.title : tr('The agent is waiting for your answer or permission.'),
      5,
      ['hourglass'],
    ],
    loop: [`↻ ${proj}${who}: ` + tr('loop'), c.details ? detail : tr('The agent keeps repeating the same steps.'), 4, ['repeat']],
    done: [
      `✓ ${proj}: ` + tr('done'),
      c.details ? s.title : tr('Claude finished and is waiting for the next prompt.'),
      3,
      ['white_check_mark'],
    ],
    stuck: [
      `⚠ ${proj}${who}: ` + tr('no signal'),
      c.details ? (a.tool ? a.tool + ' ' : '') + a.detail : tr('The agent has not reported for a while.'),
      3,
      ['warning'],
    ],
    alert: kind === 'alert' ? [...alertText(detail.sub, proj, who, c.details ? detail.text : ''), 4, ['warning']] : null,
  }[kind];
  // notification button: reply right away in the Claude app (Remote Control)
  let actions =
    kind === 'waiting' || kind === 'done' ? [{ action: 'view', label: tr('Reply in Claude'), url: REPLY_URL, clear: true }] : null;
  const ap = kind === 'waiting' ? require('../control/approve').forAgent(s.id, a.id, 'perm') : null;
  const tsHost = tailscale.host();
  if (ap && tsHost)
    actions = [
      { action: 'http', label: tr('✓ Allow'), url: `https://${tsHost}/d/${ap.token}/allow`, method: 'POST', clear: true },
      { action: 'http', label: tr('✗ Deny'), url: `https://${tsHost}/d/${ap.token}/deny`, method: 'POST', clear: true },
      actions[0],
    ];
  send(c, M[0], M[1], M[2], M[3], actions).catch(e => log.warn('Push not sent: ' + e.message));
}

// "waiting" and "done" only after delaySec — if you answer on the computer before that, the phone stays quiet
function later(kind, s, a) {
  const c = cfg();
  if (!c || !c[kind]) return;
  const since = kind === 'waiting' ? a.waitSince : a.idleSince;
  setTimeout(
    () => {
      if (kind === 'waiting' && a.status === 'waiting' && a.waitSince === since) push(kind, s, a);
      if (kind === 'done' && a.status === 'idle' && a.idleSince === since && !s.ended) push(kind, s, a);
    },
    Math.max(0, Number(c.delaySec) || 0) * 1000,
  ).unref();
}

let timer = null;
function start() {
  state.on('waiting', (s, a) => later('waiting', s, a));
  state.on('done', (s, a) => later('done', s, a));
  state.on('loop', (s, a, msg) => push('loop', s, a, msg));
  state.on('alert', (s, a, sub, text) => push('alert', s, a, { sub, text }));
  timer = setInterval(() => {
    const c = cfg();
    if (!c || !c.stuck) return;
    const t = C.clock.now();
    for (const s of state.sessions().values())
      for (const a of Object.values(s.agents)) {
        if (!a.stuckPushed && state.effectiveStatus(s, a, t) === 'stuck') {
          a.stuckPushed = true;
          push('stuck', s, a);
        }
      }
  }, 30e3);
  timer.unref();
}
function stop() {
  if (timer) clearInterval(timer);
  timer = null;
  lastPush.clear();
}

async function test() {
  const c = cfg();
  if (!c) return { ok: false, error: tr('Push is not enabled.') };
  try {
    await send(c, '✓ Smackr', tr('Test notification — push works.'), 3, ['satellite']);
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e.message };
  }
}

/**
 * Title and text of an alert (API error, auto mode blocked a step); without text a generic sentence.
 * @returns {[string, string]}
 */
function alertText(sub, proj, who, text) {
  if (sub === 'ctx') return [`🧠 ${proj}${who}: ` + tr('context almost full'), text || tr('Claude will compact soon.')];
  return sub === 'apierror'
    ? [`⚠ ${proj}${who}: ` + tr('API error'), text || tr('Claude stopped because of an API error.')]
    : [`🛑 ${proj}${who}: ` + tr('blocked by auto mode'), text || tr('Auto mode blocked a step.')];
}

module.exports = { start, stop, test, update, publicCfg, prefs, cfg, alertText, DEF };
