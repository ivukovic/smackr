'use strict';
// Shared types (JSDoc) — only for type checking (`npm run typecheck`); no runtime code.

/**
 * An event Claude Code sends to the hook (stdin), plus markers Smackr adds before handling (radar_*).
 * @typedef {object} HookEvent
 * @property {string} hook_event_name   SessionStart, UserPromptSubmit, PreToolUse, PostToolUse, Stop, …
 * @property {string} [session_id]
 * @property {string} [cwd]
 * @property {string} [agent_id]         subagent id (if the event comes from it)
 * @property {string} [agent_type]
 * @property {string} [tool_name]
 * @property {any}    [tool_input]
 * @property {any}    [tool_response]
 * @property {string} [tool_use_id]
 * @property {string} [tool_input_hash]
 * @property {string} [prompt]
 * @property {string} [message]
 * @property {string} [notification_type]
 * @property {string} [source]
 * @property {string} [reason]
 * @property {string} [trigger]
 * @property {string} [last_assistant_message]
 * @property {boolean} [stop_hook_active]
 * @property {string} [permission_mode]  default, plan, acceptEdits, auto, dontAsk, bypassPermissions
 * @property {string} [error]            StopFailure: rate_limit, authentication_failed, server_error, …
 * @property {string} [error_details]
 * @property {string} [radar_req_id]     Smackr waits for your decision on this event
 * @property {'perm'|'ask'|'next'} [radar_kind]
 * @property {number} [radar_wait]       how many seconds the hook waits
 * @property {string} [radar_event]
 * @property {string} [radar_auto]       allowed by an "Always allow" rule (rule description)
 * @property {boolean} [radar_stopped]   stopped from Smackr (Stop button)
 * @property {string} [radar_budget]     stopped because of the budget (reason, English — sent to Claude)
 * @property {string} [radar_budget_text] the same reason in the UI language
 * @property {'nudge'|'stop'} [radar_guard] loop guard
 * @property {number} [radar_count]
 * @property {string} [radar_queued]     next task from the queue
 * @property {string} [radar_project]    project of a session launched from Smackr
 * @property {string} [radar_task_id]
 */

/** @typedef {'idle'|'working'|'waiting'|'done'|'ended'|'error'} AgentStatus  error = the turn ended with an API error (StopFailure) */

/**
 * @typedef {object} ToolCall
 * @property {number} t
 * @property {string} tool
 * @property {string} detail
 * @property {string|null} id
 * @property {'run'|'ok'|'err'} state
 * @property {number} fn                  conversation item number
 * @property {number} [dur]
 */

/**
 * @typedef {object} Loop
 * @property {'repeat'|'pingpong'|'errors'} kind
 * @property {number} count
 * @property {string} [tool]
 * @property {string} [detail]
 * @property {number} [at]
 */

/**
 * @typedef {object} Question
 * @property {string} q
 * @property {string} header
 * @property {boolean} multi
 * @property {{label: string, desc: string, preview?: string}[]} options
 */

/**
 * @typedef {object} Agent
 * @property {string} id
 * @property {string} name
 * @property {string|null} parent
 * @property {AgentStatus} status
 * @property {string|null} tool
 * @property {string} detail
 * @property {string} waitMsg
 * @property {number} startedAt
 * @property {number} lastAt
 * @property {ToolCall[]} history
 * @property {string[]} sigs
 * @property {number} errStreak
 * @property {Loop|null} loop
 * @property {number} loopHits
 * @property {number} toolCount
 * @property {number} [waitSince]
 * @property {number} [idleSince]
 * @property {boolean} [stuckPushed]
 * @property {string|null} [req]         request waiting for your decision
 * @property {'perm'|'ask'|'next'|null} [reqKind]
 * @property {Question[]|null} [ask]
 * @property {string|null} [plan]
 * @property {boolean} [risky]
 * @property {string|null} [toolUseId]
 * @property {boolean} [pendingLink]
 */

/**
 * @typedef {object} FeedItem
 * @property {number} [n]
 * @property {number} [t]
 * @property {string} kind              prompt, tool, ask, question, done, loop, sub-start, sub-done, system, decision
 * @property {string} [agent]
 * @property {string} [text]
 * @property {any} [extra]
 */

/**
 * @typedef {object} Todo
 * @property {string} id
 * @property {string} text
 * @property {string} active
 * @property {'pending'|'in_progress'|'completed'} status
 */

/**
 * @typedef {object} Session
 * @property {string} id
 * @property {string} cwd
 * @property {string} project
 * @property {string} title
 * @property {number} startedAt
 * @property {number} lastAt
 * @property {boolean} ended
 * @property {string} endedReason
 * @property {Record<string, Agent>} agents
 * @property {Record<string, string>} alias   agent_id from Claude Code → agent id in Smackr
 * @property {any[]} feed
 * @property {number} seq
 * @property {{text: string, at: number}|null} [goal]
 * @property {string} [mode]           the last permission_mode seen
 * @property {boolean} [conflict]       a conflict note was written (another live session in the same checkout)
 * @property {boolean} [ctxAlerted]     the context alert went out (until the context drops below the threshold)
 * @property {{text: string, at: number}|null} [looping]
 * @property {Todo[]} [todos]
 * @property {Record<string, {text: string, active: string}>} [pendingTasks]
 * @property {number} [haltedAt]
 * @property {number} [stopAsked]
 */

/**
 * A request waiting for your decision in Smackr.
 * @typedef {object} PendingDecision
 * @property {string} id
 * @property {'perm'|'ask'|'next'} kind
 * @property {string} event             the hook event that is waiting (PermissionRequest, PreToolUse, Stop)
 * @property {string} token             secret token for one-time links in notifications
 * @property {string} sid
 * @property {string} agent
 * @property {string} [tool]
 * @property {any} [input]
 * @property {string} [detail]
 * @property {Question[]|null} [questions]  shortened and redacted, for display
 * @property {any[]|null} [questionsRaw]    AskUserQuestion's original questions, echoed back to Claude unchanged
 * @property {number} t
 * @property {number} expires
 * @property {'pending'|'allow'|'deny'|'answer'|'reply'|'next'|'done'|'expired'} status
 * @property {Function[]} waiters
 * @property {Record<string, string|string[]>} [answers]  official answers: exact question text → exact label(s) or free text
 * @property {{h: string, v: string}[]} [answerList]      the same for the conversation: header → value
 * @property {string} [text]
 * @property {string} [message]
 * @property {string} [via]
 * @property {number} [decidedAt]
 */

/**
 * What can be sent along with a decision.
 * @typedef {object} DecideOptions
 * @property {boolean} [byTokenOnly]    only via the secret token (links in notifications)
 * @property {string} [via]             where the decision came from (for the conversation)
 * @property {{q: string, a: string}[]} [answers]  answers to Claude's questions — old shape, kept for one release
 * @property {{q: number, options?: number[], other?: string}[]} [picks]  the wizard's answers by index
 * @property {string} [text]            next task, or a free reply to Claude's question
 * @property {string} [message]         comment with a denial (goes to Claude)
 */

module.exports = {};
