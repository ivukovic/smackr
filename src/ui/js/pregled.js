// Smackr · table overview of all agents, with filters and settings.
import { t as tr, locale, translateDom, LANGS, lang, setLang } from './i18n.js';
translateDom();
const OLD_MS = 2 * 3600e3;
// Remote Control: opens the Claude app on the phone, claude.ai/code on the computer
const REPLY_URL = 'https://claude.ai/code';
const ST = {
  working: tr('working'),
  waiting: tr('waiting for you'),
  loop: tr('loops'),
  stuck: tr('no signal'),
  idle: tr('idle'),
  done: tr('finished'),
  ended: tr('closed'),
};
const STC = {
  working: 'var(--work)',
  waiting: 'var(--wait)',
  loop: 'var(--loop)',
  stuck: 'var(--stuck)',
  idle: 'var(--idle)',
  done: 'var(--done)',
  ended: 'var(--dim)',
};
const CHIPS = ['working', 'waiting', 'loop', 'stuck', 'idle', 'done'];
const DEF = {
  status: [],
  q: '',
  time: 'all',
  kind: 'all',
  agentName: '',
  tool: '',
  errors: false,
  sort: 'prio',
  project: null,
  showOld: false,
};
const S = { data: null, skew: 0, open: new Set(), sound: false, prevWaiting: 0, f: { ...DEF } };
try {
  Object.assign(S.f, JSON.parse(localStorage.getItem('radar.f') || '{}'));
  S.sound = localStorage.getItem('radar.sound') === '1';
} catch {}
const saveF = () => {
  try {
    localStorage.setItem('radar.f', JSON.stringify(S.f));
  } catch {}
};
const $ = id => document.getElementById(id);

const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const nowT = () => Date.now() - S.skew;
function ago(t) {
  const s = Math.max(0, Math.round((nowT() - t) / 1000));
  if (s < 60) return s + ' s';
  if (s < 3600) return Math.floor(s / 60) + ' min';
  if (s < 86400) return Math.floor(s / 3600) + ' h';
  return Math.floor(s / 86400) + ' d';
}
const clock = t => new Date(t).toLocaleTimeString(locale(), { hour: '2-digit', minute: '2-digit', second: '2-digit' });
const isOld = s => s.ended || nowT() - s.lastAt > OLD_MS;
const activeLoop = a => !!(a.loop && !['done', 'ended'].includes(a.status));
const hasLoop = s => s.agents.some(activeLoop);
const count = (s, st) => (st === 'loop' ? s.agents.filter(activeLoop).length : s.agents.filter(a => a.status === st).length);
const hasErr = a => a.history.some(h => h.state === 'err');
function hl(text) {
  const q = S.f.q.trim();
  const t = esc(text);
  if (!q) return t;
  const re = new RegExp(
    '(' +
      q
        .replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;') +
      ')',
    'gi',
  );
  return t.replace(re, '<mark>$1</mark>');
}

// --- filtering ---
function timeCutoff() {
  const t = nowT();
  if (S.f.time === '15m') return t - 15 * 60e3;
  if (S.f.time === '1h') return t - 3600e3;
  if (S.f.time === 'today') {
    const d = new Date(t);
    d.setHours(0, 0, 0, 0);
    return d.getTime();
  }
  return 0;
}
// session-level filters (do not depend on the agent)
function sessionBase(s) {
  if (!S.f.showOld && isOld(s)) return false;
  if (S.f.project && s.project !== S.f.project) return false;
  if (s.lastAt < timeCutoff()) return false;
  return true;
}
const agentFiltersOn = () => S.f.status.length || S.f.kind !== 'all' || S.f.agentName || S.f.tool || S.f.errors || S.f.q.trim();
function agentMatch(s, a, ignoreStatus) {
  if (!ignoreStatus && S.f.status.length && !S.f.status.some(st => (st === 'loop' ? activeLoop(a) : a.status === st))) return false;
  if (S.f.kind === 'main' && a.parent) return false;
  if (S.f.kind === 'sub' && !a.parent) return false;
  if (S.f.agentName && a.name !== S.f.agentName) return false;
  if (S.f.tool && a.tool !== S.f.tool && !a.history.some(h => h.tool === S.f.tool)) return false;
  if (S.f.errors && !hasErr(a)) return false;
  const q = S.f.q.trim().toLowerCase();
  if (q) {
    const sessHit = [s.title, s.cwd, s.projectName, s.id].some(x =>
      String(x || '')
        .toLowerCase()
        .includes(q),
    );
    const agHit = [a.name, a.tool, a.detail, a.waitMsg, ...a.history.map(h => h.tool + ' ' + h.detail)].some(x =>
      String(x || '')
        .toLowerCase()
        .includes(q),
    );
    if (!sessHit && !agHit) return false;
  }
  return true;
}
const sessionShown = s => sessionBase(s) && (!agentFiltersOn() || s.agents.some(a => agentMatch(s, a)));

function rank(s) {
  if (count(s, 'waiting')) return 0;
  if (hasLoop(s)) return 1;
  if (count(s, 'stuck')) return 2;
  if (count(s, 'working')) return 3;
  if (!isOld(s)) return 4;
  return 5;
}
const toolsOf = s => s.agents.reduce((n, a) => n + a.toolCount, 0);
const SORTS = {
  prio: (a, b) => rank(a) - rank(b) || b.lastAt - a.lastAt,
  recent: (a, b) => b.lastAt - a.lastAt,
  oldest: (a, b) => a.startedAt - b.startedAt,
  tools: (a, b) => toolsOf(b) - toolsOf(a),
  project: (a, b) => a.projectName.localeCompare(b.projectName) || b.lastAt - a.lastAt,
};

// --- render ---
function setOptions(sel, values, allLabel, current) {
  const key = values.join('\u0001');
  if (sel.dataset.key !== key) {
    sel.innerHTML = `<option value="">${allLabel}</option>` + values.map(v => `<option value="${esc(v)}">${esc(v)}</option>`).join('');
    sel.dataset.key = key;
  }
  sel.value = values.includes(current) ? current : '';
}
function syncControls() {
  if (document.activeElement !== $('q')) $('q').value = S.f.q;
  document
    .querySelectorAll('.seg')
    .forEach(g => g.querySelectorAll('button').forEach(b => b.classList.toggle('on', S.f[g.dataset.k] === b.dataset.v)));
  $('errors').checked = S.f.errors;
  $('sort').value = S.f.sort;
  $('showOld').checked = S.f.showOld;
  $('sound').checked = S.sound;
  const n =
    (S.f.status.length ? 1 : 0) +
    (S.f.q.trim() ? 1 : 0) +
    (S.f.time !== 'all') +
    (S.f.kind !== 'all') +
    !!S.f.agentName +
    !!S.f.tool +
    S.f.errors +
    !!S.f.project;
  $('ftoggle').textContent = n ? `${tr('filters')} (${n})` : tr('filters');
  $('reset').style.visibility = n ? 'visible' : 'hidden';
}

function render() {
  const d = S.data;
  if (!d) return;
  syncControls();
  const base = d.sessions.filter(sessionBase);

  // status counters (multi-select) — count the agents that pass the other filters
  const tot = Object.fromEntries(CHIPS.map(k => [k, 0]));
  for (const s of base)
    for (const a of s.agents)
      if (agentMatch(s, a, true)) {
        if (tot[a.status] !== undefined) tot[a.status]++;
        if (activeLoop(a)) tot.loop++;
      }
  const waitingAll = d.sessions.filter(s => !isOld(s)).reduce((n, s) => n + count(s, 'waiting'), 0);
  if (S.sound && waitingAll > S.prevWaiting) beep();
  S.prevWaiting = waitingAll;
  document.title = (waitingAll ? `(${waitingAll}) ${tr('waiting')} · ` : '') + 'Smackr';

  const anySel = S.f.status.length > 0;
  $('stats').innerHTML = CHIPS.map(k => {
    const sel = S.f.status.includes(k);
    return `<div class="stat ${sel ? 'sel' : ''} ${anySel && !sel ? 'off' : ''}" style="--c:${STC[k]}" data-status="${k}" title="${tr('Click: toggle filter')}"><span class="dot"></span><span class="n">${tot[k]}</span> ${ST[k]}</div>`;
  }).join('');

  // selects: agent types and tools
  const names = new Set(),
    tools = new Set();
  for (const s of base)
    for (const a of s.agents) {
      names.add(a.name);
      if (a.tool) tools.add(a.tool);
      a.history.forEach(h => tools.add(h.tool));
    }
  setOptions($('agentName'), [...names].sort(), tr('all agent types'), S.f.agentName);
  setOptions($('tool'), [...tools].sort(), tr('all tools'), S.f.tool);

  // projects
  const projSrc = d.sessions.filter(s => (S.f.showOld || !isOld(s)) && s.lastAt >= timeCutoff());
  const projs = new Map();
  for (const s of projSrc) {
    const p = projs.get(s.project) || { name: s.projectName, w: 0, q: 0, l: 0, n: 0 };
    p.n++;
    p.w += count(s, 'working');
    p.q += count(s, 'waiting');
    if (hasLoop(s)) p.l++;
    projs.set(s.project, p);
  }
  let side = `<div class="proj ${!S.f.project ? 'sel' : ''}" data-project=""><span class="nm">${tr('All projects')}</span><span class="pill" style="color:var(--mute)">${projSrc.length}</span></div>`;
  for (const [k, p] of [...projs].sort((a, b) => b[1].q - a[1].q || b[1].w - a[1].w || a[1].name.localeCompare(b[1].name))) {
    side +=
      `<div class="proj ${S.f.project === k ? 'sel' : ''}" data-project="${esc(k)}" title="${esc(k)}"><span class="nm">${esc(p.name)}</span>` +
      (p.q ? `<span class="pill q">${p.q}</span>` : '') +
      (p.l ? `<span class="pill l">↻${p.l}</span>` : '') +
      (p.w ? `<span class="pill w">${p.w}</span>` : '') +
      `</div>`;
  }
  $('projects').innerHTML = side;

  // sessions
  const shown = d.sessions.filter(sessionShown).sort(SORTS[S.f.sort] || SORTS.prio);
  const agentsShown = shown.reduce((n, s) => n + (agentFiltersOn() ? s.agents.filter(a => agentMatch(s, a)).length : s.agents.length), 0);
  $('info').textContent = `${tr('{n} sessions', { n: shown.length })} · ${tr('{n} agents', { n: agentsShown })}`;
  if (!shown.length) {
    $('main').innerHTML = d.sessions.length
      ? `<div class="empty">${tr('Nothing matches these filters.')}<br><br><button class="reset" data-act="reset-filters">${tr('reset filters')}</button></div>`
      : `<div class="diag">${diagHTML(true)}</div>`;
    if (!d.sessions.length) ensureInfo();
    return;
  }
  let html = '';
  if (S.f.sort === 'prio' || S.f.sort === 'project') {
    const groups = new Map();
    for (const s of shown) {
      if (!groups.has(s.project)) groups.set(s.project, []);
      groups.get(s.project).push(s);
    }
    for (const [proj, list] of groups) {
      html += `<section class="pgroup"><div class="phead"><h2>${esc(list[0].projectName)}</h2><span class="path">${esc(proj)}</span></div>`;
      for (const s of list) html += renderSession(s, false);
      html += `</section>`;
    }
  } else {
    html = `<section class="pgroup">` + shown.map(s => renderSession(s, true)).join('') + `</section>`;
  }
  $('main').innerHTML = html;
}

function renderSession(s, showProject) {
  const cls = count(s, 'waiting') ? 'attn' : hasLoop(s) ? 'bad' : isOld(s) ? 'old' : '';
  const cwdNote = s.cwd && s.cwd !== s.project ? ` · <span class="sid">${esc(s.cwd.slice(s.project.length) || s.cwd)}</span>` : '';
  const proj = showProject ? `<span class="pill" style="background:var(--bg);color:var(--mute)">${esc(s.projectName)}</span>` : '';
  let h =
    `<div class="sess ${cls}"><div class="shead">${proj}<span class="title">${hl(s.title || tr('no prompt'))}</span>${cwdNote}` +
    `<span class="sid">${esc(s.id.slice(0, 8))}</span><span class="ago">${s.ended ? tr('closed') + ' · ' : ''}${ago(s.lastAt)}</span></div>`;
  const byParent = new Map();
  for (const a of s.agents) {
    const k = a.parent || '';
    if (!byParent.has(k)) byParent.set(k, []);
    byParent.get(k).push(a);
  }
  const filt = agentFiltersOn();
  const walk = (pid, depth) => {
    for (const a of (byParent.get(pid) || []).sort((x, y) => x.startedAt - y.startedAt)) {
      h += renderAgent(s, a, depth, filt && !agentMatch(s, a));
      walk(a.id, depth + 1);
    }
  };
  walk('', 0);
  return h + `</div>`;
}

function renderAgent(s, a, depth, dim) {
  const key = s.id + '::' + a.id;
  const open = S.open.has(key);
  const loop = activeLoop(a)
    ? `<span class="loop" title="${esc(a.loop.tool + ': ' + a.loop.detail)}">↻ ${a.loop.kind === 'errors' ? tr('errors') : a.loop.kind === 'pingpong' ? 'ping-pong' : tr('loop')} ×${a.loop.count}</span>`
    : '';
  let h =
    `<div class="agent s-${a.status} ${depth ? 'sub' : ''} ${dim ? 'dim' : ''}" style="${depth > 1 ? `padding-left:${14 + depth * 24}px` : ''}" data-open="${esc(key)}">` +
    `<span class="dot"></span><span class="nm" title="${esc(a.id)}">${hl(a.name)}</span><span class="badge">${ST[a.status] || a.status}</span>` +
    `<span class="act" title="${esc((a.tool ? a.tool + ': ' : '') + a.detail)}">${a.tool ? `<b>${esc(a.tool)}</b>` : ''}${hl(a.detail)}</span>` +
    `<span class="meta">${loop}<span>${a.toolCount === 1 ? tr('1 tool') : tr('{n} tools', { n: a.toolCount })}</span><span>${ago(a.lastAt)}</span></span></div>`;
  if (a.waitMsg && !dim)
    h += `<div class="waitmsg"><span>⏳ ${hl(a.waitMsg)}</span><a class="reply" href="${REPLY_URL}" target="_blank" rel="noopener" title="${tr('Remote Control: answer from the Claude app or browser')}">${tr('Reply in Claude')} ↗</a></div>`;
  if (open) {
    let rows = a.history.slice().reverse();
    if (S.f.tool) rows = rows.filter(r => r.tool === S.f.tool);
    if (S.f.errors) rows = rows.filter(r => r.state === 'err');
    const seen = {};
    for (const r of a.history) {
      const k = r.tool + '|' + r.detail;
      seen[k] = (seen[k] || 0) + 1;
    }
    h +=
      `<div class="hist">` +
      (rows.length
        ? rows
            .map(r => {
              const rep = seen[r.tool + '|' + r.detail] >= 3;
              const icon =
                r.state === 'ok'
                  ? '<span class="ok">✓</span>'
                  : r.state === 'err'
                    ? '<span class="err">✗</span>'
                    : '<span class="run">…</span>';
              return `<div class="hrow ${rep ? 'rep' : ''}"><span>${clock(r.t)}</span>${icon}<span>${esc(r.tool)}</span><span class="d" title="${esc(r.detail)}">${hl(r.detail)}</span><span>${r.dur != null ? (r.dur / 1000).toFixed(1) + ' s' : ''}</span></div>`;
            })
            .join('')
        : `<div class="hrow"><span></span><span></span><span></span><span>${tr('no calls for these filters')}</span><span></span></div>`) +
      `</div>`;
  }
  return h;
}

let actx;
function beep() {
  try {
    actx = actx || new AudioContext();
    const o = actx.createOscillator(),
      g = actx.createGain();
    o.frequency.value = 880;
    g.gain.setValueAtTime(0.12, actx.currentTime);
    g.gain.exponentialRampToValueAtTime(0.001, actx.currentTime + 0.35);
    o.connect(g).connect(actx.destination);
    o.start();
    o.stop(actx.currentTime + 0.35);
  } catch {}
}

// --- interaction ---
const update = () => {
  saveF();
  render();
};
function resetF() {
  const keepOld = S.f.showOld;
  S.f = { ...DEF, showOld: keepOld };
  update();
}
document.addEventListener('click', e => {
  const st = e.target.closest('[data-status]');
  if (st) {
    const k = st.dataset.status,
      i = S.f.status.indexOf(k);
    if (e.shiftKey || e.ctrlKey || e.metaKey)
      S.f.status = i >= 0 ? [] : [k]; // shift/ctrl: only this one
    else i >= 0 ? S.f.status.splice(i, 1) : S.f.status.push(k); // click: add/remove
    return update();
  }
  const seg = e.target.closest('.seg button');
  if (seg) {
    S.f[seg.parentElement.dataset.k] = seg.dataset.v;
    return update();
  }
  const p = e.target.closest('[data-project]');
  if (p) {
    S.f.project = p.dataset.project || null;
    return update();
  }
  const o = e.target.closest('[data-open]');
  if (o) {
    const k = o.dataset.open;
    S.open.has(k) ? S.open.delete(k) : S.open.add(k);
    return render();
  }
});
let qt;
$('q').addEventListener('input', e => {
  clearTimeout(qt);
  qt = setTimeout(() => {
    S.f.q = e.target.value;
    update();
  }, 150);
});
$('q').addEventListener('keydown', e => {
  if (e.key === 'Escape') {
    e.target.value = '';
    S.f.q = '';
    update();
  }
});
$('agentName').onchange = e => {
  S.f.agentName = e.target.value;
  update();
};
$('tool').onchange = e => {
  S.f.tool = e.target.value;
  update();
};
$('errors').onchange = e => {
  S.f.errors = e.target.checked;
  update();
};
$('sort').onchange = e => {
  S.f.sort = e.target.value;
  update();
};
$('reset').onclick = resetF;
$('ftoggle').onclick = () => $('fbar').classList.toggle('show');
$('showOld').onchange = e => {
  S.f.showOld = e.target.checked;
  update();
};
$('sound').onchange = e => {
  S.sound = e.target.checked;
  try {
    localStorage.setItem('radar.sound', S.sound ? '1' : '0');
  } catch {}
  if (S.sound) beep();
};
$('clear').onclick = () => fetch('/clear', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
document.addEventListener('keydown', e => {
  if (e.key === '/' && document.activeElement !== $('q')) {
    e.preventDefault();
    $('q').focus();
  }
});

// ===== settings, diagnostics, notifications =====
S.info = null;
S.infoAt = 0;
S.notifyLocal = false;
try {
  S.notifyLocal = localStorage.getItem('radar.bnotify') === '1';
} catch {}
async function ensureInfo(force) {
  if (!force && Date.now() - S.infoAt < 4000) return;
  S.infoAt = Date.now();
  try {
    S.info = await (await fetch('/api/info')).json();
    S.wh = await (await fetch('/api/webhooks')).json();
  } catch {
    S.info = null;
  }
  if ($('modal').classList.contains('show')) renderModal();
  if (S.data && !S.data.sessions.length) render();
}
const post = async (url, body) =>
  (await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body || {}) }))
    .json()
    .catch(() => ({}));
function toast(t) {
  const el = $('toast');
  el.textContent = t;
  el.style.display = 'block';
  clearTimeout(toast.t);
  toast.t = setTimeout(() => (el.style.display = 'none'), 2600);
}
async function copy(t) {
  try {
    await navigator.clipboard.writeText(t);
    toast(tr('Copied'));
  } catch {
    prompt(tr('Copy:'), t);
  }
}
const agoMs = t => (t ? ago(t) : '');
const L = (cls, icon, html) => `<div class="line"><span class="i ${cls}">${icon}</span><span>${html}</span></div>`;

function diagHTML(asEmpty) {
  const i = S.info;
  if (!i) return asEmpty ? `<div class="empty">${tr('Loading…')}</div>` : tr('Loading…');
  let h = asEmpty ? `<h2>${tr('No sessions yet — check:')}</h2>` : '';
  h += L('g', '✓', tr('The Smackr server is running.'));
  const cc = i.claudeCode;
  if (cc && cc.ok === false)
    h += L(
      'r',
      '✗',
      esc(tr('Claude Code {version} is too old — run claude update (Smackr needs {min} or newer)', { version: cc.version, min: cc.min })),
    );
  else if (cc && cc.version) h += L('g', '✓', esc(tr('Claude Code {version}', { version: cc.version })));
  else if (cc) h += L('y', '!', esc(tr('Smackr could not check the Claude Code version (it needs {min} or newer)', { min: cc.min })));
  if (i.hooks.installed) h += L('g', '✓', tr('Hooks are written to {file}', { file: `<code class="k">${esc(i.hooks.file)}</code>` }));
  else
    h += L(
      'r',
      '✗',
      `${tr('Hooks are not written')}${i.hooks.error ? ': ' + esc(i.hooks.error) : ''}. <button class="btn pri" data-act="hooks-install">${tr('Write hooks')}</button>`,
    );
  if (!i.hookLast) {
    h += L(
      'y',
      '!',
      tr(
        '<b>Claude Code has not called a hook yet.</b><br>→ Fully close Claude Code (all terminals and VS Code), open it again and give it a task.<br>→ In Claude Code type <code class="k">/hooks</code>: do you see <code class="k">smackr.js</code>? If it says the hooks changed, confirm them.<br>→ Do you run Claude Code in <b>WSL</b>? Then run Smackr in WSL too (the settings are different there).',
      ),
    );
  } else if (!i.hookLast.ok) {
    h += L(
      'r',
      '✗',
      tr('The hook was called {ago} ago, but the event did not arrive: {err}', {
        ago: agoMs(i.hookLast.t),
        err: `<b>${esc(i.hookLast.err)}</b>`,
      }),
    );
  } else h += L('g', '✓', tr('Claude Code last called a hook {ago} ago.', { ago: agoMs(i.hookLast.t) }));
  if (i.lastEventAt) h += L('g', '✓', tr('The last event arrived {ago} ago.', { ago: agoMs(i.lastEventAt) }));
  if (i.hookErrors)
    h += `<div class="line"><span class="i r">✗</span><span>${tr('Hook errors (latest):')}</span></div><pre class="log">${esc(i.hookErrors)}</pre>`;
  h += `<div class="btns"><button class="btn" data-act="test-event">${tr('Send a test event')}</button><button class="btn" data-act="refresh">${tr('Refresh the check')}</button><a class="btn" href="/api/debug" download style="text-decoration:none">${tr('Download diagnostics')}</a></div>`;
  if (!asEmpty)
    h += `<div class="line m">${tr('Diagnostics contain only the shape of recent events (field names, tool types), without prompts, commands or paths — send them when something does not work.')}</div>`;
  return h;
}

// outgoing webhooks (changes only on the computer; the secret is never shown again)
function webhooksHTML() {
  const W = S.wh || { webhooks: [], events: [] };
  const evName = {
    waiting: tr('waiting for you'),
    done: tr('done'),
    loop: tr('loop'),
    alert: tr('API error / blocked'),
    ctx: tr('context'),
  };
  let h = `<h3>${tr('Webhooks')}</h3><div class="line m">${tr('Smackr POSTs JSON to your URL (Slack, Home Assistant, …): https only, minimal content unless “details” is on.')}</div>`;
  for (const w of W.webhooks) {
    const last = w.last ? (w.last.ok ? ' · ✓' : ' · ✗ ' + esc(w.last.error)) : '';
    h += `<div class="line">${esc(new URL(w.url).host)} — ${w.events.map(e => esc(evName[e] || e)).join(', ')}${w.project ? ' · ' + esc(w.project) : ''}${w.hasSecret ? ' · 🔑' : ''}${last}
      <button class="btn" data-act="wh-test" data-id="${esc(w.id)}">${tr('Test')}</button><button class="btn" data-act="wh-del" data-id="${esc(w.id)}">${tr('Remove')}</button></div>`;
  }
  h += `<div class="whform"><input id="whUrl" class="btn" placeholder="https://…" maxlength="2000">
    <div>${W.events.map(e => `<label class="chk"><input type="checkbox" data-whev="${e}" ${e === 'waiting' ? 'checked' : ''}> ${esc(evName[e] || e)}</label>`).join('')}</div>
    <input id="whSecret" class="btn" placeholder="${tr('Secret (optional, sent as X-Smackr-Secret)')}" maxlength="500">
    <textarea id="whTpl" class="btn" placeholder="${tr('Template (optional), e.g. {"text": "{title} — {text}"}')}" maxlength="4000"></textarea>
    <label class="chk"><input type="checkbox" id="whDetails"> ${tr('Details (prompts, commands) — they leave this computer')}</label>
    <div class="btns"><button class="btn pri" data-act="wh-add">${tr('Add webhook')}</button></div></div>`;
  return h;
}
function renderModal() {
  const i = S.info;
  let h = `<h2>${tr('Settings')} <button class="btn" data-act="close">✕</button></h2>`;
  h += `<h3>${tr('Status')}</h3>` + diagHTML(false);
  if (i) {
    h += `<h3>${tr('Phone')}</h3>`;
    if (i.tailscale.url)
      h += L(
        'g',
        '✓',
        `${tr('Via Tailscale')}: <code class="k">${esc(i.tailscale.url)}</code> <button class="btn" data-copy="${esc(i.tailscale.url)}">${tr('copy')}</button><br><span class="m">${tr('Open it on the phone (with Tailscale on) → “Install app” / “Add to Home Screen”.')}</span>`,
      );
    else
      h += L(
        'm',
        '–',
        esc(i.tailscale.note || tr('Tailscale is not set up.')) +
          ' <span class="m">' +
          tr('Once you install it and sign in, restart Smackr.') +
          '</span>',
      );

    const n = i.notify || {};
    const on = !!(n.enabled && n.topic);
    h += `<h3>${tr('Push to the phone (ntfy)')}</h3>`;
    h += `<label class="chk"><input type="checkbox" data-act="push-toggle" ${on ? 'checked' : ''}> ${tr('On')}</label>`;
    if (on) {
      h += L('m', '1', tr('Install the <b>ntfy</b> app on the phone (Google Play / App Store).'));
      h += L(
        'm',
        '2',
        `${tr('In it tap <b>+</b> → topic')}: <code class="k">${esc(n.topic)}</code> <button class="btn" data-copy="${esc(n.topic)}">${tr('copy')}</button>`,
      );
      h += L('m', '3', `<button class="btn" data-act="push-test">${tr('Send a test notification')}</button>`);
      const opt = (k, lbl) => `<label class="chk"><input type="checkbox" data-opt="${k}" ${n[k] ? 'checked' : ''}> ${lbl}</label>`;
      h +=
        opt('waiting', tr('When an agent is waiting for you')) +
        opt('loop', tr('When it gets into a loop')) +
        opt('done', tr('When it finishes a task')) +
        opt('stuck', tr('When there is no signal')) +
        opt('details', tr('Details in the notification (prompt, command) — sent via ntfy.sh'));
      h += `<label class="chk">${tr('Phone alert')}: <select data-num="delaySec" class="btn">${[
        [0, tr('immediately')],
        [30, tr('after 30 s (if I do not answer on the computer)')],
        [120, tr('after 2 min')],
      ]
        .map(([v, lbl]) => `<option value="${v}" ${Number(n.delaySec) === v ? 'selected' : ''}>${lbl}</option>`)
        .join('')}</select></label>`;
      h += `<div class="line m">${tr('“Waiting for you” arrives with the highest priority (pops up over the screen). The topic name is secret.')}</div>`;
    }
    const wk = { ctxPct: 80, quietAtPc: true, ...(i.notify || {}) };
    h += `<h3>${tr('While Claude works')}</h3>`;
    h += `<label class="chk"><input type="checkbox" data-opt="quietAtPc" ${wk.quietAtPc ? 'checked' : ''}> ${tr('Quiet the phone while I am at the computer (no “waiting”, “done” or context pushes for 2 minutes after I use Smackr here or type a prompt; loops and API errors still go out; away mode overrides)')}</label>`;
    h += `<label class="chk">${tr('Context alert at')}: <select data-num="ctxPct" class="btn">${[
      [0, tr('off')],
      [70, '70 %'],
      [80, '80 %'],
      [90, '90 %'],
    ]
      .map(([v, lbl]) => `<option value="${v}" ${Number(wk.ctxPct) === v ? 'selected' : ''}>${lbl}</option>`)
      .join('')}</select></label>`;
    if (!(i.statusline && i.statusline.installed))
      h += `<div class="line m">${tr('The context alert needs the status line (Usage and limits → Connect status line).')}</div>`;
    const dn = { desktop: true, desktopDone: false, ...(i.notify || {}) };
    h += `<h3>${tr('Pop-up notifications on the computer')}</h3>`;
    h += `<label class="chk"><input type="checkbox" data-opt="desktop" ${dn.desktop ? 'checked' : ''}> ${tr('<b>Pop up as soon as Claude needs an answer</b> (even when Smackr is not open) — with a “Reply in Claude” button')}</label>`;
    h += `<label class="chk"><input type="checkbox" data-opt="desktopDone" ${dn.desktopDone ? 'checked' : ''}> ${tr('…and when Claude finishes a task')}</label>`;
    h += `<div class="btns"><button class="btn" data-act="desktop-test">${tr('Show a test notification')}</button></div>`;
    h += `<h3>${tr('Browser notifications')}</h3>`;
    h += `<label class="chk"><input type="checkbox" data-act="bnotify" ${S.notifyLocal ? 'checked' : ''}> ${tr('Browser notification when someone is waiting or in a loop (while Smackr is open — e.g. on the phone)')}</label>`;
    h += `<label class="chk"><input type="checkbox" data-act="sound" ${S.sound ? 'checked' : ''}> ${tr('Sound')}</label>`;
    h += webhooksHTML();
    h += `<h3>${tr('Language')}</h3>`;
    h += `<label class="chk">${tr('Language on this device and in notifications')}: <select data-act="lang" class="btn">${Object.entries(
      LANGS,
    )
      .map(([k, v]) => `<option value="${k}" ${k === lang ? 'selected' : ''}>${v}</option>`)
      .join('')}</select></label>`;
    h += `<h3>${tr('Other')}</h3>`;
    h += `<label class="chk"><input type="checkbox" data-act="autostart" ${i.autostart ? 'checked' : ''}> ${tr('Start Smackr automatically when you sign in to Windows (in the background, no window)')}</label>`;
    h += `<div class="btns"><button class="btn" data-act="hooks-reinstall">${tr('Rewrite hooks')}</button><button class="btn" data-act="hooks-remove">${tr('Remove hooks')}</button></div>`;
    h += `<div class="line m">Smackr ${esc(i.version)} · ${esc(i.self)}</div>`;
  }
  $('modalCard').innerHTML = h;
}
function openModal() {
  $('modal').classList.add('show');
  renderModal();
  ensureInfo(true);
}
$('gearBtn').onclick = openModal;
if (location.hash === '#postavke') setTimeout(openModal, 300);
$('modal').addEventListener('click', e => {
  if (e.target.id === 'modal') $('modal').classList.remove('show');
});

document.addEventListener('click', async e => {
  const c = e.target.closest('[data-copy]');
  if (c) return copy(c.dataset.copy);
  const a = e.target.closest('[data-act]');
  if (!a || a.tagName === 'INPUT') return;
  const act = a.dataset.act;
  if (act === 'close') return $('modal').classList.remove('show');
  if (act === 'refresh') return ensureInfo(true);
  if (act === 'test-event') {
    await post('/api/test-event');
    S.f.showOld = true;
    saveF();
    toast(tr('Test event sent — “test-project” will show up'));
    return ensureInfo(true);
  }
  if (act === 'hooks-install' || act === 'hooks-reinstall') {
    const r = await post('/api/hooks', { action: 'install' });
    toast(r.error || tr('Hooks written — restart Claude Code'));
    return ensureInfo(true);
  }
  if (act === 'hooks-remove') {
    if (!confirm(tr('Remove the Smackr hooks from Claude Code?'))) return;
    await post('/api/hooks', { action: 'uninstall' });
    toast(tr('Hooks removed'));
    return ensureInfo(true);
  }
  if (act === 'desktop-test') {
    const r = await post('/api/desktop-test');
    toast(r.ok ? tr('A notification should pop up') : tr('Failed'));
    return;
  }
  if (act === 'wh-add' || act === 'wh-del' || act === 'wh-test') {
    const body =
      act === 'wh-add'
        ? {
            op: 'add',
            url: $('whUrl').value,
            events: [...document.querySelectorAll('[data-whev]:checked')].map(x => x.dataset.whev),
            secret: $('whSecret').value,
            template: $('whTpl').value,
            details: $('whDetails').checked,
          }
        : { op: act === 'wh-del' ? 'delete' : 'test', id: a.dataset.id };
    const r = await post('/api/webhooks', body);
    if (r.webhooks) S.wh.webhooks = r.webhooks;
    toast(
      r.error ||
        (act === 'wh-test'
          ? r.result && r.result.ok
            ? tr('Delivered')
            : tr('Not delivered: {err}', { err: (r.result && r.result.error) || '' })
          : tr('Saved')),
    );
    return renderModal();
  }
  if (act === 'push-test') {
    const r = await post('/notify/test');
    toast(r.ok ? tr('Sent — check your phone') : tr('Not sent: {err}', { err: r.error || '' }));
  }
});
document.addEventListener('change', async e => {
  const t = e.target;
  if (t.dataset.act === 'push-toggle') {
    S.info = await post('/api/notify', { enabled: t.checked });
    renderModal();
    toast(S.info.error || (t.checked ? tr('On — follow steps 1–3') : tr('Off')));
  } else if (t.dataset.act === 'autostart') {
    S.info = await post('/api/autostart', { on: t.checked });
    renderModal();
    toast(S.info.error || (t.checked ? tr('Smackr will start by itself') : tr('Autostart off')));
  } else if (t.dataset.opt) {
    S.info = await post('/api/notify', { [t.dataset.opt]: t.checked });
    renderModal();
  } else if (t.dataset.num) {
    S.info = await post('/api/notify', { [t.dataset.num]: Number(t.value) });
    renderModal();
    toast(tr('Saved'));
  } else if (t.dataset.act === 'bnotify') {
    if (t.checked && 'Notification' in window && Notification.permission !== 'granted') {
      const p = await Notification.requestPermission();
      if (p !== 'granted') {
        t.checked = false;
        toast(tr('The browser did not allow notifications'));
      }
    }
    S.notifyLocal = t.checked;
    try {
      localStorage.setItem('radar.bnotify', t.checked ? '1' : '0');
    } catch {}
  } else if (t.dataset.act === 'lang') {
    setLang(t.value);
  } else if (t.dataset.act === 'sound') {
    S.sound = t.checked;
    try {
      localStorage.setItem('radar.sound', S.sound ? '1' : '0');
    } catch {}
    if (S.sound) beep();
  }
});

// browser notifications: a new "waiting" or a new loop
S.seen = null;
function browserNotify(d) {
  const cur = new Map();
  for (const s of d.sessions) {
    if (isOld(s)) continue;
    for (const a of s.agents) {
      if (a.status === 'waiting') cur.set(s.id + '|' + a.id + '|w', [s, a]);
      if (activeLoop(a)) cur.set(s.id + '|' + a.id + '|l', [s, a]);
    }
  }
  if (S.seen && S.notifyLocal && 'Notification' in window && Notification.permission === 'granted') {
    for (const [k, [s, a]] of cur) {
      if (S.seen.has(k)) continue;
      const w = k.endsWith('|w');
      try {
        new Notification(
          w ? `⏳ ${s.projectName}: ` + tr('{name} is waiting for you', { name: a.name }) : `↻ ${s.projectName}: ` + tr('loop'),
          {
            body: w ? a.waitMsg || s.title || '' : a.loop.tool + ' ×' + a.loop.count,
            tag: k,
            icon: '/icon-192.png',
            requireInteraction: w,
          },
        );
      } catch {}
    }
  }
  S.seen = new Set(cur.keys());
}

const conn = $('conn');
const es = new EventSource('/stream');
es.onopen = () => conn.classList.add('on');
es.onerror = () => conn.classList.remove('on');
es.onmessage = e => {
  S.data = JSON.parse(e.data);
  S.skew = Date.now() - S.data.now;
  browserNotify(S.data);
  render();
};
setInterval(render, 2000);
syncControls();
if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost'))
  navigator.serviceWorker.register('/sw.js').catch(() => {});
document.addEventListener('click', e => {
  if (e.target.closest('[data-act="reset-filters"]')) resetF();
});
