// Smackr · dock above the conversation: plan, Claude's question, next task.
import { t } from './i18n.js';
import { $, S, esc, mdPlan, post, toast } from './core.js';
import { canAnswer, canApprove, nextReq } from './session.js';
export const D = { key: '', req: '', qs: [], sel: {} };
export function renderDock() {
  const el = $('dock');
  const s = S.view === 'session' && S.data && S.data.sessions.find(x => x.id === S.sel);
  const pl = s && s.agents.find(a => canApprove(a) && a.plan);
  const ask = !pl && s && s.agents.find(canAnswer),
    nx = !pl && !ask && nextReq(s);
  const key = pl ? 'plan:' + pl.req : ask ? 'ask:' + ask.req : nx ? 'next:' + nx.req : '';
  document.body.classList.toggle('docked', !!key);
  if (key === D.key) return !!key;
  D.key = key;
  D.sel = {};
  D.req = pl ? pl.req : ask ? ask.req : nx ? nx.req : '';
  el.className = 'dock' + (key ? ' show' : '') + (nx ? ' next' : '') + (pl ? ' plan' : '');
  if (pl) {
    el.innerHTML = `<div class="dh">📝 <b>${t('Claude proposes a plan')}</b><span>· ${t('approve it or send it back with a comment')}</span></div><div class="planmd">${mdPlan(pl.plan)}</div>
      <textarea id="planTxt" placeholder="${t('Comment — what to change in the plan (goes to Claude if you send it back)')}" maxlength="4000"></textarea>
      <div class="row"><span class="hint">${t('Claude will not start until you approve')}</span><button class="abtn ghost" data-act="plan-back">${t('↩ Send back with comment')}</button><button class="abtn ok" data-act="plan-ok">${t('✓ Approve plan')}</button></div>`;
  } else if (ask) {
    D.qs = ask.ask || [];
    el.innerHTML =
      `<div class="dh">❓ <b>${t('{name} asks you', { name: esc(ask.parent ? ask.name : 'Claude') })}</b><span>· ${t('Claude waits until you answer')}</span></div>` +
      D.qs
        .map(
          (
            q,
            qi,
          ) => `<div class="qb"><div class="qq">${esc(q.q)}${q.multi ? '<small>' + t('multiple answers') + '</small>' : ''}</div><div class="opts">${q.options.map((o, oi) => `<button class="opt" data-opt="${qi}:${oi}">${esc(o.label)}${o.desc ? `<small>${esc(o.desc)}</small>` : ''}</button>`).join('')}</div>
        <input class="other" data-other="${qi}" placeholder="${t('Or write your own answer…')}" maxlength="1000"></div>`,
        )
        .join('') +
      `<div class="row"><span class="hint">${t('The answer goes straight to Claude')}</span><button class="abtn ghost" data-act="ask-skip">${t('Skip')}</button><button class="abtn send" data-act="ask-send">${t('Send answer')}</button></div>`;
  } else if (nx) {
    const f = S.feed && [...S.feed].reverse().find(x => x.kind === 'done' && x.req === nx.req);
    el.innerHTML =
      `<div class="dh">✓ <b>${t('Claude is done')}</b><span>· ${t('away mode — type what is next')}</span></div>` +
      (f && f.summary ? `<div class="summ">${esc(f.summary)}</div>` : '') +
      `<textarea id="nextTxt" placeholder="${t('Next task for Claude…')}" maxlength="8000"></textarea>
      <div class="row"><span class="hint">${t('Ctrl+Enter sends')}</span><button class="abtn ghost" data-act="next-done">${t('Finish for now')}</button><button class="abtn send" data-act="next-send">${t('Send to Claude')}</button></div>`;
    const ta = $('nextTxt');
    ta.addEventListener('keydown', e => {
      if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
        e.preventDefault();
        sendNext();
      }
    });
  } else {
    el.innerHTML = '';
  }
  return !!key;
}
export function paintOpts() {
  document.querySelectorAll('#dock [data-opt]').forEach(b => {
    const [qi, oi] = b.dataset.opt.split(':').map(Number);
    b.classList.toggle('on', !!(D.sel[qi] && D.sel[qi].has(oi)));
  });
}
export async function sendAnswer() {
  const answers = D.qs.map((q, qi) => {
    const picked = [...(D.sel[qi] || [])].sort().map(i => q.options[i].label);
    const other = (document.querySelector(`#dock [data-other="${qi}"]`) || {}).value || '';
    if (other.trim()) picked.push(other.trim());
    return { q: q.q, a: picked.join(', ') };
  });
  if (answers.some(x => !x.a)) return toast(answers.length > 1 ? t('Answer all the questions') : t('Pick or write an answer'));
  const r = await post('/api/decide', { id: D.req, behavior: 'answer', answers });
  toast(r.ok ? t('✓ Answer sent — Claude continues') : r.error || t('Failed'));
}
export async function sendNext() {
  const ta = $('nextTxt');
  const text = ta ? ta.value.trim() : '';
  if (!text) return toast(t('Enter a task'));
  const r = await post('/api/decide', { id: D.req, behavior: 'next', text });
  toast(r.ok ? t('✓ Sent — Claude is starting') : r.error || t('Failed'));
}
