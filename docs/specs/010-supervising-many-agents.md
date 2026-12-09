# Spec 010 — Supervising many agents, workflow and tooling

| | |
|---|---|
| Status | Approved by Igor 2026-12-09 (written by Claude Code from the `docs/ROADMAP.md` rows) |
| Target versions | A2–A5, B4 → 3.4.0 · B2, C1 → 3.5.0 · A1 conditional · B1, B3, B5, C2 later |
| Depends on | 3.3.0 (current Claude Code only, `StopFailure`, permission mode) |

The ROADMAP names these items by their id (A2, B4…). This page says what each one does, how it fits what Smackr
already has, and what is still open. **Open points are marked ❓ — Igor decides them before the item is built.**

## Rules for every item

- Hook-based, zero runtime dependencies, "only me" (nothing leaves Igor's devices unless an item says so and he turns it on).
- Every user-facing string through `t()` + `hr.json`; nothing sent to Claude is translated.
- Every item: a state or E2E test (Windows/macOS/Linux), CHANGELOG entry, README section when behaviour is visible.
- New settings live in the existing files (`approve.json`, `notify.json`) and in ⚙; defaults keep today's behaviour
  unless the item says otherwise.

---

## A — Supervising many agents

### A2 — "Waiting 4 min" on every waiting agent, longest first (3.4.0)

**Today:** `Agent.waitSince` is set when an agent starts waiting (`core/state/store.js#setStatus`), but the view does
not expose it; ⏳ *Waiting for you* sorts by `lastAt`.

**Do:**
- `agentView` adds `waitSince` (only while `status === 'waiting'`).
- Everywhere a waiting agent is shown — ⏳ *Waiting for you* cards, the session list badge tooltip, the mini window,
  the dock title — show "waiting 4 min" (`< 1 min`, `n min`, `n h m min`), refreshed by the existing 5 s tick.
- ⏳ *Waiting for you* and the mini window sort by `waitSince` ascending (longest wait first).
- Colour: normal under 5 min, amber from 5 min, red from 15 min (fixed thresholds, no setting).

**Tests:** state test that `waitSince` survives `Notification` duplicates and resets on a new wait; UI smoke for the
sort order.

### A3 — Conflict warning: two working sessions on the same checkout (3.4.0)

**Today:** a session's `project` is the git root above `cwd` (`core/state/project.js`). Worktrees have their own root,
so two sessions in different worktrees of one repo already have different `project` values.

**Do:**
- Two or more **live** sessions (not ended, at least one agent `working`/`waiting` in the last 10 min) with the same
  `project` path → conflict.
- Shown as a red chip "⚠ 2 sessions in this checkout" in the session header (click → list of the other sessions) and a
  ⚠ on those sessions in the sidebar.
- One feed item per session per conflict start: "Another session is working in the same checkout: <title>".
- Notification: **none** — only in the app (decided 2026-12-09).
- Not a conflict: sessions launched by Smackr with `worktree: true` (own root), subagents of one session.

Rule: same `project` (git root) — two sessions on one checkout share the branch anyway (decided 2026-12-09).

**Tests:** state test with three sessions (two same root, one worktree root) → exactly two flagged; ended session clears it.

### A4 — Context alert (default 80 %) (3.4.0)

**Today:** the status line reports `context_window.used_percentage` per session (`core/usage.js#contextFor`); the UI
shows the `ctx` badge (amber from 70 %, red from 85 %).

**Do:**
- Setting in ⚙ "Context alert at [80] %" (`notify.json` → `ctxPct`, 50–95, `0` = off; default **80**).
- When a session's context crosses the threshold upwards: feed item "Context at 82 % — Claude will compact soon",
  and a notification (new kind `ctx`, on all channels, honouring the channel's on/off).
- At most once per session until the context drops below the threshold again (after compaction or `/clear`).
- Needs the status line connected; without it, the setting shows "needs the status line" and does nothing.

**Tests:** usage → state: 79 → 81 → 83 → 40 → 81 gives exactly two alerts; ntfy fake server receives `ctx`.

### A5 — Quiet the phone while I'm at the computer (3.4.0)

**Problem:** Smackr already delays ntfy (`delaySec`) and skips a push if the request was answered meanwhile, but Web
Push and ntfy still buzz when Igor is sitting at the computer.

**"At the computer"** = any of these in the last **2 minutes**:
1. a Smackr page **opened from this computer** (access level `local`) reports activity — the page sends
   `POST /api/presence` (local only, no body) at most every 30 s while it is visible **and** there was a key, mouse
   or touch event since the last report;
2. a `UserPromptSubmit` from an interactive session (not launched by Smackr) — Igor typed in a terminal.

**Do:**
- Setting in ⚙ "Quiet the phone while I'm at the computer" (`notify.json` → `quietAtPc`, default **on**).
- While present: ntfy and Web Push skip `waiting` / `done` / `ctx`; `loop` and `alert` (API error) still go out.
  The desktop toast is unaffected.
- When presence ends with something still waiting, the normal notification goes out then (the waiting agent is
  re-checked when presence expires).
- Away mode (`approve.away`) overrides: when away is on, the phone is never quieted.

Decided 2026-12-09: both signals, 2-minute window.

**Tests:** presence endpoint rejects non-local and `Origin` requests; with presence, a waiting event sends no ntfy
push, without it one push; away mode overrides.

### A1 — Remote Control hand-off from ＋ New session (conditional)

Instead of `claude -p`, start an interactive Claude Code session with Remote Control on, so the full chat continues in
the Claude app. **Check first:** which start command works on Windows without a visible terminal and without the
workspace-trust prompt. Not built until the check passes; findings recorded here.

---

## B — Workflow

### B4 — Resume any session (3.4.0)

**Today:** only sessions launched from Smackr can continue (`control/launch.js#resume`, `claude -p --resume`).

**Do:**
- Every session (ended or idle) gets a **Resume** menu in the header:
  1. **Copy command** — `cd "<cwd>" && claude --resume <session-id>` (PowerShell variant on Windows:
     `Set-Location "<cwd>"; claude --resume <session-id>`), copied to the clipboard. Works for any session, no setting.
  2. **Resume here** — runs it as a launched session (`claude -p --resume <id>`, task via stdin, the same modes as
     ＋ New session). Only when launching is on, the `cwd` still exists and belongs to a known project (same rules as
     ＋ New session). The session id is validated as a UUID; nothing from the request reaches a command line.
- `launch.resume` is generalised: a non-launched session is registered as a run on first resume.

Decided 2026-12-09: keep both. "Resume here" makes the session a `-p` session from then on (no `AskUserQuestion`,
see spec 001 §2) — the menu says so.

**Tests:** copy text per platform; resume of a non-launched session with the fake `claude` gets `--resume <id>` and
the task on stdin; an invalid id or unknown folder → 400.

### B2 — Outgoing webhooks (3.5.0)

One generic way to reach Slack, Home Assistant or anything else.
- ⚙ list of webhooks: URL (**https only**, except `http://localhost`/`127.0.0.1`), events (`waiting`, `done`, `loop`,
  `alert`, `ctx`), project filter, optional secret header.
- Body: a fixed JSON (`event`, `project`, `session`, `agent`, `title`, `text`, `at`) or a template with `{placeholders}`
  (no code execution). **Minimal content by default** — no prompts, commands or code unless "details" is on.
- 5 s timeout, no redirects, at most one retry; failures in the log and ⚙. Secrets stored 0600, never logged.
- Tests against a fake HTTPS-less local server (allowed localhost) and URL validation.

### B1 — Daily brief (later)

"What happened since yesterday": sessions, finished tasks, errors, time waiting for you, tokens. Waits for enough
history from daily use.

### B3 — Finish a worktree session (later)

For sessions launched with a worktree: review the diff → push the branch and open a PR (via `git`/`gh` the user has)
→ remove the worktree. Waits until Igor launches into worktrees regularly.

### B5 — Smackr as a read-only MCP server (later)

An MCP endpoint so one agent can read the others' status (no control). Waits for a real case.

---

## C — Tooling

### C1 — `smackr doctor` and `smackr --demo` (3.5.0)

- `smackr doctor`: prints every check the ⚙ diagnostics show (Claude Code version, hooks, status line, last hook call
  and error, port, Tailscale, notifications, autostart, data folder permissions) with ✓/!/✗ and a fix hint; exit
  code 1 if any ✗. No network calls except to `127.0.0.1`.
- `smackr --demo`: starts Smackr on a separate data folder and port with a scripted set of sessions (questions,
  a plan, a loop, an API error, a conflict) — never writes hooks, never touches `~/.claude`. Used for screenshots
  (replaces the ad-hoc screenshot scripts) and for trying the UI safely.

### C2 — Scheduled tasks (later)

Run a task in a known project at a set time as a launched session. Waits until launching is used regularly.

---

## Acceptance (3.4.0)

- [x] A2, A3, A4, A5, B4 built with their tests (3.4.0); B2, C1 in 3.5.0. Webhooks: added/removed only on the
      computer; the session title (= first prompt) is left out unless "details" is on.
- [x] `npm run check` passes; CHANGELOG 3.4.0, README, `docs/ARCHITECTURE.md` updated.
- [x] Playwright smoke on desktop and phone, English and Croatian.
