// Smackr · sidebar: shortcuts, projects and sessions.
import { t } from './i18n.js';
import { $, S, STN, activeLoop, byWait, esc, isOld, waited, waitingAgents } from './core.js';
function sessionState(s) {
  if (waitingAgents(s).length) return 'waiting';
  if (s.agents.some(activeLoop)) return 'loop';
  if (s.agents.some(a => a.status === 'error')) return 'error';
  if (s.agents.some(a => a.status === 'stuck')) return 'stuck';
  if (s.agents.some(a => a.status === 'working')) return 'working';
  return isOld(s) ? 'ended' : 'idle';
}
const SDOT = {
  waiting: 'var(--wait)',
  loop: 'var(--loop)',
  stuck: 'var(--stuck)',
  error: '#f87171',
  working: 'var(--work)',
  idle: 'var(--dim2)',
  ended: '#3b2f5e',
};
// tooltip: the waiting agent's question and how long it has waited, otherwise the last line
const tip = s => {
  const w = waitingAgents(s).sort(byWait)[0];
  return w ? (w.waitMsg || STN.waiting) + ' · ' + waited(w).text : s.last || s.title || s.id;
};
const unread = s => (s.seq || 0) > (S.seen[s.id] || 0) && s.id !== S.sel;

export function renderNav() {
  const d = S.data;
  if (!d) return;
  const q = S.q.trim().toLowerCase();
  const all = d.sessions.filter(s => !isOld(s) || s.id === S.sel || q);
  const match = s =>
    !q ||
    [s.projectName, s.title, s.cwd].some(x =>
      String(x || '')
        .toLowerCase()
        .includes(q),
    );
  const waiting = d.sessions.filter(s => !isOld(s)).reduce((n, s) => n + waitingAgents(s).length, 0);
  const loops = d.sessions.filter(s => !isOld(s) && s.agents.some(activeLoop)).length;
  let h = '';
  h += `<div class="it newb" data-act="launch"><span class="hash">＋</span><span class="nm">${t('New session')}</span></div>`;
  h += `<div class="it ${S.view === 'waiting' ? 'sel' : ''} ${waiting ? 'unread' : ''}" data-view="waiting"><span class="hash">⏳</span><span class="nm">${t('Waiting for you')}</span>${waiting ? `<span class="badge y">${waiting}</span>` : ''}</div>`;
  h += `<div class="it ${S.view === 'activity' ? 'sel' : ''}" data-view="activity"><span class="hash">⚡</span><span class="nm">${t('Active now')}</span>${loops ? `<span class="badge" title="${t('loops')}">↻${loops}</span>` : ''}</div>`;
  const projs = new Map();
  for (const s of all.filter(match)) {
    if (!projs.has(s.project)) projs.set(s.project, []);
    projs.get(s.project).push(s);
  }
  const u5 = S.usage && S.usage.limits && S.usage.limits.five;
  h += `<div class="it ${S.view === 'usage' ? 'sel' : ''}" data-view="usage"><span class="hash">📊</span><span class="nm">${t('Usage and limits')}</span>${u5 ? `<span class="badge ${u5.pct >= 80 ? '' : 'y'}" style="${u5.pct < 60 ? 'background:rgba(167,139,250,.25);color:#ede9fe' : ''}">${Math.round(u5.pct)}%</span>` : ''}</div>`;
  h += `<div class="it ${S.view === 'devices' ? 'sel' : ''}" data-view="devices"><span class="hash">📱</span><span class="nm">${t('Devices')}</span>${S.devs && S.devs.devices.length ? `<span class="badge" style="background:rgba(167,139,250,.2);color:#ede9fe">${S.devs.devices.length}</span>` : ''}</div>`;
  h += `<div class="sec">${t('▾ Projects')}</div>`;
  if (!projs.size) h += `<div class="it more">${q ? t('no results') : t('no sessions yet')}</div>`;
  const rankP = list => Math.min(...list.map(s => ({ waiting: 0, loop: 1, stuck: 2, working: 3, idle: 4, ended: 5 })[sessionState(s)]));
  for (const [proj, list] of [...projs].sort(
    (a, b) => rankP(a[1]) - rankP(b[1]) || Math.max(...b[1].map(s => s.lastAt)) - Math.max(...a[1].map(s => s.lastAt)),
  )) {
    list.sort((a, b) => b.lastAt - a.lastAt);
    const w = list.reduce((n, s) => n + waitingAgents(s).length, 0);
    const un = list.some(unread);
    const open = S.open.has(proj) || list.some(s => s.id === S.sel) || q;
    const lp = list.some(s => s.agents.some(activeLoop));
    h += `<div class="it ${un ? 'unread' : ''}" data-proj="${esc(proj)}" title="${esc(proj)}"><span class="hash">#</span><span class="nm">${esc(list[0].projectName)}</span>${lp ? '<span class="badge" title="' + t('loop') + '">↻</span>' : ''}${w ? `<span class="badge y">${w}</span>` : ''}</div>`;
    if (open)
      for (const s of list.slice(0, 8)) {
        const st = sessionState(s);
        h += `<div class="it sess ${s.id === S.sel && S.view === 'session' ? 'sel' : ''} ${unread(s) ? 'unread' : ''}" data-sess="${esc(s.id)}" title="${esc(tip(s))}"><span class="sd" style="--c:${SDOT[st]}"></span><span class="nm">${s.goal ? '🎯 ' : s.looping && !s.ended ? '🔁 ' : ''}${esc(s.title || t('new session'))}</span>${s.ctx >= 85 ? '<span class="badge" title="' + t('context almost full') + '" style="background:rgba(244,63,94,.25);color:#fda4af">' + Math.round(s.ctx) + '%</span>' : ''}${s.conflicts && s.conflicts.length ? '<span class="badge" style="background:rgba(248,113,113,.25);color:#fecaca" title="' + esc(t('another session works in the same checkout')) + '">⚠</span>' : ''}${st === 'loop' ? '<span class="badge">↻</span>' : ''}${waitingAgents(s).length ? '<span class="badge y">!</span>' : ''}</div>`;
      }
  }
  $('nav').innerHTML = h;
}
