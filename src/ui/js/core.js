// Smackr · shared: state (S), helpers, formatting, a tiny markdown renderer, POST.
import { t, locale } from './i18n.js';
export const REPLY_URL = 'https://claude.ai/code';
const OLD_MS = 2 * 3600e3;
export const $ = id => document.getElementById(id);
export const esc = s =>
  String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const STC = {
  working: 'var(--work)',
  waiting: 'var(--wait)',
  stuck: 'var(--stuck)',
  idle: 'var(--idle)',
  done: 'var(--done)',
  ended: 'var(--dim2)',
};
export const STN = {
  working: t('working'),
  waiting: t('waiting for you'),
  stuck: t('no signal'),
  error: t('API error'),
  idle: t('idle'),
  done: t('finished'),
  ended: t('closed'),
};

export const S = {
  animUpTo: Infinity,
  data: null,
  skew: 0,
  sel: null,
  view: 'session',
  feed: [],
  asks: [], // full questions of the open session's waiting AskUserQuestion requests (for the wizard)
  feedFor: null,
  feedSeq: -1,
  open: new Set(),
  q: '',
  seen: {},
  notified: null,
  notifyLocal: false,
};
try {
  S.seen = JSON.parse(localStorage.getItem('radar.seen') || '{}');
  S.sel = localStorage.getItem('radar.sel');
  S.view = localStorage.getItem('radar.view') || 'session';
  S.notifyLocal = localStorage.getItem('radar.bnotify') === '1';
  S.open = new Set(JSON.parse(localStorage.getItem('radar.open') || '[]'));
} catch {}
export const persist = () => {
  try {
    localStorage.setItem('radar.seen', JSON.stringify(S.seen));
    localStorage.setItem('radar.sel', S.sel || '');
    localStorage.setItem('radar.view', S.view);
    localStorage.setItem('radar.open', JSON.stringify([...S.open]));
  } catch {}
};

export const nowT = () => Date.now() - S.skew;
export const isOld = s => s.ended || nowT() - s.lastAt > OLD_MS;
export const activeLoop = a => !!(a.loop && !['done', 'ended'].includes(a.status));
export const waitingAgents = s => s.agents.filter(a => a.status === 'waiting');
/** how long an agent has been waiting for you: text + colour class (amber from 5 min, red from 15 min) */
export function waited(a) {
  if (!a || a.status !== 'waiting' || !a.waitSince) return null;
  const m = Math.max(0, Math.floor((nowT() - a.waitSince) / 60000));
  const time = m < 1 ? t('< 1 min') : m < 60 ? t('{n} min', { n: m }) : t('{h} h {m} min', { h: Math.floor(m / 60), m: m % 60 });
  return { text: t('waiting {time}', { time }), cls: m >= 15 ? 'wred' : m >= 5 ? 'wamber' : '' };
}
export const waitedTag = a => {
  const w = waited(a);
  return w ? `<span class="waited ${w.cls}">${esc(w.text)}</span>` : '';
};
/** the longest wait first */
export const byWait = (x, y) => (x.waitSince || Infinity) - (y.waitSince || Infinity);
export function ago(ts) {
  const s = Math.max(0, Math.round((nowT() - ts) / 1000));
  return s < 60
    ? t('just now')
    : s < 3600
      ? Math.floor(s / 60) + ' min'
      : s < 86400
        ? Math.floor(s / 3600) + ' h'
        : Math.floor(s / 86400) + ' d';
}
export const clock = ts => new Date(ts).toLocaleTimeString(locale(), { hour: '2-digit', minute: '2-digit' });
export const dayName = ts => {
  const d = new Date(ts),
    n = new Date();
  const y = new Date(n);
  y.setDate(n.getDate() - 1);
  return d.toDateString() === n.toDateString()
    ? t('Today')
    : d.toDateString() === y.toDateString()
      ? t('Yesterday')
      : d.toLocaleDateString(locale(), { weekday: 'long', day: 'numeric', month: 'long' });
};
export function toast(msg) {
  const el = $('toast');
  el.textContent = msg;
  el.style.display = 'block';
  clearTimeout(toast.t);
  toast.t = setTimeout(() => (el.style.display = 'none'), 2400);
}

// avatars: Claude (main) orange, subagents coloured by name, you in blue-grey
function avatarFor(name, id) {
  if (id === 'you' || id === 'ti') return { bg: '#2c2147', l: t('You') };
  if (id === 'main') return { bg: '#a5583a', l: 'C' };
  let h = 0;
  for (const c of String(name)) h = (h * 31 + c.charCodeAt(0)) % 360;
  return {
    bg: `hsl(${(h % 70) + 245},28%,32%)`,
    l:
      String(name)
        .replace(/[^\p{L}\p{N}]/gu, '')
        .slice(0, 2)
        .toUpperCase() || '•',
  };
}
export function av(name, id, status, cls = '') {
  const a = avatarFor(name, id);
  return `<span class="av ${cls}" style="background:${a.bg}" title="${esc(name)}${status ? ' — ' + (STN[status] || status) : ''}">${esc(a.l)}${status ? `<span class="st ${status === 'working' ? 'pulse' : ''}" style="--c:${STC[status] || 'var(--dim2)'}"></span>` : ''}</span>`;
}

// tiny markdown for Claude's replies: **bold**, `code`, ``` blocks
export function mdPlan(x) {
  return md(
    String(x || '')
      .replace(/\r/g, '')
      .replace(/\n{3,}/g, '\n\n')
      .trim(),
  )
    .replace(/^(\s*)[-*] /gm, '$1• ')
    .replace(/\n*^#{1,4}\s+(.+)$\n*/gm, '<b class="h">$1</b>');
}
export function md(x) {
  let h = esc(x);
  h = h.replace(
    /```[a-z]*\n?([\s\S]*?)```/g,
    (m, c) => `<code style="display:block;white-space:pre;overflow-x:auto;padding:8px">${c}</code>`,
  );
  h = h.replace(/`([^`\n]+)`/g, '<code>$1</code>').replace(/\*\*([^*\n]+)\*\*/g, '<b>$1</b>');
  return h;
}
export const post = async (url, body) => {
  try {
    return await (
      await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body || {}) })
    ).json();
  } catch {
    return { ok: false, error: t('Smackr is not reachable') };
  }
};
