'use strict';
// Tool calls: start (PreToolUse), end (PostToolUse / failure), loops, subagents started by the Task tool.
const C = require('../../../config');
const { short, redact } = require('../../redact');
const { summarize, isError } = require('../../describe');
const { sig, detectLoop } = require('../../loops');
const { trackTodos, taskCreated } = require('../../todos');
const stats = require('../../tool-stats');
const rules = require('../../../control/rules');
const approve = require('../../../control/approve');
const { t } = require('../../../i18n');
const { store, now, emit, newAgent, resolveAgent, setStatus, feed, feedItem } = require('../store');
const control = require('./control');

/** @typedef {import('../../../types').Session} Session */
/** @typedef {import('../../../types').Agent} Agent */
/** @typedef {import('../../../types').HookEvent} HookEvent */

const SUBAGENT_TOOLS = new Set(['Task', 'Agent']);

/** remember the call signature (for loop detection) */
function remember(a, signature) {
  a.sigs.push(signature);
  if (a.sigs.length > C.LOOP_WINDOW) a.sigs.shift();
}

/** record a loop; report it only when it is new */
function setLoop(s, a, loop, tool, detail, msg) {
  const ts = now();
  const fresh = !a.loop || ts - a.loop.at > C.LOOP_TTL;
  a.loop = { ...loop, tool, detail, at: ts };
  a.loopHits++;
  if (fresh) {
    feed(s, { kind: 'loop', agent: a.id, text: msg });
    emit('loop', s, a, msg);
  }
}

/** the call in the agent's history that matches a tool result */
function findCall(a, p) {
  for (let i = a.history.length - 1; i >= 0; i--) {
    const h = a.history[i];
    if (p.tool_use_id ? h.id === p.tool_use_id : h.state === 'run' && h.tool === p.tool_name) return h;
  }
  return null;
}

/** Smackr already decided about this call (gate) — returns true if that fully handled the event */
function radarDecision(s, a, p, tool, ts) {
  if (p.radar_budget) {
    feed(s, { kind: 'loop', agent: a.id, text: '💸 ' + (p.radar_budget_text || p.radar_budget) });
    control.halted(s, a, true);
    emit('loop', s, a, p.radar_budget_text || p.radar_budget);
    return true;
  }
  if (p.radar_guard === 'stop') {
    feed(s, { kind: 'loop', agent: a.id, text: t('🛡 Loop guard: Claude keeps repeating itself — stopped') });
    control.halted(s, a, true);
    emit('loop', s, a, t('the loop guard stopped the work'));
    return true;
  }
  if (p.radar_stopped) {
    control.halted(s, a);
    return true;
  }
  if (p.radar_guard === 'nudge') {
    // call blocked, Claude got a warning
    remember(a, sig(tool, p.tool_input, p.tool_input_hash));
    a.lastAt = ts;
    a.detail = t('🛡 blocked repeated {tool}', { tool });
    feed(s, {
      kind: 'loop',
      agent: a.id,
      text: t('🛡 Loop guard: blocked {tool} ×{n} — Claude was told to change approach', { tool, n: p.radar_count }),
    });
    return true;
  }
  return false;
}

/** the Task/Agent tool starts a subagent — show it right away, link it when SubagentStart arrives */
function spawnSubagent(s, a, p) {
  const tid = 'task:' + (p.tool_use_id || ++store.taskCounter);
  const input = p.tool_input || {};
  const sub = newAgent(tid, String(input.subagent_type || 'subagent'), a.id);
  sub.status = 'working';
  sub.detail = short(input.description || input.prompt, 200);
  sub.toolUseId = p.tool_use_id || null;
  sub.pendingLink = true;
  s.agents[tid] = sub;
  feed(s, { kind: 'sub-start', agent: a.id, sub: tid, text: sub.name + (sub.detail ? ': ' + sub.detail : '') });
}

const handlers = {
  /** @param {Session} s @param {HookEvent} p @param {number} ts */
  PreToolUse(s, p, ts) {
    const a = resolveAgent(s, p);
    const tool = String(p.tool_name || '?');
    if (radarDecision(s, a, p, tool, ts)) return;
    if (tool === 'AskUserQuestion') return control.askQuestion(s, a, p);
    if (p.radar_kind === 'perm') return control.permissionRequest(s, a, p); // session launched from Smackr: permission before the tool
    if (p.radar_auto)
      feed(s, { kind: 'decision', agent: 'you', behavior: 'allow', text: control.autoAllowedText(tool, p.tool_input, p.radar_auto) });
    trackTodos(s, tool, p);

    const detail = short(summarize(tool, p.tool_input), 220);
    setStatus(a, 'working');
    a.tool = tool;
    a.detail = detail;
    a.toolCount++;
    const item = feed(s, {
      kind: 'tool',
      agent: a.id,
      tool,
      text: detail,
      state: 'run',
      risky: rules.isDangerous(tool, p.tool_input) || undefined,
    });
    a.history.push({ t: ts, tool, detail, id: p.tool_use_id || null, state: 'run', fn: item.n });
    if (a.history.length > C.HISTORY) a.history.shift();
    stats.statTool(s.project, tool, 'n');

    remember(a, sig(tool, p.tool_input, p.tool_input_hash));
    const loop = detectLoop(a.sigs);
    if (loop) setLoop(s, a, loop, tool, detail, tool + ' ×' + loop.count + (detail ? ' — ' + detail : ''));
    if (SUBAGENT_TOOLS.has(tool)) spawnSubagent(s, a, p);
  },

  /** @param {Session} s @param {HookEvent} p @param {number} ts */
  PostToolUse(s, p, ts) {
    const a = resolveAgent(s, p);
    const tool = String(p.tool_name || '?');
    if (p.radar_stopped) return control.halted(s, a);
    const err = p.hook_event_name === 'PostToolUseFailure' || isError(p.tool_response);

    const h = findCall(a, p);
    if (h) {
      h.state = err ? 'err' : 'ok';
      h.dur = ts - h.t;
      const item = feedItem(s, h.fn);
      if (item) {
        item.state = h.state;
        item.dur = h.dur;
      }
    }
    stats.statTool(s.project, tool, err ? 'err' : 'ok', h ? h.dur : null);
    if (tool === 'TaskCreate' && !err) taskCreated(s, p);

    if (err) {
      a.errStreak++;
      if (a.errStreak >= C.ERROR_STREAK)
        setLoop(
          s,
          a,
          { kind: 'errors', count: a.errStreak },
          tool,
          t('consecutive errors'),
          t('{n} consecutive errors in {tool}', { n: a.errStreak, tool }),
        );
    } else a.errStreak = 0;
    setStatus(a, 'working');
    a.tool = null;
    a.detail = (err ? t('✗ error') + ': ' : '✓ ') + tool + ' — ' + t('thinking…');

    if (SUBAGENT_TOOLS.has(tool)) {
      const sub = Object.values(s.agents).find(x => x.toolUseId && x.toolUseId === p.tool_use_id && x.status !== 'done');
      if (sub) {
        setStatus(sub, 'done');
        sub.tool = null;
        sub.detail = err ? t('finished with an error') : t('done');
      }
    }
  },
};
handlers.PostToolUseFailure = handlers.PostToolUse;

/** auto mode's classifier blocked a call: the call fails (counts towards "consecutive errors") and it shows in the feed */
handlers.PermissionDenied = (s, p, ts) => {
  handlers.PostToolUse(s, { ...p, hook_event_name: 'PostToolUseFailure' }, ts);
  const a = resolveAgent(s, p);
  const tool = String(p.tool_name || '?');
  const reason = short(redact(String(p.reason || '')), 200);
  const text = t('🛑 Auto mode blocked: {what} — {reason}', { what: tool + ' ' + short(summarize(tool, p.tool_input), 120), reason });
  a.detail = t('🛑 blocked by auto mode: {tool}', { tool });
  feed(s, { kind: 'error', agent: a.id, text });
  // the phone only buzzes when you are away (at the computer you see it in the terminal)
  if (approve.cfg().away) emit('alert', s, a, 'denied', text);
};

/** would this PreToolUse be a repeat? (does not change state) — for the loop guard @param {HookEvent} p */
function peekLoop(p) {
  const s = store.sessions.get(String(p.session_id || ''));
  if (!s) return null;
  const a = s.agents[p.agent_id ? s.alias[p.agent_id] || p.agent_id : 'main'];
  if (!a) return null;
  const l = detectLoop(a.sigs.concat(sig(String(p.tool_name || '?'), p.tool_input, p.tool_input_hash)).slice(-C.LOOP_WINDOW));
  return l && l.kind === 'repeat' ? l : null;
}

module.exports = { handlers, peekLoop };
