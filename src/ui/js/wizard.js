// Smackr · question wizard: Claude's AskUserQuestion one question per step (like the terminal), a review step,
// then all answers at once. The server gets option indexes, never label text, and builds the official answer.
import { t } from './i18n.js';
import { $, S, esc, md, post, toast } from './core.js';

const KEY = 'smackr.ask.';
const MAX_OTHER = 1000;
/** @type {{el: HTMLElement|null, req: string, sid: string, agent: string, name: string, qs: any[], step: number, picks: {o: Set<number>, other: string, on: boolean}[], pv: number[], reply: string|null, undo: any, sent: string}} */
export const W = { el: null, req: '', sid: '', agent: '', name: '', qs: [], step: 0, picks: [], pv: [], reply: null, undo: 0, sent: '' };

// ---------- draft: kept per request in sessionStorage (switching views or reloading keeps it) ----------
function load(req) {
  try {
    return JSON.parse(sessionStorage.getItem(KEY + req) || 'null');
  } catch {
    return null;
  }
}
function save() {
  try {
    const picks = W.picks.map(p => ({ o: [...p.o], other: p.other, on: p.on }));
    sessionStorage.setItem(KEY + W.req, JSON.stringify({ step: W.step, picks, reply: W.reply }));
  } catch {}
}
/** drops drafts of requests that are no longer waiting (decided or expired) */
export function dropDrafts(live) {
  try {
    for (const k of Object.keys(sessionStorage)) if (k.startsWith(KEY) && !live.has(k.slice(KEY.length))) sessionStorage.removeItem(k);
  } catch {}
}

// ---------- opening and closing ----------
export function openWizard(el, s, a, qs) {
  const d = load(a.req) || {};
  Object.assign(W, { el, req: a.req, sid: s.id, agent: a.id, name: a.parent ? a.name : 'Claude', qs, pv: [] });
  W.picks = qs.map((q, i) => {
    const p = (d.picks || [])[i] || {};
    return { o: new Set((p.o || []).filter(x => x < q.options.length)), other: String(p.other || ''), on: !!p.on };
  });
  W.step = Math.max(0, Math.min(Number(d.step) || 0, qs.length));
  W.reply = typeof d.reply === 'string' ? d.reply : null;
  clearUndo();
  paint(false);
}
/** the dock no longer shows this request: if it was decided elsewhere, say so */
export function closeWizard() {
  if (!W.req) return;
  const req = W.req;
  W.req = '';
  clearUndo();
  if (W.sent === req || !S.data) return;
  const all = S.data.sessions.flatMap(s => s.agents);
  if (all.some(a => a.req === req && a.status === 'waiting')) return; // still waiting — you only switched away
  const s = S.data.sessions.find(x => x.id === W.sid);
  const a = s && s.agents.find(x => x.id === W.agent);
  toast(a && a.status === 'waiting' && !a.req ? t('expired — Claude asked you in the terminal') : t('Answered elsewhere'));
}

// ---------- state helpers ----------
const single = () => W.qs.length === 1 && !W.qs[0].multi; // tap = send (after Undo)
const answered = i => {
  const p = W.picks[i];
  return !!p && (p.o.size > 0 || (p.on && !!p.other.trim()));
};
const valueText = i => {
  const q = W.qs[i],
    p = W.picks[i];
  const v = [...p.o].sort((a, b) => a - b).map(oi => q.options[oi].label);
  if (p.on && p.other.trim()) v.push(p.other.trim());
  return v.join(', ');
};
function clearUndo() {
  clearTimeout(W.undo);
  W.undo = 0;
}

// ---------- rendering ----------
function paint(focus = true) {
  if (!W.el) return;
  const n = W.qs.length,
    st = W.step;
  const chips =
    W.qs
      .map(
        (q, i) =>
          `<button class="wchip${i === st ? ' on' : ''}${answered(i) ? ' ok' : ''}" data-wstep="${i}">${answered(i) ? '✓ ' : ''}${esc(q.header || 'Q' + (i + 1))}</button>`,
      )
      .join('') + `<button class="wchip${st >= n ? ' on' : ''}" data-wstep="${n}">${t('Review')}</button>`;
  const body = W.undo ? undoBody() : W.reply !== null ? replyBody() : st >= n ? reviewBody() : stepBody(st);
  W.el.innerHTML =
    `<div class="dh">❓ <b>${t('{name} asks you', { name: esc(W.name) })}</b><span>· ${t('Claude waits until you answer')}</span><span class="waited" id="dockWait"></span></div>` +
    (W.reply === null && !W.undo
      ? `<div class="wsteps">${chips}<span class="wprog">${Math.min(st + 1, n + 1)} / ${n + 1}</span></div>`
      : '') +
    body +
    (W.undo
      ? ''
      : `<div class="wmore"><button class="wlink" data-act="ask-skip">${t('Skip — let Claude decide')}</button>` +
        (W.reply === null ? `<button class="wlink" data-wreply>${t('Reply in your own words instead…')}</button>` : '') +
        `</div>`);
  paintPreview();
  if (focus) {
    const f = W.el.querySelector(W.reply !== null ? '#wReply' : '#wq');
    if (f instanceof HTMLElement) f.focus();
  }
}

function stepBody(i) {
  const q = W.qs[i],
    p = W.picks[i],
    role = q.multi ? 'checkbox' : 'radio';
  const opts = q.options
    .map(
      (o, oi) =>
        `<button class="wopt${p.o.has(oi) ? ' on' : ''}" role="${role}" aria-checked="${p.o.has(oi)}" data-wopt="${oi}"><span class="wk">${oi + 1}</span><span class="wl">${esc(o.label)}${o.desc ? `<small>${esc(o.desc)}</small>` : ''}</span></button>`,
    )
    .join('');
  const other =
    `<button class="wopt wother${p.on ? ' on' : ''}" role="${role}" aria-checked="${p.on}" data-wother><span class="wk">O</span><span class="wl">${t('Other…')}</span></button>` +
    (p.on
      ? `<input class="other" id="wOther" maxlength="${MAX_OTHER}" placeholder="${t('Type your own answer')}" value="${esc(p.other)}">`
      : '');
  const hasPv = q.options.some(o => o.preview);
  return `<div class="wq" id="wq" tabindex="-1">${esc(q.q)}${q.multi ? `<small>${t('choose any')}</small>` : ''}</div>
    <div class="wbody${hasPv ? ' haspv' : ''}"><div class="wopts" role="${q.multi ? 'group' : 'radiogroup'}" aria-labelledby="wq">${opts}${other}</div>${hasPv ? '<div class="wpv" id="wpv"></div>' : ''}</div>
    <div class="row"><button class="abtn ghost" data-wback ${i === 0 ? 'disabled' : ''}>${t('← Back')}</button><span class="hint">${q.multi ? t('Space selects · Enter goes on') : t('1–4 picks an answer')}</span><button class="abtn send" data-wnext ${answered(i) ? '' : 'disabled'}>${single() ? t('Send answer') : t('Next →')}</button></div>`;
}

function reviewBody() {
  const rows = W.qs
    .map(
      (q, i) =>
        `<div class="wrow"><div><b>${esc(q.header || q.q)}</b><span>${answered(i) ? esc(valueText(i)) : `<i>${t('not answered yet')}</i>`}</span></div><button class="wlink" data-wstep="${i}">${t('Edit')}</button></div>`,
    )
    .join('');
  const all = W.qs.every((q, i) => answered(i));
  return `<div class="wq" id="wq" tabindex="-1">${t('Review your answers')}</div><div class="wrev">${rows}</div>
    <div class="row"><button class="abtn ghost" data-wback>${t('← Back')}</button><span class="hint">${t('All answers go to Claude at once')}</span><button class="abtn send" data-wsubmit ${all ? '' : 'disabled'}>${t('Submit answers')}</button></div>`;
}

function replyBody() {
  return `<div class="wq" id="wq" tabindex="-1">${t('Reply in your own words')}</div>
    <textarea id="wReply" maxlength="4000" placeholder="${t('Claude gets this text instead of an answer to each question')}">${esc(W.reply || '')}</textarea>
    <div class="row"><button class="abtn ghost" data-wreplyoff>${t('← Back to the questions')}</button><span class="hint">${t('Ctrl+Enter sends')}</span><button class="abtn send" data-wreplysend>${t('Send reply')}</button></div>`;
}

function undoBody() {
  return `<div class="wundo"><span>${t('Sending “{answer}” to Claude…', { answer: esc(valueText(0)) })}</span><button class="abtn ghost" data-wundo>${t('Undo')}</button></div>`;
}

// option preview: markdown with md(), HTML only inside a sandboxed iframe (no scripts, no same origin, no forms)
function paintPreview() {
  const box = W.el && W.el.querySelector('#wpv');
  if (!box) return;
  const q = W.qs[W.step],
    p = W.picks[W.step];
  const first = q.options.findIndex(o => o.preview);
  const sel = [...p.o].find(oi => q.options[oi].preview);
  const oi = W.pv[W.step] !== undefined && q.options[W.pv[W.step]].preview ? W.pv[W.step] : sel !== undefined ? sel : first;
  const pv = String((q.options[oi] || {}).preview || '');
  box.textContent = '';
  if (/^\s*</.test(pv)) {
    const f = document.createElement('iframe');
    f.setAttribute('sandbox', '');
    f.setAttribute('referrerpolicy', 'no-referrer');
    f.title = t('Preview');
    f.srcdoc = pv;
    box.appendChild(f);
  } else {
    const d = document.createElement('div');
    d.className = 'wmd';
    d.innerHTML = md(pv);
    box.appendChild(d);
  }
}

// ---------- actions ----------
function go(i) {
  W.step = Math.max(0, Math.min(i, W.qs.length));
  save();
  paint();
}
function pick(oi) {
  const q = W.qs[W.step],
    p = W.picks[W.step];
  if (!q || oi >= q.options.length) return;
  if (q.multi) {
    p.o.has(oi) ? p.o.delete(oi) : p.o.add(oi);
    save();
    paint(false);
    const b = W.el.querySelector(`[data-wopt="${oi}"]`);
    if (b instanceof HTMLElement) b.focus();
    return;
  }
  p.o = new Set([oi]);
  p.on = false;
  save();
  next();
}
// a click on Other toggles it in multi-select; the keyboard (5 / o) only opens and focuses it
function otherPick(toggle) {
  const q = W.qs[W.step],
    p = W.picks[W.step];
  if (!q) return;
  if (q.multi && p.on && toggle) p.on = false;
  else {
    if (!q.multi) p.o.clear();
    p.on = true;
  }
  save();
  paint(false);
  const f = $('wOther');
  if (f) f.focus();
}
function next() {
  if (!answered(W.step)) return;
  if (single()) {
    W.undo = setTimeout(() => {
      W.undo = 0;
      submit();
    }, 3000);
    paint(false);
    const u = W.el.querySelector('[data-wundo]');
    if (u instanceof HTMLElement) u.focus();
    return;
  }
  go(W.step + 1);
}
async function submit() {
  if (!W.qs.every((q, i) => answered(i))) return;
  const req = W.req;
  const picks = W.qs.map((q, i) => {
    const p = W.picks[i];
    return { q: i, options: [...p.o].sort((a, b) => a - b), other: p.on ? p.other.trim() : '' };
  });
  W.sent = req;
  const r = await post('/api/decide', { id: req, behavior: 'answer', picks });
  if (r.ok) {
    sessionStorage.removeItem(KEY + req);
    toast(t('✓ Answer sent — Claude continues'));
  } else {
    W.sent = '';
    toast(r.error || t('Failed'));
    if (W.req === req) paint(false);
  }
}
async function sendReply() {
  const ta = $('wReply');
  const text = ta instanceof HTMLTextAreaElement ? ta.value.trim() : '';
  if (!text) return toast(t('Write your reply'));
  const req = W.req;
  W.sent = req;
  const r = await post('/api/decide', { id: req, behavior: 'reply', text });
  if (r.ok) {
    sessionStorage.removeItem(KEY + req);
    toast(t('✓ Answer sent — Claude continues'));
  } else {
    W.sent = '';
    toast(r.error || t('Failed'));
  }
}

// ---------- events (the dock element lives for the whole page) ----------
const dock = $('dock');
dock.addEventListener('click', e => {
  if (!W.req || !(e.target instanceof Element)) return;
  const el = e.target.closest('button');
  if (!el || !dock.contains(el)) return;
  const d = el.dataset;
  if (d.act === 'ask-skip')
    W.sent = W.req; // events.js sends it
  else if (d.wopt !== undefined) pick(Number(d.wopt));
  else if (d.wother !== undefined) otherPick(true);
  else if (d.wstep !== undefined) go(Number(d.wstep));
  else if (d.wback !== undefined) go(W.step - 1);
  else if (d.wnext !== undefined) next();
  else if (d.wsubmit !== undefined) submit();
  else if (d.wundo !== undefined) {
    clearUndo();
    paint();
  } else if (d.wreply !== undefined) {
    W.reply = W.reply || '';
    save();
    paint();
  } else if (d.wreplyoff !== undefined) {
    W.reply = null;
    save();
    paint();
  } else if (d.wreplysend !== undefined) sendReply();
});
dock.addEventListener('input', e => {
  if (!W.req) return;
  const el = e.target;
  if (el instanceof HTMLInputElement && el.id === 'wOther') {
    W.picks[W.step].other = el.value;
    save();
    const nx = dock.querySelector('[data-wnext]');
    if (nx instanceof HTMLButtonElement) nx.disabled = !answered(W.step);
  } else if (el instanceof HTMLTextAreaElement && el.id === 'wReply') {
    W.reply = el.value;
    save();
  }
});
// preview follows the option you point at or focus
const showPv = e => {
  const b = W.req && e.target instanceof Element && e.target.closest('[data-wopt]');
  if (!(b instanceof HTMLElement) || W.pv[W.step] === Number(b.dataset.wopt)) return;
  W.pv[W.step] = Number(b.dataset.wopt);
  paintPreview();
};
dock.addEventListener('focusin', showPv);
dock.addEventListener('mouseover', showPv);

// keyboard: 1–4 pick · 5/o Other · Space toggles · Enter next/submit · ←/→ steps · Esc one step back (never closes)
document.addEventListener('keydown', e => {
  if (!W.req || !dock.classList.contains('show') || $('sheet').classList.contains('show')) return;
  if (e.ctrlKey || e.metaKey || e.altKey) {
    if (e.key === 'Enter' && e.target instanceof HTMLElement && e.target.id === 'wReply') {
      e.preventDefault();
      sendReply();
    }
    return;
  }
  const tg = e.target instanceof HTMLElement ? e.target : null;
  const typing = !!tg && (tg instanceof HTMLInputElement || tg instanceof HTMLTextAreaElement || tg.isContentEditable);
  if (typing && !dock.contains(tg)) return; // the task queue, search…
  const k = e.key;
  if (W.undo) {
    if (k === 'Escape') {
      e.preventDefault();
      clearUndo();
      paint();
    }
    return;
  }
  if (W.reply !== null) return;
  const n = W.qs.length;
  if (tg && tg.id === 'wOther') {
    if (k === 'Enter') {
      e.preventDefault();
      if (answered(W.step)) next();
    } else if (k === 'Escape') {
      e.preventDefault();
      $('wq').focus();
    }
    return;
  }
  if (typing) return;
  if (W.step < n && /^[1-4]$/.test(k) && Number(k) <= W.qs[W.step].options.length) {
    e.preventDefault();
    pick(Number(k) - 1);
  } else if (W.step < n && (k === '5' || k === 'o' || k === 'O')) {
    e.preventDefault();
    otherPick(false);
  } else if (k === 'Enter') {
    if (tg && tg.tagName === 'BUTTON' && dock.contains(tg)) return; // Enter on a focused button presses it
    e.preventDefault();
    if (W.step >= n) submit();
    else next();
  } else if (k === 'ArrowRight') {
    if (W.step < n && answered(W.step) && !single()) {
      e.preventDefault();
      go(W.step + 1);
    }
  } else if (k === 'ArrowLeft' || k === 'Escape') {
    e.preventDefault();
    go(W.step - 1);
  }
});
