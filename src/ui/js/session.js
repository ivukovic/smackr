// Smackr · session conversation: header, git, diff, messages, permissions.
import { t } from './i18n.js';
import { $, REPLY_URL, S, ago, av, clock, dayName, esc, md, mdPlan, waitingAgents } from './core.js';
export function header() {
  const d = S.data;
  if (S.view === 'waiting') {
    $('ttl').innerHTML =
      `<b>⏳ ${t('Waiting for you')}</b><small>${t('All agents currently waiting for your answer or permission')}</small>`;
    $('members').innerHTML = '';
    $('topAct').innerHTML = '';
    return;
  }
  if (S.view === 'activity') {
    $('ttl').innerHTML = `<b>⚡ ${t('Active now')}</b><small>${t('What is running right now across all projects')}</small>`;
    $('members').innerHTML = '';
    $('topAct').innerHTML = '';
    return;
  }
  if (S.view === 'devices') {
    $('ttl').innerHTML = `<b>📱 ${t('Devices')}</b><small>${t('Securely connect phones, tablets and other computers to Smackr')}</small>`;
    $('members').innerHTML = '';
    $('topAct').innerHTML = '';
    return;
  }
  if (S.view === 'usage') {
    $('ttl').innerHTML =
      `<b>📊 ${t('Usage and limits')}</b><small>${t('Agents per project, tokens, and an estimate of when you will hit the limit')}</small>`;
    $('members').innerHTML = '';
    $('topAct').innerHTML = '';
    return;
  }
  const s = d && d.sessions.find(x => x.id === S.sel);
  if (!s) {
    $('ttl').innerHTML = `<b>Smackr</b><small>${t('pick a project on the left')}</small>`;
    $('members').innerHTML = '';
    $('topAct').innerHTML = '';
    return;
  }
  $('ttl').innerHTML =
    `<b><span style="color:var(--dim)">#</span> ${esc(s.projectName)} <span style="color:var(--dim);font-weight:400">›</span> ${esc(s.title || t('new session'))}${ctxBadge(s)}${modeChip(s)}${conflictChip(s)}</b><small>${esc(s.cwd)} · ${s.agents.length === 1 ? t('1 agent') : t('{n} agents', { n: s.agents.length })}${s.model ? ' · ' + esc(s.model) : ''} · ${s.ended ? t('closed') : t('active {ago}', { ago: ago(s.lastAt) })}</small>${gitBar(s)}`;
  loadGit(s);
  $('members').innerHTML = s.agents.map(a => av(a.name, a.id, a.status)).join('');
  const wa = waitingAgents(s)[0];
  const busy = !s.ended && s.agents.some(a => a.status === 'working' || a.status === 'waiting');
  const stopB = busy
    ? s.stopAsked
      ? `<button class="abtn stop" disabled title="${t('Claude stops at the next step')}">${t('⏹ stopping…')}</button>`
      : `<button class="abtn stop ${S.stopArm === s.id ? 'arm' : ''}" data-stop="${esc(s.id)}" title="${t('Stop Claude in this session')}">${S.stopArm === s.id ? t('⏹ Sure? Tap again') : t('⏹ Stop')}</button>`
    : '';
  $('topAct').innerHTML =
    (wa
      ? canApprove(wa) && !wa.plan
        ? approveBtns(wa)
        : wa.plan && canApprove(wa)
          ? ''
          : canAnswer(wa)
            ? ''
            : `<a class="rbtn" href="${REPLY_URL}" target="_blank" rel="noopener">${t('Reply in Claude')} ↗</a>`
      : '') +
    stopB +
    (busy || (s.launched && s.launched.running)
      ? ''
      : `<button class="abtn ghost" data-act="resume-copy" title="${t('Copy the command that continues this session in a terminal')}">${t('⧉ Resume command')}</button><button class="abtn ghost" data-act="resume-open">${t('▶ Resume here')}</button>`);
}

function agentName(s, id) {
  if (id === 'you' || id === 'ti') return t('You');
  if (id === 'main') return 'Claude';
  const a = s && s.agents.find(x => x.id === id);
  return a ? a.name : t('agent');
}
function hl(x) {
  return esc(x);
}
// ---------- git per session ----------
S.git = {};
async function loadGit(s, force) {
  const g = S.git[s.id];
  if (!force && g && Date.now() - g.at < 15000 && g.seq === s.seq) return;
  if (g && g.loading) return;
  S.git[s.id] = { ...(g || {}), loading: true, at: Date.now(), seq: s.seq };
  try {
    const r = await (await fetch('/api/git?s=' + encodeURIComponent(s.id))).json();
    S.git[s.id] = { data: r.error ? null : r, at: Date.now(), seq: s.seq };
  } catch {
    S.git[s.id] = { data: null, at: Date.now(), seq: s.seq };
  }
  if (S.sel === s.id && S.view === 'session') header();
}
function gitBar(s) {
  const g = S.git[s.id] && S.git[s.id].data;
  let h = '';
  if (s.goal) h += `<span class="chip goal" title="${t('/goal — Claude works until this is met')}">🎯 ${esc(s.goal.text)}</span>`;
  if (s.looping && !s.ended) h += `<span class="chip loopc" title="/loop">🔁 ${esc(s.looping.text)}</span>`;
  if (s.todos) {
    const d = s.todos.filter(x => x.status === 'completed').length,
      cur = s.todos.find(x => x.status === 'in_progress');
    h += `<span class="chip btnc todo" data-act="todos" title="${t("Claude's todo list")}">☑ <b>${d}/${s.todos.length}</b> <span class="bar"><i style="width:${Math.round((100 * d) / s.todos.length)}%"></i></span>${cur ? ' ' + esc(cur.active || cur.text) : ''}</span>`;
  }
  if (s.launched) {
    const L = s.launched,
      mn = { ask: t('asks before edits'), edits: t('may edit files'), plan: t('plan only') }[L.mode] || L.mode;
    h += `<span class="chip run ${L.running ? 'on' : ''}" title="${t('Launched from Smackr')} — ${esc(mn)}">${L.running ? '' : '▶ '}${t('from Smackr')} · ${esc(mn)}${L.branch ? ' · ⎇ ' + esc(L.branch) : ''}${!L.running ? ' · ' + (L.error ? t('error') : t('finished')) : ''}</span>`;
  }
  h += `<span class="chip btnc" data-act="memory" title="${t('Instructions Claude reads in this project')}">🧠 CLAUDE.md</span>`;
  if (g) {
    h += `<span class="chip" title="${esc(g.root)}">⎇ ${esc(g.branch)}${g.worktree ? ' · worktree' : ''}${g.ahead ? ' · ↑' + g.ahead : ''}${g.behind ? ' · ↓' + g.behind : ''}</span>`;
    if (g.changed)
      h += `<span class="chip btnc" data-act="diff" title="${t('View changes')}">✎ ${g.changed === 1 ? t('1 file') : t('{n} files', { n: g.changed })} · <span class="p">+${g.add}</span> <span class="m">−${g.del}</span>${g.untracked ? ' · ' + t('{n} new', { n: g.untracked }) : ''}</span>`;
    else h += `<span class="chip">${t('✓ no uncommitted changes')}</span>`;
    if (g.commits.length)
      h += `<span class="chip" title="${esc(g.commits.map(c => c.hash + ' ' + c.subject).join('\n'))}">● ${g.commits.length === 1 ? t('1 commit in the session') : t('{n} commits in the session', { n: g.commits.length })} · <span class="p">+${g.commitAdd}</span> <span class="m">−${g.commitDel}</span></span>`;
  }
  return h ? `<div class="gitbar">${h}</div>` : '';
}
// ---------- diff view ----------
export async function openDiff() {
  const s = S.data && S.data.sessions.find(x => x.id === S.sel);
  if (!s) return;
  $('sheetTtl').textContent = `${t('Changes')} · ${s.projectName}`;
  $('sheetSub').textContent = t('loading…');
  $('sheetBody').innerHTML = '';
  $('sheet').classList.remove('small');
  $('sheet').classList.add('show');
  let r;
  try {
    r = await (await fetch('/api/diff?s=' + encodeURIComponent(s.id))).json();
  } catch {
    r = { error: t('Smackr is not reachable') };
  }
  if (r.error) {
    $('sheetBody').innerHTML = `<div class="empty">${esc(r.error)}</div>`;
    $('sheetSub').textContent = '';
    return;
  }
  const files = [];
  let cur = null;
  for (const line of r.text.split('\n')) {
    if (line.startsWith('diff --git ')) {
      cur = { name: (/ b\/(.+)$/.exec(line) || [])[1] || line.slice(11), lines: [], add: 0, del: 0 };
      files.push(cur);
      continue;
    }
    if (!cur) continue;
    if (/^(index |--- |\+\+\+ |new file|deleted file|similarity|rename |old mode|new mode)/.test(line)) {
      if (/^new file/.test(line)) cur.isNew = true;
      if (/^deleted file/.test(line)) cur.isDel = true;
      continue;
    }
    if (line.startsWith('+')) cur.add++;
    else if (line.startsWith('-')) cur.del++;
    cur.lines.push(line);
  }
  const tA = files.reduce((a, f) => a + f.add, 0),
    tD = files.reduce((a, f) => a + f.del, 0);
  $('sheetSub').innerHTML =
    `${t('{n} files', { n: files.length })} · <span class="p" style="color:#6ee7b7">+${tA}</span> <span style="color:#fda4af">−${tD}</span>`;
  let h = '';
  files.forEach((f, i) => {
    h += `<details class="dfile" ${i < 6 ? 'open' : ''}><summary>${f.isNew ? '🆕' : f.isDel ? '🗑' : '✎'} ${esc(f.name)}<small><span style="color:#6ee7b7">+${f.add}</span> <span style="color:#fda4af">−${f.del}</span></small></summary><div class="dscroll">`;
    for (const l of f.lines.slice(0, 1500))
      h += `<div class="dl ${l.startsWith('@@') ? 'h' : l.startsWith('+') ? 'a' : l.startsWith('-') ? 'd' : ''}">${esc(l) || ' '}</div>`;
    if (f.lines.length > 1500) h += `<div class="dl h">… ${t('{n} more lines', { n: f.lines.length - 1500 })}</div>`;
    h += `</div></details>`;
  });
  if (r.untracked.length)
    h += `<details class="dfile" open><summary>🆕 ${t('New files (not in git yet)')}<small>${r.untracked.length}</small></summary>${r.untracked.map(u => `<div class="dl a">${esc(u)}</div>`).join('')}</details>`;
  if (r.truncated) h += `<div class="empty" style="padding:20px">${t('The diff is large — only part of it is shown.')}</div>`;
  if (!h) h = `<div class="empty">${t('No changes compared to the last commit.')}</div>`;
  $('sheetBody').innerHTML = h;
}
$('sheetX').onclick = () => $('sheet').classList.remove('show', 'small');
$('sheet').addEventListener('click', e => {
  if (e.target.id === 'sheet') $('sheet').classList.remove('show');
});
document.addEventListener('keydown', e => {
  if (e.key === 'Escape') $('sheet').classList.remove('show');
});
// permission mode of the session: how much Claude may do alone (nothing shown for the default mode)
function modeChip(s) {
  const M = {
    plan: [t('📝 plan mode'), t('Plan mode: Claude only reads and plans, it does not change anything')],
    acceptEdits: [t('✎ accepts edits'), t('Claude edits files without asking; commands still ask')],
    auto: [t('🤖 auto mode'), t('Auto mode: a classifier approves safe steps, so few permission requests reach Smackr')],
    dontAsk: [t('🔕 don’t ask'), t('Only pre-approved tools run; everything else is denied without asking')],
    bypassPermissions: [t('⚠ no permission checks'), t('bypassPermissions: Claude runs every tool without asking')],
  }[s.mode];
  return M ? `<span class="mchip ${s.mode === 'bypassPermissions' ? 'danger' : ''}" title="${esc(M[1])}">${esc(M[0])}</span>` : '';
}
// another live session works in the same checkout — they can overwrite each other's changes (click → that session)
function conflictChip(s) {
  const c = s.conflicts || [];
  if (!c.length) return '';
  const tip = t('Also working in this checkout: {titles}', { titles: c.map(x => x.title || x.id).join(', ') });
  return `<span class="mchip danger" data-sess="${esc(c[0].id)}" title="${esc(tip)}" style="cursor:pointer">${esc(t('⚠ {n} sessions in this checkout', { n: c.length + 1 }))}</span>`;
}
function ctxBadge(s) {
  if (s.ctx == null) return '';
  const p = Math.round(s.ctx),
    cls = p >= 85 ? 'full' : p >= 70 ? 'hot' : '';
  return `<span class="ctx ${cls}" title="${t('context: {p}% used', { p })}${p >= 85 ? ' — ' + t('compaction soon') : ''}"><i><b style="width:${Math.min(100, p)}%"></b></i>${p}%</span>`;
}
export const canApprove = a => !!(a && a.status === 'waiting' && a.req && (a.reqKind || 'perm') === 'perm');
export const canAnswer = a => !!(a && a.status === 'waiting' && a.req && a.reqKind === 'ask');
export const nextReq = s => (s && !s.ended ? s.agents.find(a => a.req && a.reqKind === 'next') : null);
export const approveBtns = a =>
  `<span class="acts"><button class="abtn ok" data-dec="allow" data-req="${esc(a.req)}">${t('✓ Allow')}</button>${a.risky || a.plan ? '' : `<button class="abtn al" data-always="${esc(a.req)}" title="${t('Allow and remember a rule')}">${t('⟳ Always')}</button>`}<button class="abtn no" data-dec="deny" data-req="${esc(a.req)}">${t('✗ Deny')}</button></span>`;
// path → dimmed folder + highlighted file name (only the name on the phone)
function pretty(x) {
  const m = /^(.*[\\/])([^\\/\s]+)$/.exec(String(x || ''));
  return m && !/\s/.test(m[1]) ? `<span class="dir">${esc(m[1])}</span><span class="fn">${esc(m[2])}</span>` : esc(x);
}

export function renderSessionFeed() {
  const d = S.data;
  const s = d && d.sessions.find(x => x.id === S.sel);
  if (!s)
    return `<div class="empty">${t('Pick a project and session on the left.<br><br>When Claude is working, the conversation flows here — your prompts, what the agents do and the questions you need to answer.')}</div>`;
  if (S.feedFor !== s.id) return `<div class="empty">${t('Loading…')}</div>`;
  if (!S.feed.length) return `<div class="empty">${t('No messages in this session yet.')}</div>`;
  const lastAsk = {}; // active question = the last question of an agent that is still waiting
  for (const f of S.feed) if (f.kind === 'ask') lastAsk[f.agent] = f.n;
  const LAUNCHED = !!(S.data && (S.data.sessions.find(x => x.id === S.sel) || {}).launched);
  let h = '',
    prev = null,
    prevDay = '';
  for (const f of S.feed) {
    const day = new Date(f.t).toDateString();
    if (day !== prevDay) {
      h += `<div class="day">${esc(dayName(f.t))}</div>`;
      prevDay = day;
      prev = null;
    }
    if (f.kind === 'system') {
      h += `<div class="msg"><div class="gutter"><time>${clock(f.t)}</time></div><div class="body sys">— ${esc(f.text)} —</div></div>`;
      prev = null;
      continue;
    }
    const who = f.agent || 'main';
    const cont = prev && prev.agent === who && f.t - prev.t < 5 * 60e3 && f.kind !== 'prompt' && prev.kind !== 'prompt';
    const a = s.agents.find(x => x.id === who);
    let body = '';
    if (f.kind === 'prompt') body = `<div class="txt">${hl(f.text)}</div>`;
    else if (f.kind === 'tool') {
      const ic =
        f.state === 'ok' ? '<span class="ok">✓</span>' : f.state === 'err' ? '<span class="err">✗</span>' : '<span class="run">…</span>';
      body = `<div class="tool ${f.risky ? 'risky' : ''}">${ic}<b>${esc(f.tool)}</b>${f.risky ? '<span class="rk">' + t('RISKY') + '</span>' : ''}<code title="${esc(f.text)}">${pretty(f.text)}</code>${f.dur != null ? `<span class="dur">${(f.dur / 1000).toFixed(1)} s</span>` : ''}</div>`;
    } else if (f.kind === 'ask') {
      const active = a && a.status === 'waiting' && lastAsk[who] === f.n;
      const can = active && canApprove(a) && f.req === a.req;
      body =
        `<div class="call ${active ? '' : 'old'} ${f.risky ? 'risky' : ''}"><span class="q">${f.risky ? '' : '⏳ '}${hl(f.text)}</span>${active ? (can ? approveBtns(a) : '') + (LAUNCHED ? '' : `<a class="rbtn ${can ? 'ghost' : ''}" href="${REPLY_URL}" target="_blank" rel="noopener">${t('Reply in Claude')} ↗</a>`) : '<span style="color:var(--dim2);font-size:12px">' + t('answered') + '</span>'}</div>` +
        (f.plan
          ? `<details class="pl" ${active ? 'open' : ''}><summary>📝 Plan</summary><div class="planmd">${mdPlan(f.plan)}</div></details>`
          : '');
    } else if (f.kind === 'loop')
      body = `<div class="call loop"><span class="q">${/^[🛡💸]/u.test(f.text) ? '' : '↻ ' + t('Loop') + ': '}${hl(f.text)}</span></div>`;
    else if (f.kind === 'error') body = `<div class="call risky"><span class="q">${hl(f.text)}</span></div>`;
    else if (f.kind === 'done')
      body = `<div class="done">✓ ${hl(f.req && a && a.req === f.req ? t('Done — waiting for your next task (type it below).') : f.text)}</div>`;
    else if (f.kind === 'question') {
      const live = a && a.req && a.req === f.req && a.reqKind === 'ask';
      body =
        (f.questions || [])
          .map(
            q =>
              `<div class="qcard"><div class="qq">❓ ${esc(q.q)}</div><div class="ol">${q.options.map(o => esc(o.label)).join(' · ')}</div></div>`,
          )
          .join('') +
        `<div class="sub" style="font-size:12.5px">${live ? t('⤵ answer below') : f.req ? t('resolved') : t('answer in the terminal / Claude app')}</div>`;
    } else if (f.kind === 'say')
      body = `<div class="say ${f.text.length > 700 ? 'long' : ''}" data-more="${t('show more')}">${md(f.text)}</div>`;
    else if (f.kind === 'decision') body = `<div class="dec ${f.behavior}">${f.behavior === 'allow' ? '✓' : '✗'} ${esc(f.text)}</div>`;
    else if (f.kind === 'sub-start') body = `<div class="sub">${t('started subagent')} <b>${esc(f.text)}</b></div>`;
    else if (f.kind === 'sub-done') body = `<div class="sub">✓ ${esc(f.text)}</div>`;
    const name = agentName(s, who);
    h +=
      `<div class="msg ${cont ? 'cont' : ''} ${f.n <= S.animUpTo ? 'old-anim' : ''}" data-n="${f.n}"><div class="gutter">${cont ? `<time>${clock(f.t)}</time>` : av(name, who, who === 'you' || who === 'ti' ? null : a && a.status)}</div>` +
      `<div class="body">${cont ? '' : `<div class="hd"><b>${esc(name)}</b>${a && a.parent ? '<span class="tag">subagent</span>' : who === 'main' ? '<span class="tag">' + t('main agent') + '</span>' : ''}<time>${clock(f.t)}</time></div>`}${body}</div></div>`;
    prev = f;
  }
  return h;
}
