// Smackr · the "Usage and limits" view: limits, forecast, projects, tools.
import { t, locale } from './i18n.js';
import { S, ago, av, esc, isOld, nowT } from './core.js';
import { renderNav } from './nav.js';
import { render } from './render.js';
S.usage = null;
S.usageAt = 0;
S.uOpen = new Set();
const fmtTok = n =>
  n >= 1e9
    ? (n / 1e9).toFixed(1) + ' G'
    : n >= 1e6
      ? (n / 1e6).toFixed(1) + ' M'
      : n >= 1e3
        ? Math.round(n / 1e3) + ' k'
        : String(Math.round(n || 0));
function fmtDur(ms) {
  if (ms == null || !isFinite(ms)) return '—';
  const m = Math.max(0, Math.round(ms / 60e3));
  if (m < 60) return m + ' min';
  const h = Math.floor(m / 60),
    r = m % 60;
  if (h < 48) return h + ' h' + (r ? ' ' + r + ' min' : '');
  return Math.round(h / 24) + ' d';
}
const at = ts =>
  ts
    ? new Date(ts).toLocaleString(locale(), {
        weekday: new Date(ts).toDateString() === new Date().toDateString() ? undefined : 'short',
        hour: '2-digit',
        minute: '2-digit',
      })
    : '';
S.impact = null;
S.impactAt = 0;
async function loadImpact() {
  if (Date.now() - S.impactAt < 60000) return;
  S.impactAt = Date.now();
  try {
    S.impact = await (await fetch('/api/impact')).json();
  } catch {
    return;
  }
  if (S.view === 'usage') render();
}
export async function loadUsage(force) {
  if (!force && Date.now() - S.usageAt < 8000) return;
  S.usageAt = Date.now();
  try {
    S.usage = await (await fetch('/api/usage')).json();
  } catch {
    return;
  }
  if (S.view === 'usage') render();
  else renderNav();
}
function limitCard(title, w, windowMs, extra) {
  if (!w) return '';
  const cls = w.pct >= 90 ? 'r' : w.pct >= 70 ? 'y' : '';
  const now = nowT();
  let pred;
  if (w.etaMs != null && w.before)
    pred = `<div class="pred ${w.etaMs < 3600e3 ? 'bad' : 'warn'}">${t('⚠ At this rate the limit is hit in ~{dur} (around {at}) — before the reset', { dur: fmtDur(w.etaMs), at: at(w.hitsAt) })}</div>`;
  else if (w.pctAtReset != null && w.ratePerHour != null)
    pred = `<div class="pred ok">${t('✓ You will make it to the reset — about {pct}% at {at}', { pct: Math.round(w.pctAtReset), at: at(w.resetsAt) })}</div>`;
  else if (w.ratePerHour === 0) pred = `<div class="pred ok">${t('✓ Not using anything right now')}</div>`;
  else pred = `<div class="pred na">${t('The forecast starts after a few minutes of work (it needs several samples).')}</div>`;
  const showMk = w.pctAtReset != null && w.pctAtReset > w.pct + 1 && !w.before;
  const marker = showMk
    ? `<u style="left:${Math.min(99.5, w.pctAtReset)}%" class="${w.pctAtReset > 80 ? 'rt' : ''}" data-l="${t('at reset ~{pct}%', { pct: Math.round(w.pctAtReset) })}"></u>`
    : '';
  return `<div class="ucard"><div class="uh">${title}<span>${w.resetsAt ? t('reset {at}', { at: at(w.resetsAt) }) + '<br>' + t('in {dur}', { dur: fmtDur(w.resetsAt - now) }) : ''}</span></div>
    <div class="big">${Math.round(w.pct)}<small>% ${t('used')}</small></div>
    <div class="bar"><i class="${cls}" style="width:${Math.min(100, w.pct)}%"></i>${marker}</div>${pred}${extra || ''}</div>`;
}
function impactLine(p) {
  const m = S.impact && S.impact.impact && S.impact.impact[p.project];
  if (!m) return '';
  if (!m.commits) return `<div class="impact">${t('Output 7 d: no commits yet')}</div>`;
  return `<div class="impact">${t('Output 7 d')}: <b>${m.commits}</b> ${m.commits === 1 ? 'commit' : t('commits')} · <span class="p">+${m.add.toLocaleString(locale())}</span> <span class="m">−${m.del.toLocaleString(locale())}</span> · <b>~${fmtTok(p.week / m.commits)}</b> tok/commit</div>`;
}
function toolTable(project) {
  const tt = S.impact && S.impact.tools && S.impact.tools[project];
  if (!tt) return '';
  const rows = tt.tools
    .slice(0, 8)
    .map(
      x =>
        `<tr><td>${esc(x.tool)}</td><td class="r">${x.n}×</td><td class="r ${x.errRate >= 0.15 && x.n >= 4 ? 'bad' : ''}">${x.err ? t('{pct}% errors', { pct: Math.round(x.errRate * 100) }) : '—'}</td><td class="r">${x.avgMs != null ? (x.avgMs < 1000 ? Math.round(x.avgMs) + ' ms' : (x.avgMs / 1000).toFixed(1) + ' s') : ''}</td></tr>`,
    )
    .join('');
  return `<table class="tooltab"><tr><td colspan="4" style="font-family:inherit;color:var(--dim);font-size:12px;text-transform:uppercase;letter-spacing:.5px">${t('Tools in 7 days')} · ${t('{n} calls', { n: tt.calls })} · ${t('{n} errors', { n: tt.errors })}</td></tr>${rows}</table>`;
}
const PCOL = ['#6d4fb8', '#a0577a', '#4f7fa8', '#3f8f74', '#b08a3e'];
function chartSVG(u) {
  const W = 960,
    H = 150,
    pad = 18,
    bw = (W - pad) / u.hours.length;
  const tot = h => Object.values(h.by).reduce((a, b) => a + b, 0) + h.other;
  const max = Math.max(1, ...u.hours.map(tot));
  let g = '';
  u.hours.forEach((h, i) => {
    let y = H - pad;
    const x = i * bw + 2;
    const parts = u.top.map((p, k) => [h.by[p] || 0, PCOL[k]]).concat([[h.other, '#2a2438']]);
    for (const [v, c] of parts) {
      if (!v) continue;
      const hh = (v / max) * (H - pad - 8);
      y -= hh;
      g += `<rect x="${x}" y="${y}" width="${bw - 4}" height="${hh}" rx="3" fill="${c}"><title>${new Date(h.start).getHours()}:00 — ${fmtTok(v)}</title></rect>`;
    }
    if (i % 3 === 0)
      g += `<text x="${x + (bw - 4) / 2}" y="${H - 3}" fill="#6f6596" font-size="11" text-anchor="middle">${new Date(h.start).getHours()}h</text>`;
  });
  return `<svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none">${g}</svg>`;
}
export function renderUsage() {
  loadUsage();
  const u = S.usage;
  loadImpact();
  if (!u) return `<div class="empty">${t('Loading usage…')}</div>`;
  if (u.error) return `<div class="empty">${t('Error: {err}', { err: esc(u.error) })}</div>`;
  const L = u.limits || {};
  let h = '<div class="uwrap">';
  // --- limits ---
  if (L.five || L.seven) {
    const rem =
      u.window && u.window.remaining != null
        ? `<div class="sub2">${t('Left in this window')}: <b>~${fmtTok(u.window.remaining)} ${t('tokens')}</b> (${t('estimate')}) · ${t('used')} <b>${fmtTok(u.window.total)}</b></div>`
        : `<div class="sub2">${t('Used in this window')}: <b>${fmtTok(u.window.total)}</b> ${t('tokens')}</div>`;
    const tempo = `<div class="sub2">${t('Rate now')}: <b>${fmtTok(u.burnPerMin)}/min</b>${L.five && L.five.ratePerHour != null ? ` · <b>${L.five.ratePerHour.toFixed(1)}%</b> ${t('of the limit per hour')}` : ''}</div>`;
    h += `<div class="ucards">${limitCard(t('5-hour limit (session)'), L.five, 5 * 3600e3, rem + tempo)}${limitCard(t('Weekly limit'), L.seven, 7 * 86400e3, L.seven && L.seven.ratePerHour != null ? `<div class="sub2">${t('Rate')}: <b>${L.seven.ratePerHour.toFixed(2)}%</b> ${t('per hour')}</div>` : '')}</div>`;
    if (L.stale)
      h += `<div class="unote" style="margin:-12px 0 16px">${t('Last limit reading {dur} ago — refreshes as soon as any Claude Code session is working.', { dur: fmtDur(nowT() - L.at) })}</div>`;
  } else {
    const sl = u.statusline || {};
    h += `<div class="ucards"><div class="ucard"><div class="uh">${t('Limits')}</div>
      <div class="sub2" style="font-size:14px;color:var(--txt)">${t('The real percentage of the 5-hour and weekly limits comes from Claude Code (Pro/Max) after the first message in a session.')}</div>
      ${sl.installed ? '<div class="sub2">' + t('✓ Smackr is connected to the status line — send Claude one message and the limit shows up here.') + '</div>' : `<div class="btns" style="margin-top:10px"><button class="rbtn" data-act="sl-install">${t('Connect status line')}</button></div><div class="sub2">${sl.error ? esc(sl.error) : t('If you already have your own status line, it will still be shown.')}</div>`}
      ${u.tokenEta ? `<div class="pred warn">${t('Token-based estimate: your largest 5-hour window was {cap} — at this rate you reach that level in ~{dur}', { cap: fmtTok(u.tokenEta.cap), dur: fmtDur(u.tokenEta.etaMs) })}</div>` : ''}
      <div class="sub2">${t('Used in the last 5 h')}: <b>${fmtTok(u.window.total)}</b> · ${t('rate')} <b>${fmtTok(u.burnPerMin)}/min</b></div></div></div>`;
  }
  // --- numbers ---
  h += `<div class="sub2" style="margin:-6px 0 4px">${t('Today')} <b>${fmtTok(u.today.total)}</b> · ${t('last 7 days')} <b>${fmtTok(u.week.total)}</b> ${t('tokens')}</div>`;
  // --- chart ---
  if (u.week.total) {
    h += `<div class="usec">${t('Last 24 hours')}</div><div class="chart">${chartSVG(u)}<div class="legend">${u.top.map((p, k) => `<span><i style="background:${PCOL[k]}"></i>${esc(u.projects.find(x => x.project === p).name)}</span>`).join('')}<span><i style="background:#2a2438"></i>${t('other')}</span></div></div>`;
  }
  // --- projects → agents ---
  h += `<div class="usec">${t('Projects and agents')}</div>`;
  if (!u.projects.length) h += `<div class="empty" style="padding:30px">${t('No usage in the last 7 days yet.')}</div>`;
  const max5 = Math.max(1, ...u.projects.map(p => p.five));
  for (const p of u.projects) {
    const live = S.data
      ? S.data.sessions
          .filter(s => s.project === p.project && !isOld(s))
          .reduce((n, s) => n + s.agents.filter(a => ['working', 'waiting'].includes(a.status)).length, 0)
      : 0;
    const open = S.uOpen.has(p.project);
    h += `<div class="uproj"><div class="uph" data-uproj="${esc(p.project)}"><span style="color:var(--dim)">${open ? '▾' : '▸'}</span><div style="min-width:0"><div class="pn"># ${esc(p.name)}</div>
      <div class="pm">${p.agents.length === 1 ? t('1 agent') : t('{n} agents', { n: p.agents.length })} · ${p.sessions === 1 ? t('1 session') : t('{n} sessions', { n: p.sessions })}${p.topModel ? ' · ' + esc(p.topModel.replace(/^claude-/, '')) : ''} ${live ? `<span class="live">${t('{n} working', { n: live })}</span>` : ''}</div>
      ${impactLine(p)}</div>
      <div class="nums"><div>5 h<b>${fmtTok(p.five)}</b></div><div>${t('today')}<b>${fmtTok(p.today)}</b></div><div>${t('7 days')}<b>${fmtTok(p.week)}</b></div><div>${t('rate')}<b>${fmtTok(p.last30 / 30)}/min</b></div></div></div>
      <div class="share"><i style="width:${(p.five / max5) * 100}%"></i></div>`;
    if (open) {
      const amax = Math.max(1, ...p.agents.map(a => a.week));
      h += toolTable(p.project);
      for (const a of p.agents)
        h += `<div class="uag">${av(a.name, a.sub ? a.id : 'main', null)}<span class="an">${esc(a.name)}<small>${t('{n} messages', { n: a.msgs })} · ${t('last {ago}', { ago: ago(a.lastAt) })}</small></span><span class="ab"><i style="width:${(a.week / amax) * 100}%"></i></span><span class="at" title="5 h: ${fmtTok(a.five)}">${fmtTok(a.week)}</span></div>`;
    }
    h += `</div>`;
  }
  h += `<div class="unote">${t("The limit percentage and reset come straight from Claude Code. Tokens per project and agent are read locally from Claude's transcripts (~/.claude/projects) and count input + output + cache writes (cache reads are not counted). “Left” and the time to the limit are <b>estimates</b> based on the current rate — Anthropic does not publish the exact number of tokens in a limit. Transcripts sometimes record input tokens incompletely, so the token numbers are a lower bound.")}</div>`;
  return h + '</div>';
}
