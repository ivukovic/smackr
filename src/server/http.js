'use strict';
// Shared HTTP helpers: JSON responses, reading the body, security headers.
// Scripts and styles are external files (/js, /css) — scripts only from our own origin, no inline code.
const CSP =
  "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; connect-src 'self'; img-src 'self' data:; manifest-src 'self'; worker-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";
const SECURITY_HEADERS = {
  'x-content-type-options': 'nosniff',
  'x-frame-options': 'DENY',
  'referrer-policy': 'no-referrer',
  'cache-control': 'no-store',
};
const MAX_BODY = 16e6;

function json(res, o, code = 200, extra = {}) {
  res.writeHead(code, { 'content-type': 'application/json', ...extra });
  res.end(JSON.stringify(o));
}
function readJson(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0,
      over = false;
    req.on('data', c => {
      size += c.length;
      if (size <= MAX_BODY) chunks.push(c);
      else over = true;
    });
    req.on('end', () => {
      if (over) return reject(httpError(413, 'prevelik zahtjev'));
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}') || {});
      } catch {
        reject(httpError(400, 'neispravan JSON'));
      }
    });
    req.on('error', reject);
  });
}
// an error with an HTTP status — the router turns it into { ok: false, error }
/** @returns {Error & { status: number }} */
function httpError(status, message) {
  return Object.assign(new Error(message), { status });
}
const query = req => new URL(req.url, 'http://x').searchParams;

module.exports = { CSP, SECURITY_HEADERS, json, readJson, httpError, query };
