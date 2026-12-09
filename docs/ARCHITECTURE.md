# Smackr — architecture

Smackr is a local Node.js server (no external dependencies) that receives events from Claude Code hooks, keeps the state
of the agents and shows it in a browser on the computer and the phone. `dist/smackr.js` is just a packed version of this
source code (`npm run build`), and `Smackr.exe` is that same file as a Node SEA.

## Data flow

```text
Claude Code ──hook──▶ hook/runner ──POST /event──▶ server/routes/hook-ingest
                                                    │
                       control/gate  ◀──────────────┤  immediately: ⏹, rules, loop guard, budget, queue, launched sessions
                                                    ▼
                                               core/state ──events──▶ notify/* (ntfy, Web Push, Windows)
                                                    │
                       server (SSE /stream) ◀───────┘──▶ browser (src/ui)
Claude Code ──statusline──▶ hook/statusline ──POST /status──▶ core/usage (limits)
~/.claude/projects/*.jsonl ─────────────────────────────────▶ core/usage (tokens, Claude's messages)
```

When Smackr needs your decision (permission, question, plan, next task), the hook stays open and long-polls
(`GET /api/decision`) until you answer in Smackr or the time runs out — then Claude carries on as if Smackr were not there.

## Modules (`src/`)

| Folder | Module | Job |
|---|---|---|
| | `main.js` | commands (`start`, `hook`, `statusline`, `uninstall`, `autostart`, `build-exe`), startup |
| | `config.js`, `log.js` | paths, port, thresholds, clock (replaceable in tests); log file with rotation |
| | `doctor.js`, `demo.js` | `smackr doctor` checks; `smackr --demo` sample sessions (throwaway folder) |
| | `i18n.js` | server-side translations: `t('English text')`, language preference in `prefs.json` |
| | `assets.js` | UI files from `src/ui` (replaced with embedded content in the build) |
| `hook/` | `runner.js` | what Claude Code runs for every event: sends the event, waits for a decision if needed, prints the answer |
| | `install.js` | writes/removes the hooks and the status line in `~/.claude/settings.json` (with backups) |
| | `claude-version.js` | `claude --version` at startup; below the minimum (current Claude Code only) the hooks are not written |
| | `statusline.js` | forwards the limits (5 h / weekly), context and model; prints your old status line |
| `core/state/` | `index.js` | entry point: `handle(event)` sends the event to the right module in `events/` |
| | `store.js` | storage (sessions, agents, conversation), listeners, basic operations |
| | `events/session.js` | session start, your prompt (`/goal`, `/loop`), Claude done, API error (`StopFailure`), compaction, end |
| | `events/tools.js` | tool start and end, loops, subagents started by the Task tool, auto mode blocks (`PermissionDenied`) |
| | `events/control.js` | permissions, Claude's questions, plans, your decisions, ⏹ and budget |
| | `events/subagents.js` | linking and finishing subagents |
| | `view.js`, `persist.js`, `debug.js` | snapshot for the UI, `state.json`, diagnostics without content |
| | `conflicts.js` | two live sessions in the same checkout (git root of `cwd`) |
| | `loops.js` | call signatures and loop detection |
| | `todos.js` | Claude's todo list (TodoWrite, TaskCreate/TaskUpdate) |
| | `project.js` | project = the git root above `cwd` |
| | `describe.js` | short description of a tool call, error detection |
| | `tool-stats.js` | tool statistics per project (14 days) |
| | `usage.js` | tokens from transcripts, limits, the forecast of when you hit the limit |
| | `git.js` | branch, changes, diff, output (read-only) |
| | `memory.js` | the session's CLAUDE.md files (read-only) |
| | `redact.js` | hiding secrets (tokens, passwords, keys) |
| `control/` | `approve.js` | requests waiting for your decision (permission, question, next task) and the output for Claude Code; questions keep Claude's original `questions` and are answered with `updatedInput` (Claude Code ≥ 2.1.85) |
| | `gate.js` | decisions made immediately on an event: ⏹, "Always allow", loop guard, budget, task queue, sessions from Smackr |
| | `rules.js` | "Always allow" rules (safe matching, no chained commands) |
| | `queue.js` | task queue per session |
| | `launch.js` | starting `claude -p` (and a worktree), resuming, killing |
| `net/` | `devices.js` | paired devices, one-time codes, keys (only the SHA-256 is stored) |
| | `qr.js` | dependency-free QR encoder |
| | `tailscale.js` | Tailscale Serve and the remembered address of the computer |
| `notify/` | `ntfy.js`, `webpush.js`, `desktop.js` | phone notifications (ntfy, Web Push) and the Windows toast |
| | `webhooks.js` | outgoing webhooks (https, minimal content, template, secret, one retry) |
| | `presence.js` | "at the computer" (Smackr in use here, or a terminal prompt) → phone pushes wait |
| `server/` | `index.js` | assembles the server: access → pairing → routes → static files; live stream |
| | `auth.js` | access levels (`local`, `device`, `net`, `unpaired`), Tailscale identity, rate limiting |
| | `router.js`, `http.js` | small router, JSON, CSP and security headers |
| | `routes/*.js` | `hook-ingest`, `sessions`, `control`, `launch`, `devices`, `settings` (including `/api/lang`) |
| `win/` | `exe.js`, `autostart.js` | building the `.exe` (Node SEA), starting at login |
| | `types.js` | shared JSDoc types: `HookEvent`, `Session`, `Agent`, `PendingDecision`… |

## UI (`src/ui/`)

Pages: `index.html` (the main app), `pregled.html` (the table with filters and settings), `pair.html` (pairing).
Styles are in `css/`, scripts in `js/` — no inline code, so the CSP allows only scripts from our own origin (`script-src 'self'`).

The main app is ES modules with explicit `import`/`export`; the page loads only `js/app.js`, which loads the rest.
The shared state `S` and helpers are in `js/core.js`. Modules per view: `nav`, `session`, `views`, `usage`, `mini`,
`render`, `events`, `dock`, `wizard`, `queue`, `devices`, `launch`, `sheets`, `push`. For poking around in the console: `window.radar`.

Claude's questions: `dock.js` opens `wizard.js` with the full questions that `GET /api/feed` returns as `asks`
(the state only carries a shortened copy). The wizard sends option **indexes** (`picks`) to `POST /api/decide`;
`control/approve.js` maps them to the exact labels and the hook prints
`allow` + `updatedInput: { questions, answers }`. HTML option previews render only in `<iframe sandbox="">`.

## Translations

- Source strings are **English**, written directly in the code and wrapped in `t('…')` (placeholders as `{name}`).
- Dictionaries are `src/ui/i18n/<lang>.json` (English → translation), shared by the server and the browser. Today: `hr.json`.
- **Browser** (`js/i18n.js`): the language is per device (`localStorage` `smackr.lang`, default `en`). The module loads the
  dictionary with a top-level `await` before any other module runs, so even module-level constants are translated.
  Static HTML uses `data-i18n`, `data-i18n-title`, `data-i18n-placeholder` and `data-i18n-html`.
- **Server** (`src/i18n.js`): the language for notifications and texts that end up in the UI feed (`prefs.json`, or
  `SMACKR_LANG`). Changing the language in ⚙ sets both.
- The service worker cannot read the dictionary; every push carries its button labels (`labels`).
- **Messages to Claude** (answers, denials, the next task, loop-guard and budget reasons) are always English.
- `test/i18n.test.js` checks that every string used in the code has a translation with the same placeholders.

## Security — where things are

- **Events and the status line** (`/event`, `/status`, `/api/decision`): only from this computer — loopback, Host `localhost`, JSON, no `Origin`.
- **Network access**: Tailscale identity (or the LAN token) **and** a paired device once pairing is required (`server/auth.js`, `net/devices.js`).
- **CSRF**: POST with a foreign `Origin` is rejected, and every POST must be `application/json`; cookies are `HttpOnly`, `SameSite=Lax`, and `Secure` over HTTPS.
- **One-time links** in notifications (`/d/<token>/allow|deny`): the token itself is the permission, valid for one request.
- **Secrets**: the hook sends neither tool output nor the transcript path; text goes through `core/redact.js` before it is shown.
- **Starting Claude**: off until you turn it on, known projects only, the task goes through stdin.

## Code quality

| Command | What it does |
|---|---|
| `npm run lint` | ESLint (`eslint.config.js`, no plugins): undefined and unused variables, `===`, `const`, no `eval`… — Node and UI |
| `npm run typecheck` | TypeScript checks the JSDoc types in `.js` files (`tsconfig.json`), without compiling |
| `npm run format` | Prettier (`.prettierrc.json`, lines up to 140 characters) |
| `npm run check` | all of the above + tests — the same as CI |

The tools are `devDependencies` only; Smackr itself still has no dependencies.

## Tests

`npm test` builds `dist/` and runs `node --test` (173 tests): unit tests for the modules and E2E through the real hook and
server (`test/control`, `guard`, `plan`, `launch` with a fake `claude`, `devices` as if through Tailscale Serve, `tailscale` with a fake CLI, `i18n`).
CI: Windows, macOS, Linux × Node 20 and 22 + the `.exe`.
