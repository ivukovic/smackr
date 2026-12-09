// Smackr · clicks and changes: decisions, ⏹, control settings.
import { t } from './i18n.js';
import { $, S, persist, post, toast } from './core.js';
import { openDiff } from './session.js';
import { loadUsage } from './usage.js';
import { render, select } from './render.js';
import { D, paintOpts, sendAnswer, sendNext } from './dock.js';
import { addQueue } from './queue.js';
import { goLaunch, openLaunch } from './launch.js';
import { openMemory, openRule, openRules, openTodos, saveRule, showMem } from './sheets.js';
document.addEventListener('click', e => {
  const v = e.target.closest('[data-view]');
  if (v) {
    S.view = v.dataset.view;
    persist();
    document.body.classList.remove('drawer');
    if (S.view === 'usage') loadUsage(true);
    return render();
  }
  const up = e.target.closest('[data-uproj]');
  if (up) {
    const k = up.dataset.uproj;
    S.uOpen.has(k) ? S.uOpen.delete(k) : S.uOpen.add(k);
    return render();
  }
  const sl = e.target.closest('[data-act="sl-install"]');
  if (sl) {
    fetch('/api/statusline', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"action":"install"}' })
      .then(r => r.json())
      .then(r => {
        toast(r.ok ? t('Connected — send Claude a message') : t('Error: {err}', { err: r.error }));
        loadUsage(true);
      });
    return;
  }
  const ss = e.target.closest('[data-sess]');
  if (ss && !e.target.closest('a')) return select(ss.dataset.sess);
  const p = e.target.closest('[data-proj]');
  if (p) {
    const k = p.dataset.proj;
    S.open.has(k) ? S.open.delete(k) : S.open.add(k);
    const first = S.data.sessions.filter(s => s.project === k).sort((a, b) => b.lastAt - a.lastAt)[0];
    if (first && !S.data.sessions.some(s => s.id === S.sel && s.project === k)) {
      S.open.add(k);
      return select(first.id);
    }
    persist();
    return render();
  }
});
document.addEventListener(
  'click',
  async e => {
    const d = e.target.closest('[data-dec]');
    if (d) {
      e.stopPropagation();
      d.disabled = true;
      const r = await post('/api/decide', { id: d.dataset.req, behavior: d.dataset.dec });
      toast(r.ok ? (d.dataset.dec === 'allow' ? t('✓ Allowed — Claude continues') : t('✗ Denied')) : r.error || t('Failed'));
      return;
    }
    if (e.target.closest('[data-act="diff"]')) {
      openDiff();
      return;
    }
    const st = e.target.closest('[data-stop]');
    if (st) {
      e.stopPropagation();
      const sid = st.dataset.stop;
      if (S.stopArm !== sid) {
        S.stopArm = sid;
        clearTimeout(S.stopT);
        S.stopT = setTimeout(() => {
          S.stopArm = null;
          render();
        }, 4000);
        return render();
      }
      S.stopArm = null;
      st.disabled = true;
      const r = await post('/api/stop', { s: sid });
      toast(r.ok ? t('⏹ Claude stops at the next step') : r.error || t('Failed'));
      return;
    }
    const al = e.target.closest('[data-always]');
    if (al) {
      e.stopPropagation();
      openRule(al.dataset.always);
      return;
    }
    if (e.target.closest('[data-act="rules"]')) {
      e.stopPropagation();
      openRules();
      return;
    }
    const op = e.target.closest('[data-opt]');
    if (op) {
      const [qi, oi] = op.dataset.opt.split(':').map(Number);
      const q = D.qs[qi];
      const set = D.sel[qi] || (D.sel[qi] = new Set());
      if (q.multi) set.has(oi) ? set.delete(oi) : set.add(oi);
      else {
        const had = set.has(oi);
        set.clear();
        if (!had) set.add(oi);
      }
      paintOpts();
      return;
    }
    if (e.target.closest('[data-act="ask-send"]')) {
      sendAnswer();
      return;
    }
    if (e.target.closest('[data-act="plan-ok"]')) {
      const r = await post('/api/decide', { id: D.req, behavior: 'allow' });
      toast(r.ok ? t('✓ Plan approved — Claude is starting') : r.error || t('Failed'));
      return;
    }
    if (e.target.closest('[data-act="plan-back"]')) {
      const m = ($('planTxt') || {}).value || '';
      if (!m.trim()) {
        toast(t('Write what to change'));
        $('planTxt').focus();
        return;
      }
      const r = await post('/api/decide', { id: D.req, behavior: 'deny', message: m.trim() });
      toast(r.ok ? t('↩ Plan sent back — Claude is revising it') : r.error || t('Failed'));
      return;
    }
    if (e.target.closest('[data-act="todos"]')) {
      openTodos();
      return;
    }
    if (e.target.closest('[data-act="memory"]')) {
      openMemory();
      return;
    }
    const mt = e.target.closest('[data-mtab]');
    if (mt) {
      showMem(Number(mt.dataset.mtab));
      return;
    }
    if (e.target.closest('[data-act="ask-skip"]')) {
      const r = await post('/api/decide', { id: D.req, behavior: 'deny' });
      toast(r.ok ? t('Skipped — Claude decides by itself') : r.error || t('Failed'));
      return;
    }
    if (e.target.closest('[data-act="next-send"]')) {
      sendNext();
      return;
    }
    if (e.target.closest('[data-act="next-done"]')) {
      const r = await post('/api/decide', { id: D.req, behavior: 'done' });
      toast(r.ok ? t('Claude is finishing') : r.error || t('Failed'));
      return;
    }
    const rd = e.target.closest('[data-rdel]');
    if (rd) {
      const r = await post('/api/rules/delete', { id: rd.dataset.rdel });
      S.rules = r.rules;
      openRules();
      return;
    }
    if (e.target.closest('[data-act="rule-save"]')) {
      saveRule();
      return;
    }
    if (e.target.closest('[data-act="launch"]')) {
      e.stopPropagation();
      document.body.classList.remove('drawer');
      openLaunch();
      return;
    }
    if (e.target.closest('[data-act="launch-toggle"]')) {
      const on = !(S.info && S.info.launch && S.info.launch.enabled);
      const r = await post('/api/launch/cfg', { enabled: on });
      if (r.ok) {
        S.info.launch = { ...r.launch, claude: r.claude };
        render();
        toast(on ? t('▶ Launching from Smackr is on') : t('Launching from Smackr is off'));
        if (document.querySelector('.lform')) openLaunch();
      }
      return;
    }
    if (e.target.closest('[data-act="launch-go"]')) {
      goLaunch();
      return;
    }
    const lm = e.target.closest('[data-lmode]');
    if (lm) {
      S.lmode = lm.dataset.lmode;
      document.querySelectorAll('[data-lmode]').forEach(b => b.classList.toggle('on', b === lm));
      return;
    }
    if (e.target.closest('[data-act="guard-toggle"]')) {
      S.info = await post('/api/approve', { loopGuard: !(S.info && S.info.approve && S.info.approve.loopGuard) });
      render();
      toast(S.info.approve.loopGuard ? t('🛡 Loop guard on') : t('Loop guard off'));
      return;
    }
    const qo = e.target.closest('[data-qop]');
    if (qo) {
      e.stopPropagation();
      const r = await post('/api/queue', { s: S.sel, op: qo.dataset.qop, id: qo.dataset.qid });
      if (!r.ok) toast(r.error || t('Failed'));
      return;
    }
    if (e.target.closest('[data-act="q-add"]')) {
      addQueue();
      return;
    }
    if (e.target.closest('[data-act="away-toggle"]')) {
      S.info = await post('/api/approve', { away: !(S.data && S.data.away) });
      if (S.data) S.data.away = S.info.approve && S.info.approve.away;
      render();
      toast(S.data.away ? t('Away mode — when Claude finishes, it waits for your next task') : t('Back at the computer'));
      return;
    }
    const t = e.target.closest('[data-act="ap-toggle"]');
    if (t) {
      S.info = await post('/api/approve', { enabled: !(S.data && S.data.approve) });
      if (S.data) S.data.approve = S.info.approve && S.info.approve.enabled;
      render();
      toast(S.data.approve ? t('Approving from Smackr is on — applies to new requests') : t('Off'));
      return;
    }
  },
  true,
);
document.addEventListener('change', async e => {
  if (e.target.dataset.act === 'ap-wait') {
    S.info = await post('/api/approve', { waitSec: Number(e.target.value) });
    toast(t('Saved'));
    render();
  }
  if (e.target.dataset.act === 'bud-tok') {
    S.info = await post('/api/approve', { budgetTokens: Number(e.target.value) });
    toast(t('Saved'));
    render();
  }
  if (e.target.dataset.act === 'bud-five') {
    S.info = await post('/api/approve', { budgetFivePct: Number(e.target.value) });
    toast(t('Saved'));
    render();
  }
  if (e.target.dataset.act === 'away-wait') {
    S.info = await post('/api/approve', { awaySec: Number(e.target.value) });
    toast(t('Saved'));
    render();
  }
});
S.info = null;
fetch('/api/info')
  .then(r => r.json())
  .then(i => {
    S.info = i;
    render();
  })
  .catch(() => {});
fetch('/api/rules')
  .then(r => r.json())
  .then(r => {
    S.rules = r.rules;
  })
  .catch(() => {});
