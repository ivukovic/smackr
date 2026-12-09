// Smackr · sheets: Claude's todo list, CLAUDE.md, "Always allow" rules.
import { t, locale } from './i18n.js';
import { $, S, esc, mdPlan, post, toast } from './core.js';
export function openTodos() {
  const s = S.data && S.data.sessions.find(x => x.id === S.sel);
  if (!s || !s.todos) return;
  const ic = { completed: '✅', in_progress: '▶️', pending: '○' };
  const d = s.todos.filter(x => x.status === 'completed').length;
  sheetSmall(
    t("Claude's work plan"),
    t('{n}/{total} done', { n: d, total: s.todos.length }),
    `<div class="todos">${s.todos.map(x => `<div class="td ${x.status}"><span class="ic">${ic[x.status]}</span><span class="tx">${esc(x.status === 'in_progress' && x.active ? x.active : x.text)}</span></div>`).join('')}</div>`,
  );
}
// ---------- CLAUDE.md (read-only) ----------
let MEM = [];
export async function openMemory() {
  let r;
  try {
    r = await (await fetch('/api/memory?s=' + encodeURIComponent(S.sel))).json();
  } catch {
    r = { error: t('Smackr is not reachable') };
  }
  if (r.error) return toast(r.error);
  MEM = r.files || [];
  if (!MEM.length)
    return sheetSmall(
      'CLAUDE.md',
      '',
      `<div class="empty" style="padding:40px 24px">${t('This project has no CLAUDE.md.<br><br>Type <b>/init</b> in Claude to create one.')}</div>`,
    );
  sheetSmall(
    'CLAUDE.md',
    MEM.length === 1 ? t('1 file') : t('{n} files', { n: MEM.length }),
    `<div class="mtabs">${MEM.map((f, i) => `<button class="opt ${i ? '' : 'on'}" data-mtab="${i}">${esc(f.label)}</button>`).join('')}</div><div class="mfile" id="mfile"></div>`,
  );
  showMem(0);
}
export function showMem(i) {
  const f = MEM[i];
  if (!f) return;
  document.querySelectorAll('[data-mtab]').forEach(b => b.classList.toggle('on', Number(b.dataset.mtab) === i));
  $('mfile').innerHTML =
    `<div class="mp">${esc(f.path)} · ${(f.size / 1024).toFixed(1)} KB · ${new Date(f.mtime).toLocaleString(locale())}</div><div class="planmd">${mdPlan(f.text)}${f.cut ? '\n\n… (' + t('truncated') + ')' : ''}</div>`;
}

// ---------- "Always allow" rules ----------
export function sheetSmall(title, sub, html) {
  $('sheetTtl').textContent = title;
  $('sheetSub').textContent = sub || '';
  $('sheetBody').innerHTML = html;
  $('sheet').classList.add('show', 'small');
}
export async function openRule(req) {
  let g;
  try {
    g = await (await fetch('/api/rules/suggest?req=' + encodeURIComponent(req))).json();
  } catch {
    g = { error: t('Smackr is not reachable') };
  }
  if (g.error) return toast(g.error);
  S.ruleReq = { req, project: g.project };
  const bash = g.tool === 'Bash' || g.tool === 'PowerShell';
  sheetSmall(
    t('Always allow'),
    g.tool,
    `<div class="rform">
    ${g.danger ? '<div class="warn">' + t('⚠ This command is risky — no permanent rule can be saved for it. Decide manually.') + '</div>' : ''}
    <label>${t('Tool')}<input id="rTool" value="${esc(g.tool)}" readonly></label>
    <label>${bash ? t('Commands starting with') : g.tool === 'WebFetch' ? t('Domain') : /Edit|Write/.test(g.tool) ? t('Files in folder') : t('Pattern (* = all)')}<input id="rPat" value="${esc(g.pattern)}" spellcheck="false" autocomplete="off"></label>
    <div class="sc"><button class="opt on" data-scope="project">${t('only')} # ${esc(g.projectName || t('this project'))}</button><button class="opt" data-scope="all">${t('all projects')}</button></div>
    <div class="note">${bash ? t('Commands with chaining or redirection (&&, |, ;, >, $(…)) never pass a rule — they always ask you.') : t('The rule applies even when answering from Smackr is off.')}</div>
    <div class="dock show" style="position:static;margin:0;padding:0;border:0;background:none;box-shadow:none"><div class="row"><button class="abtn ghost" data-act="sheet-close">${t('Cancel')}</button><button class="abtn send" data-act="rule-save" ${g.danger ? 'disabled' : ''}>${t('Save and allow')}</button></div></div></div>`,
  );
  S.ruleScope = 'project';
}
export async function saveRule() {
  const r = await post('/api/rules', {
    tool: $('rTool').value,
    pattern: $('rPat').value,
    project: S.ruleScope === 'project' ? S.ruleReq.project : null,
    allowReq: S.ruleReq.req,
  });
  if (!r.ok) return toast(r.error || t('Failed'));
  S.rules = r.rules;
  closeSheet();
  toast(t('✓ Allowed and remembered'));
}
export async function openRules() {
  try {
    S.rules = (await (await fetch('/api/rules')).json()).rules;
  } catch {}
  const list = S.rules || [];
  const pn = p =>
    p
      ? '# ' +
        p
          .replace(/[\\/]+$/, '')
          .split(/[\\/]/)
          .pop()
      : t('all projects');
  sheetSmall(
    t('“Always allow” rules'),
    list.length ? list.length + '' : '',
    list.length
      ? `<div class="rules">${list.map(r => `<div class="rl"><b>${esc(r.tool)}</b><code>${esc(r.pattern)}</code><span class="m">${esc(pn(r.project))} · ${r.hits || 0}×</span><button class="ib" data-rdel="${esc(r.id)}" title="${t('Delete')}">✕</button></div>`).join('')}</div>`
      : `<div class="empty" style="padding:40px 24px">${t('No rules yet.<br><br>When Claude asks for permission, tap <b>⟳ Always</b> and Smackr will approve such requests by itself from then on.')}</div>`,
  );
}
export function closeSheet() {
  $('sheet').classList.remove('show', 'small');
}
document.addEventListener('click', e => {
  const sc = e.target.closest('[data-scope]');
  if (sc) {
    S.ruleScope = sc.dataset.scope;
    document.querySelectorAll('[data-scope]').forEach(b => b.classList.toggle('on', b === sc));
  }
  if (e.target.closest('[data-act="sheet-close"]')) closeSheet();
});
