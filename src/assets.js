'use strict';
// Development version: the UI is read from src/ui. In the bundled file (dist) the build replaces this module with embedded content.
const fs = require('fs');
const path = require('path');

const UI = path.join(__dirname, 'ui');
const TYPE = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.webmanifest': 'application/manifest+json',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
};
// friendly page addresses
const ALIAS = {
  '/': 'index.html',
  '/pregled': 'pregled.html',
  '/pair': 'pair.html',
  '/radar.ico': 'icon-192.png',
  '/icon.png': 'icon-192.png',
};

// every file under src/ui (and subfolders) is served at /<path>
function scan(dir = UI, base = '') {
  const out = {};
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const rel = base ? base + '/' + e.name : e.name;
    if (e.isDirectory()) Object.assign(out, scan(path.join(dir, e.name), rel));
    else if (TYPE[path.extname(e.name)]) out['/' + rel] = [TYPE[path.extname(e.name)], rel];
  }
  for (const [url, f] of Object.entries(ALIAS)) if (out['/' + f]) out[url] = out['/' + f];
  return out;
}
const FILES = scan();
function get(url) {
  const t = FILES[url];
  if (!t) return null;
  return [t[0], fs.readFileSync(path.join(UI, t[1]))];
}
module.exports = { get, list: () => Object.keys(FILES), files: FILES };
