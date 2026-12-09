// Smackr · task queue and continuing a conversation.
import { t } from './i18n.js';
import { $, REPLY_URL, S, esc, post, toast } from './core.js';
let QK = '';
export function renderQueue(docked) {
  const el = $('qbox');
  const s = S.view === 'session' && S.data && S.data.sessions.find(x => x.id === S.sel);
  if (!s || s.ended) {
    el.style.display = 'none';
    QK = '';
    return;
  }
  el.style.display = '';
  const q = s.queue || [];
  const busy = s.agents.some(a => a.status === 'working' || a.status === 'waiting');
  const resumable = s.launched && !s.launched.running && !q.length;
  const key = s.id + '|' + q.map(x => x.id).join(',') + '|' + busy + '|' + resumable;
  if (key === QK) return;
  const keep = QK.split('|')[0] === s.id ? ($('qTxt') || {}).value || '' : '';
  QK = key;
  if (resumable) {
    el.innerHTML = `<div class="qh"><b>${t('💬 Continue the conversation')}</b><span>${t('Claude continues this session on your computer')}</span></div><div class="qa"><textarea id="qTxt" rows="2" placeholder="${t('Message or next task for Claude…')}" maxlength="8000"></textarea><button class="abtn send" data-act="q-add">${t('Send')}</button></div>`;
    const t2 = $('qTxt');
    t2.value = keep;
    t2.addEventListener('keydown', e => {
      if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
        e.preventDefault();
        addQueue();
      }
    });
    return;
  }
  el.innerHTML =
    `<div class="qh"><b>📋 ${t('Task queue')}${q.length ? ' · ' + q.length : ''}</b><span>${busy ? t('Claude takes the next one as soon as it finishes the current one') : q.length ? t('starts the next time Claude finishes') : t('add what Claude should do next')}</span><a href="${REPLY_URL}" target="_blank" rel="noopener">Claude ↗</a></div>` +
    (q.length
      ? `<div class="ql">${q.map((x, i) => `<div class="qi"><span class="n">${i + 1}</span><span class="tx" title="${esc(x.text)}">${esc(x.text)}</span>${i ? `<button class="ib" data-qop="up" data-qid="${esc(x.id)}" title="${t('Up')}">↑</button>` : ''}<button class="ib" data-qop="delete" data-qid="${esc(x.id)}" title="${t('Remove')}">✕</button></div>`).join('')}</div>`
      : '') +
    `<div class="qa"><textarea id="qTxt" rows="1" placeholder="${busy ? t('Next task for Claude…') : t('Task for Claude after it next finishes…')}" maxlength="8000"></textarea><button class="abtn send" data-act="q-add">${t('＋ Queue')}</button></div>`;
  const ta = $('qTxt');
  ta.value = keep;
  ta.addEventListener('keydown', e => {
    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
      e.preventDefault();
      addQueue();
    }
  });
}
export async function addQueue() {
  const ta = $('qTxt');
  const text = ta ? ta.value.trim() : '';
  if (!text) return toast(t('Enter a task'));
  const r = await post('/api/queue', { s: S.sel, op: 'add', text });
  if (!r.ok) return toast(r.error || t('Failed'));
  ta.value = '';
  toast(r.sent ? t('✓ Sent — Claude is starting') : t('📋 Added to the queue'));
}
