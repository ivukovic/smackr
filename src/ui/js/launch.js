// Smackr · ＋ new Claude session from Smackr.
import { t } from './i18n.js';
import { $, S, esc, post, toast } from './core.js';
import { select } from './render.js';
import { closeSheet, sheetSmall } from './sheets.js';
export function openLaunch() {
  const L = (S.info && S.info.launch) || {};
  if (!L.enabled)
    return sheetSmall(
      t('New Claude session'),
      '',
      `<div class="rform"><div class="note" style="font-size:14px;color:var(--txt)">${t('Smackr can start Claude on your computer, in a project it already knows — even from your phone.')}</div>
    <div class="note">${t('• the task goes to Claude via stdin, never as a command<br>• reading is free; edits, commands and web access need your approval in Smackr (or an “Always allow” rule)<br>• you can run it in a separate git worktree so it does not touch your branch<br>• ⏹ Stop kills the process')}</div>
    ${L.claude === false ? '<div class="warn">' + t('⚠ claude was not found in PATH. Install Claude Code or set the SMACKR_CLAUDE variable.') + '</div>' : ''}
    <div class="dock show" style="position:static;margin:0;padding:0;border:0;background:none;box-shadow:none"><div class="row"><button class="abtn ghost" data-act="sheet-close">${t('Cancel')}</button><button class="abtn send" data-act="launch-toggle">${t('Enable launching')}</button></div></div></div>`,
    );
  const seen = new Map();
  for (const x of [...(S.data ? S.data.sessions : [])].sort((a, b) => b.lastAt - a.lastAt))
    if (x.project && !seen.has(x.project) && !/\.(smackr|radar)[\\/]/.test(x.project)) seen.set(x.project, x.projectName || x.project);
  const cur = S.data && S.data.sessions.find(x => x.id === S.sel);
  if (!seen.size)
    return sheetSmall(
      t('New Claude session'),
      '',
      `<div class="empty" style="padding:40px 24px">${t('Smackr does not know any project yet.<br><br>Run Claude once in a project on the computer and it will show up here.')}</div>`,
    );
  S.lmode = S.lmode || 'ask';
  const M = [
    ['ask', t('Ask me'), t('reads freely, asks for edits and commands')],
    ['edits', t('May edit'), t('files freely, asks for commands')],
    ['plan', t('Plan only'), t('investigate and propose a plan for approval')],
  ];
  sheetSmall(
    t('New Claude session'),
    '',
    `<div class="rform lform">
    <label>${t('Project')}<select id="lProj">${[...seen].map(([p, n]) => `<option value="${esc(p)}" ${cur && cur.project === p ? 'selected' : ''}>${esc(n)} — ${esc(p)}</option>`).join('')}</select></label>
    <label>${t('Task')}<textarea id="lTask" placeholder="${t('What should Claude do?')}" maxlength="20000"></textarea></label>
    <div class="modes">${M.map(([k, lbl, d]) => `<button class="opt ${S.lmode === k ? 'on' : ''}" data-lmode="${k}">${lbl}<small>${d}</small></button>`).join('')}</div>
    <label class="ck"><input type="checkbox" id="lWt"><span>${t('In a new git worktree')}<br><small style="color:var(--dim2)">${t('separate folder and branch smackr/…, your branch stays untouched')}</small></span></label>
    ${L.claude === false ? '<div class="warn">' + t('⚠ claude was not found in PATH on the computer.') + '</div>' : ''}
    <div class="dock show" style="position:static;margin:0;padding:0;border:0;background:none;box-shadow:none"><div class="row"><button class="abtn ghost" data-act="sheet-close">${t('Cancel')}</button><button class="abtn send" data-act="launch-go">${t('▶ Start Claude')}</button></div></div></div>`,
  );
  setTimeout(() => $('lTask') && $('lTask').focus(), 50);
}
export async function goLaunch() {
  const task = $('lTask').value.trim();
  if (!task) return toast(t('Enter a task'));
  const btn = document.querySelector('[data-act="launch-go"]');
  btn.disabled = true;
  btn.textContent = t('Starting…');
  const r = await post('/api/launch', { project: $('lProj').value, task, mode: S.lmode, worktree: $('lWt').checked });
  if (!r.ok) {
    btn.disabled = false;
    btn.textContent = t('▶ Start Claude');
    return toast(r.error || t('Failed'));
  }
  closeSheet();
  toast(r.branch ? t('▶ Claude is starting on branch {branch}', { branch: r.branch }) : t('▶ Claude is starting'));
  S.pendingSel = r.sid;
  const t0 = Date.now();
  const tick = () => {
    if (S.data && S.data.sessions.find(x => x.id === r.sid)) {
      select(r.sid);
      S.pendingSel = null;
    } else if (Date.now() - t0 < 30000) setTimeout(tick, 400);
  };
  tick();
}

// ---------- continue any session (B4) ----------
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** `claude --resume <id>` in the session's folder, for the computer's shell (PowerShell on Windows) */
export function resumeCommand(s, platform) {
  if (!UUID.test(s.id)) return '';
  if (platform === 'win32') return `Set-Location -LiteralPath '${String(s.cwd).replace(/'/g, "''")}'; claude --resume ${s.id}`;
  return `cd '${String(s.cwd).replace(/'/g, "'\\''")}' && claude --resume ${s.id}`;
}
export async function copyResume(s) {
  const cmd = resumeCommand(s, S.data && S.data.platform);
  if (!cmd) return toast(t('not a Claude Code session id'));
  try {
    await navigator.clipboard.writeText(cmd);
    toast(t('Copied — paste it into a terminal on the computer'));
  } catch {
    sheetSmall(
      t('Resume in a terminal'),
      '',
      `<div class="rform"><code class="k" style="user-select:all;white-space:pre-wrap">${esc(cmd)}</code></div>`,
    );
  }
}
export function openResume(s) {
  S.lmode = S.lmode || 'ask';
  const M = [
    ['ask', t('Ask me'), t('reads freely, asks for edits and commands')],
    ['edits', t('May edit'), t('files freely, asks for commands')],
    ['plan', t('Plan only'), t('investigate and propose a plan for approval')],
  ];
  S.resumeFor = s.id;
  sheetSmall(
    t('Resume here'),
    s.title || '',
    `<div class="rform lform">
    <div class="note">${t('Claude continues this session on the computer as a session launched from Smackr (claude -p). From then on it cannot ask multiple-choice questions.')}</div>
    <label>${t('Task')}<textarea id="rTask" placeholder="${t('What should Claude do next?')}" maxlength="20000"></textarea></label>
    <div class="modes">${M.map(([k, lbl, d]) => `<button class="opt ${S.lmode === k ? 'on' : ''}" data-lmode="${k}">${lbl}<small>${d}</small></button>`).join('')}</div>
    <div class="dock show" style="position:static;margin:0;padding:0;border:0;background:none;box-shadow:none"><div class="row"><button class="abtn ghost" data-act="sheet-close">${t('Cancel')}</button><button class="abtn send" data-act="resume-go">${t('▶ Resume')}</button></div></div></div>`,
  );
  setTimeout(() => $('rTask') && $('rTask').focus(), 50);
}
export async function goResume() {
  const task = $('rTask').value.trim();
  if (!task) return toast(t('Enter a task'));
  const r = await post('/api/resume', { s: S.resumeFor, task, mode: S.lmode });
  if (!r.ok) return toast(r.error || t('Failed'));
  closeSheet();
  toast(t('▶ Claude is starting'));
}
