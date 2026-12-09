# Spec 000 — What changed in Claude Code, and what Smackr should do about it

| | |
|---|---|
| Status | Priority 1 done in 3.3.0 (#1 via spec 001, #2–#4 implemented from this page); the rest is backlog |
| Checked against | `https://code.claude.com/docs/en/hooks` and `…/agent-sdk/user-input` on 2026-12-09 |

Smackr was built on the hook set of mid-2026. Claude Code now documents **34 hook events** and several new output fields.
This page lists what matters for Smackr, in priority order. Anything marked *verify* must be tried on a real Claude
Code before it is built.

## Priority 1 — do next

| # | Claude Code feature | What Smackr does today | What Smackr should do | Spec |
|---|---|---|---|---|
| 1 | **PreToolUse can answer AskUserQuestion** with `allow` + `updatedInput { questions, answers }` (since v2.1.85) | Answers through a deny reason (workaround) | Official answers + a question wizard like the terminal | [001](001-question-wizard.md) |
| 2 | **`StopFailure`** — the turn ended because of an API error | The agent just looks idle | Status "⚠ API error" on the agent, a feed item with the error, a notification ("Claude stopped: API error") | 002 (to write) |
| 3 | **`permission_mode`** in every hook input: `default`, `plan`, `acceptEdits`, `auto`, `dontAsk`, `bypassPermissions` | Not shown | Mode chip in the session header; `bypassPermissions` as a red "⚠ no permission checks" chip; `auto` explains why few permissions arrive | 002 (to write) |
| 4 | **`PermissionDenied`** — auto mode denied a call (`tool_name`, `tool_input`, `reason`, e.g. `[Irreversible Local Destruction]`) | Not handled | Feed item "🛑 Auto mode blocked: <tool> — <reason>", counts as an error for loop detection, notification when away. (Optional later: a ⚙ switch to answer `retry: true` automatically for chosen tools — off by default) | 002 (to write) |

## Priority 2

| # | Feature | Idea for Smackr | Notes |
|---|---|---|---|
| 5 | **`MessageDisplay`** — fires while assistant text is shown (`turn_id`, `message_id`, `index`, `final`, `delta`) | Claude's reply appears live in the conversation instead of minutes later from the transcript | *verify* frequency and cost: the hook must return immediately, send nothing back, and not slow the terminal. Behind a ⚙ switch, off by default until measured |
| 6 | **`PermissionRequest` → `updatedPermissions`** (`addRules`, `setMode`… with `destination` `session` / `localSettings` / `projectSettings` / `userSettings`) and the input's `permission_suggestions` | "⟳ Always" could also write the rule into Claude Code itself (`localSettings`), so the terminal stops asking even when Smackr is off | Keep Smackr's own safety filters (no chained commands, no risky commands) before echoing any suggestion |
| 7 | **`TaskCreated` / `TaskCompleted`** | Todo progress from these events instead of parsing `TaskCreate`/`TaskUpdate` tool calls | Keep the tool parsing as fallback for older versions |
| 8 | **`Elicitation` / `ElicitationResult`** — an MCP server asks the user for input (output: `action` accept/decline/cancel + `content`) | Answer MCP forms from the phone, like questions | *verify* the input field list (not in the docs excerpt); render only simple field types; secrets never logged |
| 9 | **`defer`** for PreToolUse (v2.1.246+, `-p` only): the turn ends with `stop_reason: "tool_deferred"`, resume later with `claude -p --resume` | For sessions **launched from Smackr**: instead of holding the hook open up to 30 min, defer and resume when the user answers — survives Smackr restarts and the PC sleeping | Only for launched (`-p`) sessions; interactive sessions ignore `defer` |

## Priority 3 — nice to have

| # | Feature | Idea |
|---|---|---|
| 10 | `SessionStart.model`, `PreModelSwitch` / `PostModelSwitch` (`from_model`, `to_model`) | Model chip that follows `/model` changes |
| 11 | `effort.level` on tool events (`low` … `max`) | Small effort badge next to the model |
| 12 | `CwdChanged`, `DirectoryAdded`, `WorktreeCreate` / `WorktreeRemove` | Keep the session's project and worktree correct when Claude changes directory or makes worktrees itself |
| 13 | `Notification` with type `permission_prompt` (after ~6 s of waiting) | Use it to avoid double notifications |
| 14 | **HTTP hooks** (the input is the POST body instead of stdin) | *investigate*: Claude Code could post straight to Smackr instead of starting `node` for every event — faster on Windows. Check timeouts and whether long-poll waiting works; keep the command hook as default |
| 15 | `PostToolBatch` | One update per parallel batch instead of many — less UI churn |

## Done in 3.3.0 — notes

- #2 `StopFailure`: agent status `error` ("⚠ API error"), feed item `kind: 'error'` with `error` + redacted
  `error_details`, state event `alert` (`apierror`) → ntfy / Web Push / desktop.
- #3 `permission_mode`: the last value seen is kept on the session (`mode`; not every event carries it); chip in the
  session header, red for `bypassPermissions`.
- #4 `PermissionDenied`: handled as a failed call (error streak) + feed item with `reason`; `alert` (`denied`) only in
  away mode. No automatic `retry` (left for later).
- Minimum version: **2.1.340** (Igor, 2026-12-09: "the latest that exists"); below it Smackr does not write hooks
  (an older Claude Code shows a dialog for unknown hook events). Version from `claude --version` at startup.

## Rules for every item

- ~~Older Claude Code versions must keep working~~ — replaced (Igor, 2026-12-09): only the current Claude Code is
  supported; `hook/claude-version.js` holds the minimum, raise it when a new item needs a newer Claude Code.
- Every new event gets a fixture-based state test and, where it changes hook output, an E2E test through the real hook.
- No new runtime dependencies; all UI text through `t()` + `hr.json`.
