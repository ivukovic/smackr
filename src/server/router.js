'use strict';
// Small router: route('GET', '/api/x', handler). A handler gets { req, res, url, query, body, acc }.
//   return an object → 200 JSON · throw httpError(status, message) → { ok:false, error } · writes to res itself → return undefined
const { json, readJson, query } = require('./http');

function createRouter() {
  const routes = [];
  const add = (method, path, handler) => routes.push({ method, path, handler });
  async function handle(req, res, url, acc) {
    const r = routes.find(
      x => (x.method === req.method || x.method === '*') && (typeof x.path === 'string' ? x.path === url : x.path.test(url)),
    );
    if (!r) return false;
    try {
      const body = req.method === 'POST' ? await readJson(req) : null;
      const m = typeof r.path === 'string' ? null : r.path.exec(url);
      const out = await r.handler({ req, res, url, query: query(req), body, acc, params: m });
      if (out !== undefined && !res.headersSent) json(res, out);
    } catch (e) {
      if (!res.headersSent) json(res, { ok: false, error: e.message }, e.status || 500);
    }
    return true;
  }
  return { get: (p, h) => add('GET', p, h), post: (p, h) => add('POST', p, h), any: (p, h) => add('*', p, h), handle };
}
module.exports = { createRouter };
