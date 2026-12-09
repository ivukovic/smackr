// Smackr · dock above the conversation: plan, Claude's question, next task.
import { t } from './i18n.js';
import { $, S, esc, mdPlan, post, toast, waited } from './core.js';
import { canAnswer, canApprove, nextReq } from './session.js';
import { W, closeWizard, dropDrafts, openWizard } from './wizard.js';
export const D = { key: '', req: '' };
export function renderDock() {
  const el = $('dock');
  const s = S.view === 'session' && S.data && S.data.sessions.find(x => x.id === S.sel);
  const pl = s && s.agents.find(a => canApprove(a) && a.plan);
  const ask = !pl && s && s.agents.find(canAnswer),
    nx = !pl && !ask && nextReq(s);
  // the full questions (uncut labels, previews) come with the conversation; until then the short copy from the state
  const full = ask && (S.asks || []).find(x => x.id === ask.req);
  const key = pl ? 'plan:' + pl.req : ask ? 'ask:' + ask.req + (full ? ':full' : '') : nx ? 'next:' + nx.req : '';
  document.body.classList.toggle('docked', !!key);
  if (S.data) dropDrafts(new Set(S.data.sessions.flatMap(x => x.agents.filter(canAnswer).map(a => a.req))));
  if (key === D.key) {
    paintWait(pl || ask);
    return !!key;
  }
  D.key = key;
  D.req = pl ? pl.req : ask ? ask.req : nx ? nx.req : '';
  if (W.req && W.req !== D.req) closeWizard();
  el.className = 'dock' + (key ? ' show' : '') + (nx ? ' next' : '') + (pl ? ' plan' : '') + (ask ? ' wiz' : '');
  if (pl) {
    el.innerHTML = `<div class="dh">📝 <b>${t('Claude proposes a plan')}</b><span>· ${t('approve it or send it back with a comment')}</span><span class="waited" id="dockWait"></span></div><div class="planmd">${mdPlan(pl.plan)}</div>
      <textarea id="planTxt" placeholder="${t('Comment — what to change in the plan (goes to Claude if you send it back)')}" maxlength="4000"></textarea>
      <div class="row"><span class="hint">${t('Claude will not start until you approve')}</span><button class="abtn ghost" data-act="plan-back">${t('↩ Send back with comment')}</button><button class="abtn ok" data-act="plan-ok">${t('✓ Approve plan')}</button></div>`;
  } else if (ask) {
    openWizard(el, s, ask, full ? full.questions : ask.ask || []);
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
  paintWait(pl || ask);
  return !!key;
}
// "waiting 4 min" in the dock title, refreshed on every render
function paintWait(a) {
  const el = $('dockWait');
  const w = el && waited(a);
  if (!el) return;
  el.textContent = w ? w.text : '';
  el.className = 'waited ' + (w ? w.cls : '');
}
export async function sendNext() {
  const ta = $('nextTxt');
  const text = ta ? ta.value.trim() : '';
  if (!text) return toast(t('Enter a task'));
  const r = await post('/api/decide', { id: D.req, behavior: 'next', text });
  toast(r.ok ? t('✓ Sent — Claude is starting') : r.error || t('Failed'));
}
