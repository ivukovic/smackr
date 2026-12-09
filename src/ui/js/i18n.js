// Smackr · translations in the browser. Source strings are English; src/ui/i18n/<lang>.json maps English → translation.
// Language is per device (localStorage), English by default.
export const LANGS = { en: 'English', hr: 'Hrvatski' };
let dict = {};
export let lang = 'en';
try {
  const l = localStorage.getItem('smackr.lang');
  if (l && LANGS[l]) lang = l;
} catch {
  /* storage blocked */
}
if (lang !== 'en') {
  try {
    dict = await (await fetch('/i18n/' + lang + '.json')).json();
  } catch {
    dict = {};
  }
}
document.documentElement.lang = lang;

/** translate an English source string; placeholders {name} @param {string} s @param {Record<string, any>} [vars] */
export function t(s, vars) {
  let r = (lang !== 'en' && dict[s]) || s;
  if (vars) r = r.replace(/\{(\w+)\}/g, (m, k) => (vars[k] !== undefined ? String(vars[k]) : m));
  return r;
}

/** BCP 47 locale for dates and numbers */
export const locale = () => (lang === 'hr' ? 'hr-HR' : 'en-GB');

/** translate static HTML: elements with data-i18n (text), data-i18n-title, data-i18n-placeholder */
export function translateDom(root = document) {
  for (const el of root.querySelectorAll('[data-i18n]')) el.textContent = t(el.dataset.i18n);
  for (const el of root.querySelectorAll('[data-i18n-html]')) el.innerHTML = t(el.dataset.i18nHtml);
  for (const el of root.querySelectorAll('[data-i18n-title]')) el.title = t(el.dataset.i18nTitle);
  for (const el of root.querySelectorAll('[data-i18n-placeholder]')) el.placeholder = t(el.dataset.i18nPlaceholder);
}

/** change language for this device (and, when allowed, for notifications) and reload */
export async function setLang(l) {
  try {
    localStorage.setItem('smackr.lang', l);
  } catch {
    /* ignore */
  }
  try {
    await fetch('/api/lang', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ lang: l }) });
  } catch {
    /* offline */
  }
  location.reload();
}
