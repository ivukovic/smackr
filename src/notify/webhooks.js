'use strict';
// Outgoing webhooks: one generic way to reach Slack, Home Assistant or anything that takes an HTTP POST.
// https only (http just for this computer), minimal content by default, no redirects, 5 s timeout, one retry.
// The secret is stored 0600 and never logged or returned to the UI.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const C = require('../config');
const { t: tr } = require('../i18n');
const state = require('../core/state');
const log = require('../log');
const { alertText } = require('./ntfy');

const FILE = () => path.join(C.DATA_DIR, 'webhooks.json');
const EVENTS = ['waiting', 'done', 'loop', 'alert', 'ctx'];
const PLACEHOLDERS = ['event', 'project', 'session', 'agent', 'title', 'text', 'at'];
const MAX = 20;
/** @type {Map<string, {at: number, ok: boolean, error: string}>} */
const lastResult = new Map();

function list() {
  try {
    const l = JSON.parse(fs.readFileSync(FILE(), 'utf8'));
    return Array.isArray(l) ? l : [];
  } catch {
    return [];
  }
}
function save(l) {
  fs.mkdirSync(C.DATA_DIR, { recursive: true });
  fs.writeFileSync(FILE(), JSON.stringify(l, null, 2), { mode: 0o600 });
}
/** for the UI: the secret only as "set" */
const publicList = () => list().map(w => ({ ...w, secret: undefined, hasSecret: !!w.secret, last: lastResult.get(w.id) || null }));

/** https anywhere; http only to this computer; no credentials in the URL */
function checkUrl(raw) {
  let u;
  try {
    u = new URL(String(raw || '').trim());
  } catch {
    throw new Error(tr('not a valid URL'));
  }
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(u.hostname);
  if (!(u.protocol === 'https:' || (u.protocol === 'http:' && local))) throw new Error(tr('only https:// (or http:// to this computer)'));
  if (u.username || u.password) throw new Error(tr('no user name or password in the URL — use the secret'));
  return u.toString();
}

function add({ url, events, project, secret, template, details }) {
  const l = list();
  if (l.length >= MAX) throw new Error(tr('at most {n} webhooks', { n: MAX }));
  const ev = (Array.isArray(events) ? events : []).filter(e => EVENTS.includes(e));
  if (!ev.length) throw new Error(tr('pick at least one event'));
  const tpl = String(template || '').slice(0, 4000);
  const w = {
    id: crypto.randomBytes(6).toString('hex'),
    url: checkUrl(url),
    events: ev,
    project: String(project || '').slice(0, 500),
    secret: String(secret || '').slice(0, 500),
    template: tpl,
    details: !!details,
  };
  l.push(w);
  save(l);
  return w;
}
function remove(id) {
  save(list().filter(w => w.id !== id));
  lastResult.delete(id);
}

// JSON-escaped value without the quotes, so a JSON template stays valid
const jsonInner = v => JSON.stringify(String(v)).slice(1, -1);

/** the request body for one webhook */
function body(w, d) {
  // minimal: no prompt text anywhere — the session title is the first prompt, so only its id goes out
  const v = { ...d, text: w.details ? d.text : d.short, session: w.details ? d.session : d.sessionId };
  delete v.short;
  delete v.sessionId;
  if (!w.template) return { type: 'application/json', data: JSON.stringify(v) };
  const data = w.template.replace(/\{(\w+)\}/g, (m, k) => (PLACEHOLDERS.includes(k) ? jsonInner(v[k] ?? '') : m));
  let type = 'text/plain; charset=utf-8';
  try {
    JSON.parse(data);
    type = 'application/json';
  } catch {
    /* plain text */
  }
  return { type, data };
}

async function post(w, b, retry = true) {
  try {
    const r = await fetch(w.url, {
      method: 'POST',
      headers: { 'content-type': b.type, 'user-agent': 'Smackr/' + C.VERSION, ...(w.secret ? { 'x-smackr-secret': w.secret } : {}) },
      body: b.data,
      redirect: 'manual',
      signal: AbortSignal.timeout(5000),
    });
    if (r.status >= 300) throw new Error('HTTP ' + r.status);
    lastResult.set(w.id, { at: C.clock.now(), ok: true, error: '' });
  } catch (e) {
    if (retry) {
      await new Promise(res => setTimeout(res, 2000).unref());
      return post(w, b, false);
    }
    const error = String((e && e.message) || e).slice(0, 200);
    lastResult.set(w.id, { at: C.clock.now(), ok: false, error });
    log.error('Webhook ' + new URL(w.url).host + ': ' + error); // the host only — the path may hold a token
  }
}

/** an event from the state → every webhook that wants it */
function deliver(event, s, a, title, text, short) {
  const d = {
    event,
    project: state.baseName(s.project),
    session: s.title || s.id,
    sessionId: s.id,
    agent: a ? (a.parent ? a.name : 'Claude') : '',
    title,
    text,
    short,
    at: new Date(C.clock.now()).toISOString(),
  };
  const all = list().filter(w => w.events.includes(event) && (!w.project || w.project === s.project));
  return Promise.all(all.map(w => post(w, body(w, d))));
}

function start() {
  const proj = s => state.baseName(s.project);
  state.on('waiting', (s, a) =>
    deliver(
      'waiting',
      s,
      a,
      `⏳ ${proj(s)}: ` + tr('waiting for you'),
      a.waitMsg || '',
      tr('The agent is waiting for your answer or permission.'),
    ),
  );
  state.on('done', (s, a) =>
    deliver('done', s, a, `✓ ${proj(s)}: ` + tr('done'), s.title || '', tr('Claude finished and is waiting for the next prompt.')),
  );
  state.on('loop', (s, a, msg) =>
    deliver('loop', s, a, `↻ ${proj(s)}: ` + tr('loop'), msg || '', tr('The agent keeps repeating the same steps.')),
  );
  state.on('alert', (s, a, sub, text) => {
    const [title, short] = alertText(sub, proj(s), '', '');
    deliver(sub === 'ctx' ? 'ctx' : 'alert', s, a, title, text, short);
  });
}

/** a test delivery to one webhook (⚙ → Test) */
async function test(id) {
  const w = list().find(x => x.id === id);
  if (!w) throw new Error(tr('no such webhook'));
  const msg = tr('Test from Smackr — it works.');
  await post(
    w,
    body(w, {
      event: 'test',
      project: 'smackr',
      session: '',
      sessionId: '',
      agent: '',
      title: 'Smackr',
      text: msg,
      short: msg,
      at: new Date().toISOString(),
    }),
    false,
  );
  return lastResult.get(id);
}

module.exports = { start, list, publicList, add, remove, test, checkUrl, body, EVENTS, _deliver: deliver };
