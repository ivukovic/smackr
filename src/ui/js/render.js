// Smackr · main rendering and loading the conversation.
import { t } from './i18n.js';
import { $, REPLY_URL, S, activeLoop, esc, isOld, persist, waitingAgents } from './core.js';
import { renderNav } from './nav.js';
import { approveBtns, canAnswer, canApprove, header, renderSessionFeed } from './session.js';
import { renderActivity, renderWaiting } from './views.js';
import { renderUsage } from './usage.js';
import { renderMini } from './mini.js';
import { renderDock } from './dock.js';
import { renderQueue } from './queue.js';
import { renderDevices } from './devices.js';
import { pushStatus } from './push.js';
let stickBottom = true;
export function render() {
  if (!S.data) return;
  renderNav();
  header();
  const el = $('feed');
  const nearBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
  const old = S.data.claudeTooOld;
  el.innerHTML =
    (old
      ? `<div class="ccold">${t('Claude Code {version} is too old — Smackr needs {min} or newer. Run <code>claude update</code>, then restart Smackr. Until then Smackr does not write its hooks.', { version: esc(old.version), min: esc(old.min) })}</div>`
      : '') +
    (S.view === 'waiting'
      ? renderWaiting()
      : S.view === 'activity'
        ? renderActivity()
        : S.view === 'usage'
          ? renderUsage()
          : S.view === 'devices'
            ? renderDevices()
            : renderSessionFeed());
  document.body.classList.toggle('insession', S.view === 'session' && !!S.sel);
  const docked = renderDock();
  renderQueue(docked);
  if (S.view === 'session' && (stickBottom || nearBottom)) {
    el.scrollTop = el.scrollHeight;
    stickBottom = false;
    $('jump').style.display = 'none';
  } else if (S.view === 'session' && !nearBottom) $('jump').style.display = 'block';
  const waiting = S.data.sessions.filter(s => !isOld(s)).reduce((n, s) => n + waitingAgents(s).length, 0);
  const loops = S.data.sessions.filter(s => !isOld(s) && s.agents.some(activeLoop)).length;
  document.title = (waiting ? `(${waiting}) ${t('waiting')} · ` : '') + 'Smackr';
  // bottom tabs (phone)
  const tab = document.body.classList.contains('drawer') ? 'chats' : S.view === 'session' ? 'chats' : S.view;
  document.querySelectorAll('#tabs [data-tab]').forEach(b => b.classList.toggle('on', b.dataset.tab === tab));
  $('tbW').hidden = !waiting;
  $('tbW').textContent = waiting;
  $('tbL').hidden = !loops;
  $('tbL').textContent = '↻' + loops;
  const u5t = S.usage && S.usage.limits && S.usage.limits.five;
  $('tbU').hidden = !(u5t && u5t.pct >= 70);
  if (u5t) $('tbU').textContent = Math.round(u5t.pct) + '%';
  // big "Reply" bar when someone is waiting
  const sel = S.data.sessions.find(x => x.id === S.sel);
  const w = S.view === 'session' && sel ? waitingAgents(sel)[0] : null;
  $('replybar').classList.toggle('show', !!w && !canAnswer(w) && !w.plan);
  document.body.classList.toggle('waiting', !!w);
  const rb = $('replybar');
  if (w && canApprove(w)) {
    if (rb.dataset.req !== w.req) {
      rb.dataset.req = w.req;
      rb.classList.add('dec2');
      rb.removeAttribute('href');
      rb.innerHTML = `<span>⏳ ${t('{name} asks for permission', { name: esc(w.parent ? w.name : 'Claude') })}<small>${esc(w.waitMsg || '')}</small></span>${approveBtns(w)}`;
    }
  } else if (rb.dataset.req) {
    rb.dataset.req = '';
    rb.classList.remove('dec2');
    rb.href = REPLY_URL;
    rb.innerHTML = '<span>' + t('⏳ Claude is waiting for your answer') + '<small id="replyTxt"></small></span>' + t('Reply ↗');
  }
  if (w && !canApprove(w) && $('replyTxt')) $('replyTxt').textContent = w.waitMsg || '';
  // context in the session list and notification state
  pushStatus();
  renderMini();
  if (S.view === 'session' && S.feedFor === S.sel && S.feed.length) S.animUpTo = S.feed[S.feed.length - 1].n;
}

// ---------- data ----------
export async function loadFeed(force) {
  const s = S.data && S.data.sessions.find(x => x.id === S.sel);
  if (!s || S.view !== 'session') return;
  if (!force && S.feedFor === s.id && S.feedSeq === s.seq) return;
  try {
    const r = await (await fetch('/api/feed?s=' + encodeURIComponent(s.id))).json();
    if (r.feed) {
      if (S.feedFor !== s.id) {
        stickBottom = true;
        S.animUpTo = Infinity;
      } else if (S.animUpTo === Infinity) S.animUpTo = S.feed.length ? S.feed[S.feed.length - 1].n : 0;
      S.feed = r.feed;
      S.asks = r.asks || [];
      S.feedFor = s.id;
      S.feedSeq = s.seq;
      S.seen[s.id] = s.seq;
      persist();
      render();
    }
  } catch {}
}
export function pickDefault() {
  if (S.sel && S.data.sessions.some(s => s.id === S.sel)) return;
  const live = S.data.sessions
    .filter(s => !isOld(s))
    .sort((a, b) => waitingAgents(b).length - waitingAgents(a).length || b.lastAt - a.lastAt);
  S.sel = live[0] ? live[0].id : null;
}
export function select(id) {
  S.sel = id;
  S.view = 'session';
  stickBottom = true;
  persist();
  document.body.classList.remove('drawer');
  render();
  loadFeed(true);
}

// browser notification when someone starts waiting (if enabled in settings)
export function browserNotify() {
  const cur = new Set();
  for (const s of S.data.sessions) if (!isOld(s)) for (const a of waitingAgents(s)) cur.add(s.id + '|' + a.id + '|' + a.lastAt);
  if (S.notified && S.notifyLocal && 'Notification' in window && Notification.permission === 'granted') {
    for (const k of cur)
      if (!S.notified.has(k)) {
        const [sid, aid] = k.split('|');
        const s = S.data.sessions.find(x => x.id === sid);
        const a = s && s.agents.find(x => x.id === aid);
        if (!a) continue;
        try {
          const n = new Notification(`⏳ ${s.projectName}: ` + t('{name} is waiting for you', { name: a.parent ? a.name : 'Claude' }), {
            body: a.waitMsg || '',
            tag: k,
            icon: '/icon-192.png',
            requireInteraction: true,
          });
          n.onclick = () => {
            window.focus();
            select(sid);
            n.close();
          };
        } catch {}
      }
  }
  S.notified = cur;
}
