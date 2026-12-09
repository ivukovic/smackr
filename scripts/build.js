#!/usr/bin/env node
'use strict';
// Bundles src/**/*.js and src/ui/** into one file: dist/smackr.js (no dependencies, also works as an .exe).
// The source stays split into modules; this is only packaging for an easy install.
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const SRC = path.join(ROOT, 'src');
const OUT = path.join(ROOT, 'dist', 'smackr.js');
const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));

// check: the version in package.json and config.js must match
const ver = (fs.readFileSync(path.join(SRC, 'config.js'), 'utf8').match(/VERSION = '([^']+)'/) || [])[1];
if (ver !== pkg.version) {
  console.error(`Version mismatch: package.json ${pkg.version}, config.js ${ver}`);
  process.exit(1);
}

// all modules (except the UI and the development assets.js), key = path without .js, e.g. "core/state"
function walk(dir, base = '') {
  const out = [];
  for (const e of fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
    const rel = base ? base + '/' + e.name : e.name;
    if (e.isDirectory()) {
      if (rel !== 'ui') out.push(...walk(path.join(dir, e.name), rel));
    } else if (e.name.endsWith('.js') && rel !== 'assets.js') out.push(rel);
  }
  return out;
}
const modules = walk(SRC);

// embedded UI
const assets = require(path.join(SRC, 'assets.js'));
const files = assets.files;
const uiData = {};
for (const f of new Set(Object.values(files).map(x => x[1]))) {
  const buf = fs.readFileSync(path.join(SRC, 'ui', f));
  uiData[f] = /\.(png|ico)$/.test(f) ? { b64: buf.toString('base64') } : { text: buf.toString('utf8') };
}
const assetsModule = `'use strict';
// embedded UI (generated from src/ui) — decoded only when needed
const FILES = ${JSON.stringify(files)};
const DATA = ${JSON.stringify(uiData)};
const cache = {};
function get(url) {
  const t = FILES[url];
  if (!t) return null;
  if (!cache[t[1]]) { const d = DATA[t[1]]; cache[t[1]] = d.b64 ? Buffer.from(d.b64, 'base64') : d.text; }
  return [t[0], cache[t[1]]];
}
module.exports = { get, list: () => Object.keys(FILES), files: FILES };
`;

const wrap = (key, code) =>
  `  ${JSON.stringify(key)}: function (module, exports, require, __dirname) {\n${code.replace(/^'use strict';\n/, '')}\n  },\n`;
let out = `#!/usr/bin/env node
// Smackr ${pkg.version} — ${pkg.description}
// One file, no dependencies. Source code: src/ (this file is generated: npm run build).
//   node smackr.js            start
//   node smackr.js help       all commands
'use strict';
const __modules = {
`;
for (const f of modules) out += wrap(f.replace(/\.js$/, ''), fs.readFileSync(path.join(SRC, f), 'utf8'));
out += wrap('assets', assetsModule);
out += `};
const __cache = {};
const __join = (dir, rel) => { const p = dir ? dir.split('/') : []; for (const s of rel.replace(/\\.js$/, '').split('/')) { if (s === '..') p.pop(); else if (s !== '.') p.push(s); } return p.join('/'); };
function __require(key) {
  if (!__modules[key] && __modules[key + '/index']) key += '/index';     // folder with index.js
  if (!__modules[key]) throw new Error('Smackr: no module ' + key);
  if (!__cache[key]) {
    const m = { exports: {} }; __cache[key] = m;
    const dir = key.includes('/') ? key.slice(0, key.lastIndexOf('/')) : '';
    __modules[key](m, m.exports, name => name[0] === '.' ? __require(__join(dir, name)) : require(name), __dirname);
  }
  return __cache[key].exports;
}
__require('main');
`;
fs.mkdirSync(path.dirname(OUT), { recursive: true });
fs.writeFileSync(OUT, out);
console.log(
  'dist/smackr.js  ' +
    (out.length / 1024).toFixed(0) +
    ' KB  (' +
    modules.length +
    ' modules + ' +
    Object.keys(uiData).length +
    ' UI files)',
);
