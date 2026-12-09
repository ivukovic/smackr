// Smackr · the "Waiting for you" and "Active now" views.
import { t } from './i18n.js';
import { REPLY_URL, S, STN, activeLoop, ago, av, byWait, esc, isOld, waitedTag, waitingAgents } from './core.js';
import { approveBtns, canAnswer, canApprove, nextReq } from './session.js';
function approveCard() {
  const ap = (S.info && S.info.approve) || {};
  const on = !!(S.data && S.data.approve),
    w = ap.waitSec || 120,
    away = !!(S.data && S.data.away),
    aw = ap.awaySec || 900;
  const opts = [
    [60, '1 min'],
    [120, '2 min'],
    [300, '5 min'],
    [900, '15 min'],
    [1700, '28 min'],
  ];
  const sel = (act, val) =>
    `<select data-act="${act}">${opts.map(([v, lbl]) => `<option value="${v}" ${v === val ? 'selected' : ''}>${lbl}</option>`).join('')}</select>`;
  const nr = S.rules ? S.rules.length : null;
  return `<div class="setcard"><button class="switch ${on ? 'on' : ''}" data-act="ap-toggle" title="${t('on/off')}"></button>
    <div style="flex:1;min-width:200px"><b>${t('Answer from Smackr')}</b><small>${on ? t("Permissions and Claude's questions wait for your answer here (up to {time}). If you do not answer, Claude asks normally in the terminal.", { time: opts.find(o => o[0] === w)?.[1] || w + ' s' }) : t('Off — you handle permissions and questions in the terminal or the Claude app.')}</small></div>
    ${on ? `<label style="font-size:13px;color:var(--dim)">${t('wait')} ${sel('ap-wait', w)}</label>` : ''}</div>
  <div class="setcard"><button class="switch ${away ? 'on' : ''}" data-act="away-toggle" title="${t('on/off')}"></button>
    <div style="flex:1;min-width:200px"><b>${t('Away from the computer')}</b><small>${away ? t('When Claude finishes, it waits for your next task from Smackr (up to {time}). Meanwhile the terminal does not take a new prompt.', { time: opts.find(o => o[0] === aw)?.[1] || aw + ' s' }) : t('Turn on when you leave the computer — you send Claude the next task from your phone.')}</small></div>
    ${away ? `<label style="font-size:13px;color:var(--dim)">${t('wait')} ${sel('away-wait', aw)}</label>` : ''}
    <button class="rbtn ghost" data-act="rules">⟳ ${t('“Always allow” rules')}${nr ? ' (' + nr + ')' : ''}</button></div>
  <div class="setcard"><button class="switch ${S.info && S.info.launch && S.info.launch.enabled ? 'on' : ''}" data-act="launch-toggle" title="${t('on/off')}"></button>
    <div style="flex:1;min-width:200px"><b>${t('Launching Claude from Smackr')}</b><small>${S.info && S.info.launch && S.info.launch.enabled ? t('You can start a new session in a known project (even from your phone). Everything except reading needs your approval in Smackr.') : t('Off — Smackr only watches Claude, it does not start it.')}${S.info && S.info.launch && !S.info.launch.claude ? ' <span style="color:#e6b45a">' + t('⚠ claude was not found in PATH.') + '</span>' : ''}</small></div>
    <button class="rbtn ghost" data-act="launch">＋ ${t('New session')}</button></div>
  <div class="setcard"><button class="switch ${ap.loopGuard ? 'on' : ''}" data-act="guard-toggle" title="${t('on/off')}"></button>
    <div style="flex:1;min-width:200px"><b>${t('Protection while you are away')}</b><small>${ap.loopGuard ? t('Loop guard: when Claude repeats the same step a 3rd time, Smackr blocks it and tells it to change approach; if it keeps going, Smackr stops it.') : t('The loop guard is off.')} ${ap.budgetTokens || ap.budgetFivePct ? t('Budget: Smackr stops Claude when it crosses the limit.') : ''}</small></div>
    <span class="grp"><label style="font-size:13px;color:var(--dim)">${t('session up to')} <select data-act="bud-tok">${[
      [0, t('no limit')],
      [5e5, '0.5 M tok.'],
      [1e6, '1 M tok.'],
      [2e6, '2 M tok.'],
      [5e6, '5 M tok.'],
      [1e7, '10 M tok.'],
    ]
      .map(([v, lbl]) => `<option value="${v}" ${v === (ap.budgetTokens || 0) ? 'selected' : ''}>${lbl}</option>`)
      .join('')}</select></label>
    <label style="font-size:13px;color:var(--dim)">${t('stop at 5 h')} <select data-act="bud-five">${[
      [0, t('never')],
      [80, '80 %'],
      [90, '90 %'],
      [95, '95 %'],
    ]
      .map(([v, lbl]) => `<option value="${v}" ${v === (ap.budgetFivePct || 0) ? 'selected' : ''}>${lbl}</option>`)
      .join('')}</select></label></span></div>`;
}
export function renderWaiting() {
  const list = [];
  for (const s of S.data.sessions)
    if (!isOld(s)) {
      for (const a of waitingAgents(s)) list.push([s, a]);
      const n = nextReq(s);
      if (n) list.push([s, n]);
    }
  if (!list.length)
    return (
      approveCard() +
      `<div class="empty">${t('<b>Nobody is waiting for you.</b><br><br>When Claude asks for an answer or permission, it shows up here (and a notification pops up).')}</div>`
    );
  list.sort((x, y) => byWait(x[1], y[1]));
  return (
    approveCard() +
    list
      .map(
        ([
          s,
          a,
        ]) => `<div class="msg" data-sess="${esc(s.id)}" style="cursor:pointer"><div class="gutter">${av(a.parent ? a.name : 'Claude', a.parent ? a.id : 'main', a.status)}</div><div class="body">
    <div class="hd"><b>${esc(a.parent ? a.name : 'Claude')}</b><span class="tag"># ${esc(s.projectName)}</span>${waitedTag(a) || `<time>${ago(a.lastAt)}</time>`}</div>
    <div class="sub" style="margin-bottom:2px">${esc(s.title || '')}</div>
    ${
      a.reqKind === 'next'
        ? `<div class="call" style="border-color:rgba(91,63,160,.6);background:rgba(91,63,160,.1)"><span class="q" style="color:#cbbcf5">${t('✓ Done — waiting for your next task')}</span><button class="rbtn">${t('Write a task →')}</button></div>`
        : canAnswer(a)
          ? `<div class="call"><span class="q">❓ ${esc(a.waitMsg || t('asks you'))}</span><button class="rbtn">${t('Answer →')}</button></div>`
          : `<div class="call ${a.risky ? 'risky' : ''}"><span class="q">${a.risky ? '' : '⏳ '}${esc(a.waitMsg || t('waiting for your answer'))}</span>${canApprove(a) ? approveBtns(a) : ''}<a class="rbtn ${canApprove(a) ? 'ghost' : ''}" href="${REPLY_URL}" target="_blank" rel="noopener">${t('Reply in Claude')} ↗</a></div>`
    }</div></div>`,
      )
      .join('')
  );
}

export function renderActivity() {
  const rows = [];
  for (const s of S.data.sessions)
    if (!isOld(s))
      for (const a of s.agents) if (['working', 'waiting', 'stuck', 'error'].includes(a.status) || activeLoop(a)) rows.push([s, a]);
  if (!rows.length) return `<div class="empty">${t('<b>All quiet.</b><br><br>No agent is working right now.')}</div>`;
  const rk = a => (a.status === 'waiting' ? 0 : activeLoop(a) ? 1 : ['stuck', 'error'].includes(a.status) ? 2 : 3);
  rows.sort((x, y) => rk(x[1]) - rk(y[1]) || y[1].lastAt - x[1].lastAt);
  return rows
    .map(([s, a]) => {
      const name = a.parent ? a.name : 'Claude';
      const what =
        a.status === 'waiting'
          ? `<div class="call"><span class="q">⏳ ${esc(a.waitMsg)}</span><a class="rbtn" href="${REPLY_URL}" target="_blank" rel="noopener">${t('Reply ↗')}</a></div>`
          : activeLoop(a)
            ? `<div class="call loop"><span class="q">↻ ${esc(a.loop.tool)} ×${a.loop.count} ${esc(a.loop.detail || '')}</span></div>`
            : `<div class="tool">${a.tool ? `<span class="run">…</span><b>${esc(a.tool)}</b>` : ''}<code>${esc(a.detail)}</code><span class="dur">${STN[a.status]} · ${ago(a.lastAt)}</span></div>`;
      return `<div class="msg" data-sess="${esc(s.id)}" style="cursor:pointer"><div class="gutter">${av(name, a.parent ? a.id : 'main', a.status)}</div><div class="body"><div class="hd"><b>${esc(name)}</b><span class="tag"># ${esc(s.projectName)}</span><time>${esc(s.title || '')}</time></div>${what}</div></div>`;
    })
    .join('');
}
