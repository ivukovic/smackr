'use strict';
// Decisions Smackr makes IMMEDIATELY when the hook reports an event (before the event is handled):
//   ⏹ stop · "Always allow" rules · loop guard and budget · task queue · sessions launched from Smackr
// Returns { out } (the hook prints it for Claude), { wait, secs } (the hook waits for your decision) or null (nothing).
// The event gets radar_* markers so the state (core/state) shows it correctly.
const C = require('../config');
const state = require('../core/state');
const usage = require('../core/usage');
const approve = require('./approve');
const rules = require('./rules');
const queue = require('./queue');
const launch = require('./launch');
const { t } = require('../i18n');

const stopFlags = new Map(); // session -> time when ⏹ was requested
const budgetBumps = new Map(); // session -> how many times the budget already stopped it (the next threshold is a multiple)
let fiveStoppedFor = 0; // reset time of the 5-hour window we already stopped for

// session launched from Smackr: which tools need your approval (reading and planning don't)
const SAFE = new Set([
  'Read',
  'Grep',
  'Glob',
  'LS',
  'NotebookRead',
  'TodoWrite',
  'TaskCreate',
  'TaskUpdate',
  'TaskList',
  'TaskGet',
  'TaskOutput',
  'WebSearch',
  'Task',
  'Agent',
  'BashOutput',
  'ListMcpResourcesTool',
  'ReadMcpResourceTool',
]);
const EDITS = new Set(['Edit', 'Write', 'MultiEdit', 'NotebookEdit']);
const TOOL_EVENTS = new Set(['PreToolUse', 'PostToolUse', 'PostToolUseFailure']);
const allowPre = reason =>
  JSON.stringify({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'allow', permissionDecisionReason: reason } });

function requestStop(sid) {
  stopFlags.set(sid, C.clock.now());
}

// protection: budget (5-hour limit, session tokens) and loop guard
function guard(b) {
  const cfg = approve.cfg(),
    sid = String(b.session_id || '');
  if (b.tool_name === 'AskUserQuestion') return null;
  if (cfg.budgetFivePct) {
    const f = usage.fiveNow();
    if (f && f.pct >= cfg.budgetFivePct && f.resetsAt !== fiveStoppedFor) {
      fiveStoppedFor = f.resetsAt;
      const v = { pct: Math.round(f.pct), max: cfg.budgetFivePct };
      b.radar_budget = `the 5-hour limit is at ${v.pct}% (threshold ${v.max}%) — stopped so it is not used up`;
      b.radar_budget_text = t('the 5-hour limit is at {pct}% (threshold {max}%) — stopped so it is not used up', v);
      return approve.stopOutput('PreToolUse', b.radar_budget);
    }
  }
  if (cfg.budgetTokens) {
    const n = usage.sessionTokens(sid),
      k = (budgetBumps.get(sid) || 0) + 1;
    if (n >= cfg.budgetTokens * k) {
      budgetBumps.set(sid, k);
      const v = { used: (n / 1e6).toFixed(1), max: (cfg.budgetTokens / 1e6).toFixed(1) };
      b.radar_budget = `the session used ${v.used} M tokens (budget ${v.max} M) — stopped; continue with a new prompt for another budget`;
      b.radar_budget_text = t(
        'the session used {used} M tokens (budget {max} M) — stopped; continue with a new prompt for another budget',
        v,
      );
      return approve.stopOutput('PreToolUse', b.radar_budget);
    }
  }
  if (cfg.loopGuard) {
    const l = state.peekLoop(b);
    if (l && l.count >= C.LOOP_REPEAT + 3) {
      b.radar_guard = 'stop';
      return approve.stopOutput('PreToolUse', 'Claude keeps repeating itself (' + b.tool_name + ' ×' + l.count + ') even after a warning');
    }
    if (l && l.count >= C.LOOP_REPEAT) {
      b.radar_guard = 'nudge';
      b.radar_count = l.count;
      return approve.nudgeOutput(l.count);
    }
  }
  return null;
}

// session launched from Smackr: there is no terminal, so Smackr asks you
function launched(b) {
  const run = launch.get(String(b.session_id || ''));
  if (!run) return null;
  b.radar_project = run.project;
  if (b.radar_req_id) return null; // the hook is already waiting (answering is on)
  const ac = approve.cfg(),
    ev = b.hook_event_name,
    tool = String(b.tool_name || '');
  const ask = (kind, secs) => {
    b.radar_req_id = approve.newId();
    b.radar_kind = kind;
    b.radar_wait = secs;
    if (kind === 'perm') b.radar_event = 'PreToolUse';
    return { wait: b.radar_req_id, secs };
  };
  if (ev === 'Stop') return state.recentlyHalted(b.session_id) ? null : ask('next', Math.max(300, ac.awaySec));
  if (ev !== 'PreToolUse') return null;
  if (tool === 'AskUserQuestion') return ask('ask', Math.max(600, ac.waitSec));
  if (SAFE.has(tool)) return null;
  if (run.mode === 'edits' && EDITS.has(tool)) return null;
  if (run.mode === 'plan' && tool !== 'ExitPlanMode') return null; // plan mode itself does not allow changes
  const r = rules.match(tool, b.tool_input, run.project);
  if (r) {
    b.radar_auto = r.tool + (r.pattern === '*' ? '' : ' ' + r.pattern);
    return { out: allowPre('Allowed by a Smackr rule.') };
  }
  return ask('perm', Math.max(600, ac.waitSec));
}

function directive(b) {
  const ev = b.hook_event_name,
    sid = String(b.session_id || '');
  let out = null;
  if (ev === 'PermissionRequest') {
    const r = rules.match(String(b.tool_name || ''), b.tool_input, state.projectRoot(b.cwd));
    if (r) {
      b.radar_auto = r.tool + (r.pattern === '*' ? '' : ' ' + r.pattern);
      out = JSON.stringify({ hookSpecificOutput: { hookEventName: 'PermissionRequest', decision: { behavior: 'allow' } } });
    }
  }
  if (TOOL_EVENTS.has(ev) && stopFlags.has(sid)) {
    stopFlags.delete(sid);
    b.radar_stopped = true;
    out = approve.stopOutput(ev === 'PreToolUse' ? 'PreToolUse' : 'PostToolUse');
  }
  if (!out && ev === 'PreToolUse') out = guard(b);
  // task queue: Claude is done → next task right away (unless it was just stopped)
  if (!out && ev === 'Stop' && !state.recentlyHalted(sid)) {
    const it = queue.shift(sid);
    if (it) {
      out = approve.nextOutput(it.text);
      b.radar_queued = it.text;
      delete b.radar_req_id;
      delete b.radar_kind;
    }
  }
  if (ev === 'UserPromptSubmit' || ev === 'SessionEnd') stopFlags.delete(sid);
  if (out) return { out };
  return launch.isLaunched(sid) ? launched(b) : null;
}

module.exports = { directive, requestStop, SAFE };
