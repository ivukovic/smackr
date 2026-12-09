'use strict';
// Who is accessing Smackr:
//   local    — a browser on this computer (loopback address and Host localhost)
//   device   — a paired device (radar_dev cookie) via Tailscale or the LAN token
//   net      — Tailscale / LAN token, pairing not yet required
//   unpaired — Tailscale / LAN token, but the device is not paired (sees only the pairing page)
//   null     — nobody (rejected)
const fs = require('fs');
const crypto = require('crypto');
const C = require('../config');
const devices = require('../net/devices');
const tailscale = require('../net/tailscale');

const LOOPBACK_IPS = ['127.0.0.1', '::1', '::ffff:127.0.0.1'];
const cookieVal = (req, name) => {
  const c = (req.headers.cookie || '')
    .split(';')
    .map(x => x.trim())
    .find(x => x.startsWith(name + '='));
  return c ? decodeURIComponent(c.slice(name.length + 1)) : '';
};

// LAN mode: token from the environment or stored in DATA_DIR (created once)
function lanToken(lan, token) {
  if (!lan || token) return token;
  try {
    token = fs.readFileSync(C.TOKEN_FILE, 'utf8').trim();
  } catch {
    /* none */
  }
  if (!token) {
    token = crypto.randomBytes(12).toString('base64url');
    try {
      fs.mkdirSync(C.DATA_DIR, { recursive: true });
      fs.writeFileSync(C.TOKEN_FILE, token, { mode: 0o600 });
    } catch {
      /* ignore */
    }
  }
  return token;
}

function createAuth({ token = '', tsUsers = '' } = {}) {
  const TS_USERS = String(tsUsers)
    .split(',')
    .map(x => x.trim().toLowerCase())
    .filter(Boolean);
  const isLocal = req => LOOPBACK_IPS.includes(req.socket.remoteAddress);
  const hostName = req =>
    String(req.headers.host || '')
      .replace(/:\d+$/, '')
      .replace(/^\[|\]$/g, '')
      .toLowerCase();
  // Host must be localhost — protects against DNS rebinding (a malicious page in your browser)
  const isLoopbackHost = req => ['localhost', '127.0.0.1', '::1'].includes(hostName(req));
  const isMachine = req => isLocal(req) && isLoopbackHost(req);
  // CSRF: browsers always send Origin with POST
  const crossOrigin = req => {
    const o = req.headers.origin;
    if (!o) return false;
    try {
      return new URL(o).host !== req.headers.host;
    } catch {
      return true;
    }
  };
  // Tailscale Serve: arrives via the local tailscaled, with a verified identity
  function tailscaleUser(req) {
    if (!isLocal(req) || !hostName(req).endsWith('.ts.net')) return null;
    const u = String(req.headers['tailscale-user-login'] || '').toLowerCase();
    if (!u || (TS_USERS.length && !TS_USERS.includes(u))) return null;
    tailscale.rememberHost(hostName(req));
    return u;
  }
  // via Tailscale: the device's real address (not 127.0.0.1)
  const clientIp = req =>
    (tailscaleUser(req) &&
      String(req.headers['x-forwarded-for'] || '')
        .split(',')[0]
        .trim()) ||
    String(req.socket.remoteAddress);
  const isHttps = req => req.headers['x-forwarded-proto'] === 'https' || hostName(req).endsWith('.ts.net');
  function tokenOk(req) {
    if (!token) return false;
    const given = new URL(req.url, 'http://x').searchParams.get('token') || cookieVal(req, 'radar');
    return given.length === token.length && crypto.timingSafeEqual(Buffer.from(given), Buffer.from(token));
  }
  function access(req) {
    if (isMachine(req)) return { level: 'local' };
    const ts = tailscaleUser(req);
    if (!ts && !tokenOk(req)) return null;
    const d = devices.check(cookieVal(req, 'radar_dev'), { ip: clientIp(req), tsUser: ts });
    if (d) return { level: 'device', device: d, ts };
    return { level: devices.requirePairing() ? 'unpaired' : 'net', ts };
  }
  // guessing limit: 20 misses in 10 min per address
  const fails = new Map();
  const blocked = ip => {
    const f = fails.get(ip);
    return !!(f && f.n >= 20 && C.clock.now() - f.t < 10 * 60e3);
  };
  function fail(ip) {
    const f = fails.get(ip);
    fails.set(ip, f && C.clock.now() - f.t < 10 * 60e3 ? { n: f.n + 1, t: f.t } : { n: 1, t: C.clock.now() });
    if (fails.size > 5000) fails.clear();
  }
  return { isLocal, isMachine, crossOrigin, tailscaleUser, clientIp, isHttps, tokenOk, access, blocked, fail, token };
}
module.exports = { createAuth, lanToken };
