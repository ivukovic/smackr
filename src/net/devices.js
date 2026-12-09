'use strict';
// Paired devices: phone, tablet, another computer. Pairing uses a one-time code (QR) from the computer Smackr runs on.
// When pairing is required, only paired devices may reach Smackr over the network (Tailscale / LAN).
// The device token lives only in an HttpOnly cookie on the device; Smackr keeps only its SHA-256 hash.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const C = require('../config');

const FILE = () => path.join(C.DATA_DIR, 'devices.json');
const CODE_TTL = 5 * 60e3;
const ALPH = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // no 0/O, 1/I
const codes = new Map(); // CODE -> { exp }
let db = null,
  rev = 0,
  lastSave = 0;
let onChange = () => {};

function load() {
  if (db) return db;
  try {
    db = JSON.parse(fs.readFileSync(FILE(), 'utf8'));
  } catch {
    db = null;
  }
  if (!db || !Array.isArray(db.devices)) db = { requirePairing: false, devices: [] };
  return db;
}
function save() {
  lastSave = C.clock.now();
  fs.mkdirSync(C.DATA_DIR, { recursive: true });
  const t = FILE() + '.tmp';
  fs.writeFileSync(t, JSON.stringify(db, null, 2), { mode: 0o600 });
  fs.renameSync(t, FILE());
}
const changed = () => {
  rev++;
  onChange();
};
const sha = t => crypto.createHash('sha256').update(String(t)).digest('hex');
const norm = c =>
  String(c || '')
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '');

function newCode() {
  for (const [k, v] of codes) if (v.exp < C.clock.now()) codes.delete(k);
  if (codes.size > 20) codes.clear();
  const b = crypto.randomBytes(8);
  let c = '';
  for (let i = 0; i < 8; i++) c += ALPH[b[i] % ALPH.length]; // 32 characters -> uniform (256 % 32 = 0)
  codes.set(c, { exp: C.clock.now() + CODE_TTL });
  return { code: c.slice(0, 4) + '-' + c.slice(4), exp: C.clock.now() + CODE_TTL };
}
function platformOf(ua) {
  ua = String(ua || '');
  if (/iPhone/.test(ua)) return 'iPhone';
  if (/iPad/.test(ua)) return 'iPad';
  if (/Android/.test(ua)) return /Mobile/.test(ua) ? 'Android' : 'Android tablet';
  if (/Macintosh|Mac OS X/.test(ua)) return 'Mac';
  if (/Windows/.test(ua)) return 'Windows';
  if (/CrOS/.test(ua)) return 'Chromebook';
  if (/Linux/.test(ua)) return 'Linux';
  return 'Device';
}
// one-time code -> new device + token (the token is returned only here, once)
/** @param {string} code @param {{ name?: string, ua?: string, ip?: string, tsUser?: string|null }} [who] */
function pair(code, { name, ua, ip, tsUser } = {}) {
  const c = norm(code),
    e = codes.get(c);
  if (!e || e.exp < C.clock.now()) {
    codes.delete(c);
    return null;
  }
  codes.delete(c);
  load();
  const token = crypto.randomBytes(32).toString('base64url');
  const platform = platformOf(ua);
  const d = {
    id: crypto.randomBytes(6).toString('hex'),
    name:
      String(name || '')
        .trim()
        .slice(0, 40) || platform,
    platform,
    hash: sha(token),
    created: C.clock.now(),
    lastSeen: C.clock.now(),
    lastIp: String(ip || ''),
    tsUser: tsUser || null,
  };
  db.devices.push(d);
  if (!db.requirePairing) db.requirePairing = true; // from the first paired device on: only paired devices are allowed
  save();
  changed();
  return { device: pub(d), token };
}
/** @param {string} token @param {{ ip?: string, tsUser?: string|null }} [who] */
function check(token, { ip, tsUser } = {}) {
  if (!token) return null;
  load();
  const h = sha(token);
  const d = db.devices.find(x => x.hash.length === h.length && crypto.timingSafeEqual(Buffer.from(x.hash), Buffer.from(h)));
  if (!d) return null;
  const t = C.clock.now();
  if (t - d.lastSeen > 30e3) {
    d.lastSeen = t;
    d.lastIp = String(ip || d.lastIp);
    if (tsUser) d.tsUser = tsUser;
    if (t - lastSave > 60e3) save();
  }
  return d;
}
const pub = d => ({
  id: d.id,
  name: d.name,
  platform: d.platform,
  created: d.created,
  lastSeen: d.lastSeen,
  lastIp: d.lastIp,
  tsUser: d.tsUser,
});
function list() {
  load();
  return db.devices.map(pub);
}
function revoke(id) {
  load();
  const n = db.devices.length;
  db.devices = db.devices.filter(d => d.id !== id);
  if (db.devices.length !== n) {
    save();
    changed();
    return true;
  }
  return false;
}
function rename(id, name) {
  load();
  const d = db.devices.find(x => x.id === id);
  if (!d) return false;
  d.name =
    String(name || '')
      .trim()
      .slice(0, 40) || d.platform;
  save();
  changed();
  return true;
}
function setRequire(on) {
  load();
  db.requirePairing = !!on;
  save();
  changed();
}
const requirePairing = () => load().requirePairing;

module.exports = {
  newCode,
  pair,
  check,
  list,
  revoke,
  rename,
  setRequire,
  requirePairing,
  platformOf,
  CODE_TTL,
  rev: () => rev,
  setOnChange(fn) {
    onChange = fn;
  },
  reset() {
    db = null;
    codes.clear();
  },
};
