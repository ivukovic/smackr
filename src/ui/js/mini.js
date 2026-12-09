// Smackr · 📌 mini window (Document Picture-in-Picture).
import { t } from './i18n.js';
import { $, REPLY_URL, S, activeLoop, byWait, esc, isOld, post, toast, waitedTag } from './core.js';
import { canAnswer, canApprove } from './session.js';
import { select } from './render.js';
const MINI_CSS = `body{margin:0;background:#0e0c14;color:#dcd9e5;font:13px/1.4 system-ui,-apple-system,"Segoe UI",sans-serif}
.mh{display:flex;align-items:center;gap:8px;padding:9px 12px;border-bottom:1px solid #211d2c;background:#0b0912;position:sticky;top:0}
.mh b{color:#fff;flex:1}.lim{font-size:11.5px;color:#a79dcb}.lb{height:5px;border-radius:4px;background:rgba(255,255,255,.08);overflow:hidden;margin:6px 12px 2px}.lb i{display:block;height:100%;background:#5b3fa0}
.mi{padding:8px 12px;border-bottom:1px solid #1a1624;cursor:pointer}.mi:hover{background:#14111c}
.mi .t{display:flex;gap:6px;align-items:center;font-weight:700;color:#fff;font-size:12.5px}.mi .d{color:#a79dcb;font-size:12px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;margin-top:1px}
.dot{width:8px;height:8px;border-radius:50%;flex:0 0 8px}.w{background:#fbbf24}.k{background:#34d399}.l{background:#f43f5e}.s{background:#fb923c}
.q{color:#fcd34d;font-size:12px;margin:4px 0}.ab{display:flex;gap:6px;margin-top:6px}
.ab button,.ab a{flex:1;border:0;border-radius:8px;padding:6px;font-weight:800;font-size:12px;cursor:pointer;text-align:center;text-decoration:none}
.ok{background:#2f9c75;color:#fff}.no{background:transparent;color:#e08a9a;border:1px solid #4a2430!important}.go{background:#d9a441;color:#17120a}
.e{color:#6f6596;text-align:center;padding:26px 10px}
.waited{color:#a79dcb;font-size:11px;white-space:nowrap}.wamber{color:#fbbf24}.wred{color:#f87171;font-weight:700}`;
function miniHTML() {
  if (!S.data) return '<div class="e">' + t('Connecting…') + '</div>';
  const live = S.data.sessions.filter(s => !isOld(s));
  const rows = [];
  for (const s of live)
    for (const a of s.agents) {
      const st =
        a.status === 'waiting' ? 0 : activeLoop(a) ? 1 : ['stuck', 'error'].includes(a.status) ? 2 : a.status === 'working' ? 3 : 9;
      if (st < 9) rows.push([st, s, a]);
    }
  rows.sort((x, y) => x[0] - y[0] || (x[0] === 0 ? byWait(x[2], y[2]) : y[2].lastAt - x[2].lastAt));
  const u5 = S.usage && S.usage.limits && S.usage.limits.five;
  let h = `<div class="mh"><b>Smackr</b><span class="lim">${u5 ? '5 h ' + Math.round(u5.pct) + '%' : ''}</span></div>`;
  if (u5)
    h += `<div class="lb"><i style="width:${Math.min(100, u5.pct)}%;${u5.pct >= 80 ? 'background:linear-gradient(90deg,#e11d48,#fb7185)' : ''}"></i></div>`;
  if (!rows.length) return h + '<div class="e">' + t('All quiet.') + '</div>';
  for (const [st, s, a] of rows.slice(0, 12)) {
    const who = a.parent ? a.name : 'Claude';
    h += `<div class="mi" data-open="${esc(s.id)}"><div class="t"><span class="dot ${['w', 'l', 's', 'k'][st]}"></span>${esc(s.projectName)} · ${esc(who)}</div>`;
    // a question is answered in the main window's wizard: the button opens that session there
    if (st === 0 && canAnswer(a))
      h += `<div class="q">❓ ${esc(who)} ${esc(a.waitMsg || '')} ${waitedTag(a)}</div><div class="ab"><button class="go">${t('Answer')}</button></div>`;
    else if (st === 0)
      h += `<div class="q">⏳ ${esc(a.waitMsg || t('waiting for your answer'))} ${waitedTag(a)}</div><div class="ab">${canApprove(a) ? `<button class="ok" data-dec="allow" data-req="${esc(a.req)}">${t('✓ Allow')}</button><button class="no" data-dec="deny" data-req="${esc(a.req)}">${t('✗ Deny')}</button>` : `<a class="go" href="${REPLY_URL}" target="_blank" rel="noopener">${t('Reply ↗')}</a>`}</div>`;
    else if (st === 1) h += `<div class="d" style="color:#fda4af">↻ ${t('loop')}: ${esc(a.loop.tool)} ×${a.loop.count}</div>`;
    else h += `<div class="d">${a.tool ? esc(a.tool) + ' · ' : ''}${esc(a.detail || '')}</div>`;
    h += `</div>`;
  }
  return h;
}
export function renderMini() {
  if (S.mini && !S.mini.closed) S.mini.document.getElementById('mini').innerHTML = miniHTML();
  if (document.body.classList.contains('minimode'))
    $('miniRoot').innerHTML =
      `<style>${MINI_CSS}
</style>` + miniHTML();
}
async function miniClick(e, win) {
  const d = e.target.closest('[data-dec]');
  if (d) {
    d.disabled = true;
    const r = await post('/api/decide', { id: d.dataset.req, behavior: d.dataset.dec });
    if (!r.ok) toast(r.error || t('Failed'));
    return;
  }
  const o = e.target.closest('[data-open]');
  if (o && !e.target.closest('a')) {
    if (win === window) {
      window.open('/#s=' + encodeURIComponent(o.dataset.open), 'radar-main');
    } else {
      window.focus();
      select(o.dataset.open);
    }
  }
}
async function openMini() {
  if ('documentPictureInPicture' in window) {
    try {
      const w = await documentPictureInPicture.requestWindow({ width: 340, height: 480 });
      const st = w.document.createElement('style');
      st.textContent = MINI_CSS;
      w.document.head.append(st);
      w.document.title = 'Smackr';
      w.document.body.innerHTML = '<div id="mini"></div>';
      w.document.addEventListener('click', e => miniClick(e, w));
      S.mini = w;
      w.addEventListener('pagehide', () => {
        S.mini = null;
      });
      renderMini();
      return;
    } catch {
      /* user refused or not supported — fallback window */
    }
  }
  window.open('/?mini=1', 'radar-mini', 'width=360,height=540');
}
$('miniBtn').onclick = openMini;
if (new URLSearchParams(location.search).get('mini') === '1') {
  document.body.classList.add('minimode');
  document.title = 'Smackr mini';
  $('miniRoot').addEventListener('click', e => miniClick(e, window));
}
