'use strict';
// Dependency-free Web Push: notifications go straight to the installed Smackr app (PWA) on the phone and computer.
// Encryption: RFC 8291 (aes128gcm, RFC 8188), authorization: VAPID (RFC 8292, ES256 JWT).
const fs = require('fs');
const path = require('path');
const http = require('http');
const https = require('https');
const crypto = require('crypto');
const C = require('../config');
const { t: tr } = require('../i18n');
const state = require('../core/state');
const presence = require('./presence');
const log = require('../log');

const b64u = b => Buffer.from(b).toString('base64url');
const unb64u = s => Buffer.from(String(s), 'base64url');
const KEYS = () => path.join(C.DATA_DIR, 'vapid.json');
const SUBS = () => path.join(C.DATA_DIR, 'push-subs.json');

// ---------- VAPID keys (generated once) ----------
let keys = null;
function vapid() {
  if (keys) return keys;
  try {
    keys = JSON.parse(fs.readFileSync(KEYS(), 'utf8'));
    if (keys.publicKey && keys.privateKey) return keys;
  } catch {
    /* none */
  }
  const ec = crypto.createECDH('prime256v1');
  ec.generateKeys();
  keys = { publicKey: b64u(ec.getPublicKey()), privateKey: b64u(ec.getPrivateKey()), subject: 'mailto:radar@localhost' };
  fs.mkdirSync(C.DATA_DIR, { recursive: true });
  fs.writeFileSync(KEYS(), JSON.stringify(keys), { mode: 0o600 });
  return keys;
}
function privateKeyObject(k) {
  const pub = unb64u(k.publicKey);
  return crypto.createPrivateKey({
    key: { kty: 'EC', crv: 'P-256', d: k.privateKey, x: b64u(pub.subarray(1, 33)), y: b64u(pub.subarray(33, 65)) },
    format: 'jwk',
  });
}
function vapidHeader(endpoint, k = vapid(), now = Math.floor(Date.now() / 1000)) {
  const aud = new URL(endpoint).origin;
  const head = b64u(JSON.stringify({ typ: 'JWT', alg: 'ES256' }));
  const body = b64u(JSON.stringify({ aud, exp: now + 12 * 3600, sub: k.subject || 'mailto:radar@localhost' }));
  const sig = crypto.sign('sha256', Buffer.from(head + '.' + body), { key: privateKeyObject(k), dsaEncoding: 'ieee-p1363' });
  return `vapid t=${head}.${body}.${b64u(sig)}, k=${k.publicKey}`;
}

// ---------- RFC 8291 encryption ----------
function hkdf(salt, ikm, info, len) {
  return Buffer.from(crypto.hkdfSync('sha256', ikm, salt, info, len));
}
function encrypt(payload, sub, { salt = crypto.randomBytes(16), asPrivate = null, rs = 4096 } = {}) {
  const uaPublic = unb64u(sub.keys.p256dh),
    auth = unb64u(sub.keys.auth);
  const ec = crypto.createECDH('prime256v1');
  if (asPrivate) ec.setPrivateKey(unb64u(asPrivate));
  else ec.generateKeys();
  const asPublic = ec.getPublicKey();
  const shared = ec.computeSecret(uaPublic);
  const ikm = hkdf(auth, shared, Buffer.concat([Buffer.from('WebPush: info\0'), uaPublic, asPublic]), 32);
  const cek = hkdf(salt, ikm, Buffer.from('Content-Encoding: aes128gcm\0'), 16);
  const nonce = hkdf(salt, ikm, Buffer.from('Content-Encoding: nonce\0'), 12);
  const cipher = crypto.createCipheriv('aes-128-gcm', cek, nonce);
  const ct = Buffer.concat([cipher.update(Buffer.concat([Buffer.from(payload), Buffer.from([2])])), cipher.final(), cipher.getAuthTag()]);
  const rsBuf = Buffer.alloc(4);
  rsBuf.writeUInt32BE(rs);
  return Buffer.concat([salt, rsBuf, Buffer.from([asPublic.length]), asPublic, ct]);
}

// ---------- subscriptions ----------
function subs() {
  try {
    return JSON.parse(fs.readFileSync(SUBS(), 'utf8'));
  } catch {
    return [];
  }
}
function saveSubs(list) {
  fs.mkdirSync(C.DATA_DIR, { recursive: true });
  fs.writeFileSync(SUBS(), JSON.stringify(list, null, 2), { mode: 0o600 });
}
function validSub(s) {
  try {
    const u = new URL(s.endpoint);
    if (!/^https?:$/.test(u.protocol)) return false;
  } catch {
    return false;
  }
  return s.keys && unb64u(s.keys.p256dh).length === 65 && unb64u(s.keys.auth).length === 16;
}
function subscribe(s, label, dev) {
  if (!s || !validSub(s)) throw new Error(tr('invalid subscription'));
  const list = subs().filter(x => x.endpoint !== s.endpoint);
  list.push({
    endpoint: s.endpoint,
    keys: { p256dh: s.keys.p256dh, auth: s.keys.auth },
    label: String(label || '').slice(0, 80),
    dev: dev || null,
    at: Date.now(),
  });
  saveSubs(list.slice(-20));
}
function unsubscribe(endpoint) {
  saveSubs(subs().filter(x => x.endpoint !== endpoint));
}
// a revoked device no longer gets notifications
function removeDevice(dev) {
  if (dev) saveSubs(subs().filter(x => x.dev !== dev));
}

// ---------- sending ----------
function sendOne(sub, payload, { ttl = 3600, urgency = 'high' } = {}) {
  return new Promise(resolve => {
    let body;
    try {
      body = encrypt(JSON.stringify(payload), sub);
    } catch (e) {
      return resolve({ ok: false, error: e.message });
    }
    const u = new URL(sub.endpoint);
    const mod = u.protocol === 'http:' ? http : https;
    const req = mod.request(
      u,
      {
        method: 'POST',
        timeout: 10000,
        headers: {
          'content-type': 'application/octet-stream',
          'content-encoding': 'aes128gcm',
          'content-length': body.length,
          ttl: String(ttl),
          urgency,
          authorization: vapidHeader(sub.endpoint),
        },
      },
      res => {
        res.resume();
        res.on('end', () => resolve({ ok: res.statusCode < 300, status: res.statusCode }));
      },
    );
    req.on('error', e => resolve({ ok: false, error: e.message }));
    req.on('timeout', () => {
      req.destroy();
      resolve({ ok: false, error: 'timeout' });
    });
    req.end(body);
  });
}
async function sendAll(payload, opts) {
  const list = subs();
  const res = await Promise.all(list.map(s => sendOne(s, payload, opts)));
  const gone = list.filter((s, i) => res[i].status === 404 || res[i].status === 410); // the subscription no longer exists
  if (gone.length) saveSubs(list.filter(s => !gone.includes(s)));
  for (const r of res) if (!r.ok && r.status !== 404 && r.status !== 410) log.warn('Web Push not sent: ' + (r.error || r.status));
  return { sent: res.filter(r => r.ok).length, total: list.length };
}

// ---------- what is sent ----------
// texts the service worker shows (it cannot read the dictionary itself)
const labels = () => ({
  allow: tr('✓ Allow'),
  deny: tr('✗ Deny'),
  allowed: tr('✓ Allowed'),
  denied: tr('✗ Denied'),
  failed: tr('Failed'),
  continues: tr('Claude continues.'),
  unreachable: tr('Smackr is not reachable.'),
});
const last = new Map();
function notify(kind, s, a, detail) {
  if (!subs().length) return;
  const c = require('./ntfy').cfg() || {}; // honours the same notification-kind settings as ntfy
  const want = { waiting: c.waiting !== false, loop: c.loop !== false, done: !!c.done, stuck: !!c.stuck, alert: c.alert !== false };
  if (!want[kind]) return;
  if (presence.quiet(kind, kind === 'alert' ? detail.sub : '')) return presence.holdBack(kind, s, a, () => notify(kind, s, a, detail));
  const key = s.id + '|' + a.id + '|' + kind + (kind === 'alert' ? detail.sub : ''),
    t = C.clock.now();
  if (last.get(key) > t - 30e3) return;
  last.set(key, t);
  const proj = state.baseName(s.project),
    who = a.parent ? ' / ' + a.name : '';
  const ap = kind === 'waiting' ? require('../control/approve').forAgent(s.id, a.id, 'perm') : null;
  const P =
    {
      waiting: { title: `⏳ ${proj}${who} ` + tr('is waiting for you'), body: a.waitMsg || tr('Claude needs your answer.') },
      loop: { title: `↻ ${proj}${who}: ` + tr('loop'), body: detail || tr('The agent keeps repeating the same steps.') },
      done: { title: `✓ ${proj}: ` + tr('done'), body: s.title || tr('Claude is waiting for the next prompt.') },
      stuck: { title: `⚠ ${proj}${who}: ` + tr('no signal'), body: tr('The agent has not reported for a while.') },
      alert: null,
    }[kind] || alertPayload(proj, who, detail);
  sendAll(
    { ...P, tag: key, kind, session: s.id, token: ap ? ap.token : null, url: '/', labels: labels() },
    { urgency: kind === 'waiting' ? 'high' : 'normal' },
  );
}
function start() {
  state.on('waiting', (s, a) => notify('waiting', s, a));
  state.on('loop', (s, a, m) => notify('loop', s, a, m));
  state.on('done', (s, a) => notify('done', s, a));
  state.on('alert', (s, a, sub, text) => notify('alert', s, a, { sub, text }));
}
// push payloads leave the computer (through the browser's push service, end-to-end encrypted) — the text stays short
function alertPayload(proj, who, detail) {
  const [title, body] = require('./ntfy').alertText(detail.sub, proj, who, detail.text);
  return { title, body };
}

module.exports = {
  removeDevice,
  vapid,
  vapidHeader,
  encrypt,
  subscribe,
  unsubscribe,
  subs,
  sendOne,
  sendAll,
  notify,
  start,
  reset() {
    keys = null;
    last.clear();
  },
};
