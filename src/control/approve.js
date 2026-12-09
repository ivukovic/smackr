'use strict';
// Control from Smackr: decisions the hook is waiting for.
//   perm — permission for a tool (PermissionRequest): allow / deny
//   ask  — Claude's multiple-choice question (PreToolUse AskUserQuestion): answer
//   next — Claude is done and you are away (Stop): next (next task) / done
// If you don't answer in time, Claude behaves as if Smackr weren't there (asks in the terminal / stops normally).
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const C = require('../config');
const { t } = require('../i18n');

const FILE = () => path.join(C.DATA_DIR, 'approve.json');
const DEF = { enabled: false, waitSec: 120, away: false, awaySec: 900, loopGuard: false, budgetTokens: 0, budgetFivePct: 0 };
const pending = new Map();
const byToken = new Map();
/** @type {(p: import('../types').PendingDecision) => void} */
let onChange = () => {};

function cfg() {
  try {
    return { ...DEF, ...JSON.parse(fs.readFileSync(FILE(), 'utf8').replace(/^﻿/, '')) };
  } catch {
    return { ...DEF };
  }
}
function update(patch) {
  const c = { ...cfg() };
  if (patch.enabled !== undefined) c.enabled = !!patch.enabled;
  if (patch.away !== undefined) c.away = !!patch.away;
  if (patch.waitSec !== undefined) c.waitSec = Math.max(10, Math.min(1700, Number(patch.waitSec) || DEF.waitSec));
  if (patch.awaySec !== undefined) c.awaySec = Math.max(30, Math.min(1700, Number(patch.awaySec) || DEF.awaySec));
  if (patch.loopGuard !== undefined) c.loopGuard = !!patch.loopGuard;
  if (patch.budgetTokens !== undefined) c.budgetTokens = Math.max(0, Math.min(1e9, Math.round(Number(patch.budgetTokens) || 0)));
  if (patch.budgetFivePct !== undefined) {
    const v = Math.round(Number(patch.budgetFivePct) || 0);
    c.budgetFivePct = v > 0 ? Math.max(50, Math.min(99, v)) : 0;
  }
  fs.mkdirSync(C.DATA_DIR, { recursive: true });
  fs.writeFileSync(FILE(), JSON.stringify(c, null, 2), { mode: 0o600 });
  return c;
}
const newId = () => crypto.randomBytes(16).toString('base64url');

/**
 * A new request for your decision (the hook is already waiting for it).
 * @param {{ id: string, kind?: 'perm'|'ask'|'next', event?: string, sid: string, agent: string, tool?: string, input?: any, detail?: string, questions?: any, waitSec?: number }} o
 * @returns {import('../types').PendingDecision|null}
 */
function create({ id, kind = 'perm', event, sid, agent, tool, input, detail, questions, waitSec }) {
  if (!id) return null;
  if (pending.has(id)) return pending.get(id);
  const t = C.clock.now();
  /** @type {import('../types').PendingDecision} */
  const p = {
    id,
    kind,
    event: event || '',
    token: newId(),
    sid,
    agent,
    tool,
    input: input || null,
    detail,
    questions: questions || null,
    t,
    expires: t + (waitSec || cfg().waitSec) * 1000 + 5000,
    status: 'pending',
    waiters: [],
  };
  pending.set(id, p);
  byToken.set(p.token, p);
  setTimeout(() => expire(id), p.expires - t).unref();
  prune();
  onChange(p);
  return p;
}
function expire(id) {
  const p = pending.get(id);
  if (p && p.status === 'pending') {
    p.status = 'expired';
    flush(p);
    onChange(p);
  }
}

/**
 * Your decision. behavior: perm → allow|deny · ask → answer|deny · next → next|done
 * @param {string} idOrToken @param {string} behavior @param {import('../types').DecideOptions} [opts]
 */
function decide(idOrToken, behavior, { byTokenOnly = false, via = '', answers, text, message } = {}) {
  const p = byTokenOnly ? byToken.get(idOrToken) : pending.get(idOrToken) || byToken.get(idOrToken);
  if (!p) return { ok: false, error: t('unknown request') };
  if (p.status !== 'pending')
    return {
      ok: false,
      error: p.status === 'expired' ? t('expired — Claude asked you in the terminal') : t('already decided'),
      status: p.status,
    };
  const allowed = { perm: ['allow', 'deny'], ask: ['answer', 'deny'], next: ['next', 'done'] }[p.kind];
  if (!allowed.includes(behavior)) return { ok: false, error: 'krivi odgovor' };
  if (p.kind === 'ask' && behavior === 'answer') {
    const list = (Array.isArray(answers) ? answers : [])
      .map(a => ({ q: String(a.q || '').slice(0, 300), a: String(a.a || '').slice(0, 1000) }))
      .filter(a => a.a);
    if (!list.length) return { ok: false, error: t('no answer') };
    p.answers = list;
  }
  if (p.kind === 'perm' && behavior === 'deny' && message) p.message = String(message).trim().slice(0, 4000);
  if (p.kind === 'next' && behavior === 'next') {
    const tx = String(text || '').trim();
    if (!tx) return { ok: false, error: t('empty task') };
    p.text = tx.slice(0, 8000);
  }
  p.status = behavior;
  p.via = via;
  p.decidedAt = C.clock.now();
  flush(p);
  onChange(p);
  return { ok: true, status: p.status, p };
}
function flush(p) {
  for (const w of p.waiters.splice(0)) w(p);
}
function wait(id, ms, cb) {
  const p = pending.get(id);
  if (!p) return cb(null);
  if (p.status !== 'pending') return cb(p);
  let done = false;
  const fn = x => {
    if (done) return;
    done = true;
    clearTimeout(tm);
    cb(x);
  };
  const tm = setTimeout(() => {
    p.waiters = p.waiters.filter(w => w !== fn);
    fn(p);
  }, ms);
  p.waiters.push(fn);
}
function forAgent(sid, agent, kind) {
  for (const p of [...pending.values()].reverse())
    if (p.sid === sid && p.agent === agent && p.status === 'pending' && (!kind || p.kind === kind)) return p;
  return null;
}
function prune() {
  const t = C.clock.now();
  for (const [id, p] of pending)
    if (t - p.t > 3600e3) {
      pending.delete(id);
      byToken.delete(p.token);
    }
}

// ---------- output for Claude Code (always English: Claude reads it) ----------
function hookOutput(p) {
  if (!p) return '';
  if (p.kind === 'perm' && p.event === 'PreToolUse' && (p.status === 'allow' || p.status === 'deny')) {
    const reason =
      p.status === 'allow'
        ? 'Allowed from Smackr.'
        : p.message
          ? (p.tool === 'ExitPlanMode'
              ? 'The user sent the plan back from Smackr. Revise the plan according to this comment:\n'
              : 'Denied from Smackr. User comment:\n') + p.message
          : 'The user denied this step from Smackr.';
    return JSON.stringify({
      hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: p.status, permissionDecisionReason: reason },
    });
  }
  if (p.kind === 'perm' && (p.status === 'allow' || p.status === 'deny')) {
    const decision =
      p.status === 'allow'
        ? { behavior: 'allow' }
        : {
            behavior: 'deny',
            message: p.message
              ? (p.tool === 'ExitPlanMode'
                  ? 'The user sent the plan back from Smackr. Revise the plan according to this comment:\n'
                  : 'Denied from Smackr. User comment:\n') + p.message
              : 'Denied from Smackr.',
            interrupt: false,
          };
    return JSON.stringify({ hookSpecificOutput: { hookEventName: 'PermissionRequest', decision } });
  }
  if (p.kind === 'ask' && (p.status === 'answer' || p.status === 'deny')) {
    // the answer goes back as the tool's deny reason — documented: Claude sees the reason and continues with it
    const reason =
      p.status === 'answer'
        ? 'The user already answered this question in Smackr (do not ask again, continue with this answer):\n' +
          p.answers.map(a => (a.q ? '• ' + a.q + ' → ' : '• ') + a.a).join('\n')
        : 'The user chose not to answer this question (Smackr). Pick a reasonable approach yourself and continue.';
    return JSON.stringify({
      hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: reason },
    });
  }
  if (p.kind === 'next' && p.status === 'next') {
    // additionalContext: the conversation continues without a "hook error" label (documented for Stop)
    return JSON.stringify({
      hookSpecificOutput: { hookEventName: 'Stop', additionalContext: 'New task from the user (sent from Smackr):\n' + p.text },
    });
  }
  return '';
}
// stopping (⏹) — for PreToolUse and PostToolUse
function stopOutput(event, why) {
  const o = { continue: false, stopReason: why ? '⏹ Smackr: ' + why : '⏹ Stopped from Smackr.' };
  if (event === 'PreToolUse')
    o.hookSpecificOutput = {
      hookEventName: 'PreToolUse',
      permissionDecision: 'deny',
      permissionDecisionReason: why ? 'Smackr stopped the work: ' + why : 'The user stopped the work from Smackr.',
    };
  return JSON.stringify(o);
}
// loop guard: blocks the repeated step and tells Claude to change approach
function nudgeOutput(count) {
  return JSON.stringify({
    hookSpecificOutput: {
      hookEventName: 'PreToolUse',
      permissionDecision: 'deny',
      permissionDecisionReason: `Smackr (loop guard): this is call #${count} of the same tool with the same input. Repeating it will not give a different result. Stop, think about why it is failing and change approach (another tool, other input, or ask the user). If the repetition continues, the work will be stopped.`,
    },
  });
}
const nextOutput = text =>
  JSON.stringify({
    hookSpecificOutput: {
      hookEventName: 'Stop',
      additionalContext: 'New task from the user (from the Smackr task queue):\n' + text,
    },
  });

module.exports = {
  cfg,
  update,
  create,
  decide,
  wait,
  forAgent,
  hookOutput,
  stopOutput,
  nudgeOutput,
  nextOutput,
  newId,
  get: id => pending.get(id),
  byToken: t => byToken.get(t),
  setOnChange(fn) {
    onChange = fn;
  },
  reset() {
    pending.clear();
    byToken.clear();
  },
};
