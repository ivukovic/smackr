'use strict';
// Translations. Source strings are English (gettext style); other languages map English → translation.
// Dictionaries live in src/ui/i18n/<lang>.json and are shared by the server and the browser UI.
const fs = require('fs');
const path = require('path');
const C = require('./config');

const LANGS = ['en', 'hr'];
const FILE = () => path.join(C.DATA_DIR, 'prefs.json');
const dicts = {};
let lang = null;

function load(l) {
  if (l === 'en') return {};
  if (!dicts[l]) {
    try {
      const a = require('./assets').get('/i18n/' + l + '.json');
      dicts[l] = a ? JSON.parse(String(a[1])) : {};
    } catch {
      dicts[l] = {};
    }
  }
  return dicts[l];
}

/** current server language (notifications, messages in the UI feed); default English */
function current() {
  if (lang) return lang;
  let l = C.env('LANG');
  if (!l) {
    try {
      l = JSON.parse(fs.readFileSync(FILE(), 'utf8')).lang;
    } catch {
      /* no preferences yet */
    }
  }
  lang = LANGS.includes(l) ? l : 'en';
  return lang;
}

function setLang(l) {
  if (!LANGS.includes(l)) throw new Error('unknown language');
  lang = l;
  fs.mkdirSync(C.DATA_DIR, { recursive: true });
  fs.writeFileSync(FILE(), JSON.stringify({ lang: l }, null, 2), { mode: 0o600 });
  return l;
}

/**
 * Translate an English source string. Placeholders: {name}.
 * @param {string} s @param {Record<string, any>} [vars]
 */
function t(s, vars) {
  const l = current();
  let r = (l !== 'en' && load(l)[s]) || s;
  if (vars) r = r.replace(/\{(\w+)\}/g, (m, k) => (vars[k] !== undefined ? String(vars[k]) : m));
  return r;
}

module.exports = {
  t,
  current,
  setLang,
  LANGS,
  reset: () => {
    lang = null;
  },
};
