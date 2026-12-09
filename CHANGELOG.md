# Changelog

## 3.5.0 — Hardening and tooling

- **Security review as tests** (`test/security.test.js`): OpenCode's attack classes replayed against the real server —
  cross-origin simple POSTs (`text/plain`, form, `no-cors`, `Origin: null`) to every endpoint, DNS rebinding with
  foreign `Host` names, CORS preflights, 17 MB bodies, path traversal in static paths and every path-like parameter,
  and shell characters in a launched task through Windows `claude.cmd` (arguments fixed, task byte for byte on stdin).
- Fixed what they found:
  - **every POST must be `application/json`** (415 otherwise) — before, a POST without `Origin` and with `text/plain`
    was accepted (not reachable from a browser, which always sends `Origin`, but the rule is JSON-only);
  - **a DNS-rebinding page could lock you out of your own Smackr** for 10 minutes: failed attempts from this computer
    (loopback) no longer count towards the attempt limit, which stays for LAN and Tailscale addresses;
  - `/event` answers an oversized body with 413 (was 400); two server error texts were still Croatian.
- **Outgoing webhooks** (⚙ → Webhooks): POST JSON to Slack, Home Assistant or anything for waiting / done / loop /
  API error & blocked / context. https only (http only to this computer), no credentials in the URL, project filter,
  optional secret (`X-Smackr-Secret`, stored 0600, never shown again), optional template with `{placeholders}`.
  **Minimal content by default** — no prompts, commands or session titles unless "details" is on. 5 s timeout, no
  redirects, one retry; the last result shows in ⚙. Added and removed only on the computer.
- **`smackr doctor`**: every check from the ⚙ diagnostics in the terminal (Claude Code version, hooks, status line,
  last hook call, server, Tailscale, notifications, webhooks, autostart, data folder) with a hint per problem; exit
  code 1 when something is broken.
- **`smackr --demo`**: sample sessions (a question, a plan, a loop, a conflict, an API error, an auto mode block) in a
  throwaway data folder on port 4799 — never writes hooks and touches nothing of yours. For trying the UI and screenshots.
- **Language switch in the sidebar** (next to Overview / Clear), not only in ⚙.

## 3.4.0 — Supervising many agents

- **How long each agent has waited** ("waiting 4 min") on ⏳ *Waiting for you*, in the mini window, the dock title and
  the sidebar tooltip; amber from 5 min, red from 15 min. The longest wait comes first.
- **Conflict warning:** two live sessions working in the same checkout (the same git root) get a red
  "⚠ 2 sessions in this checkout" chip (click → the other session), a ⚠ in the sidebar and one note in the conversation.
  Sessions in separate worktrees are not a conflict. In the app only — no push.
- **Context alert:** when a session's context crosses 80 % (⚙ → *While Claude works*: off/70/80/90), one note and one
  notification, again only after it drops below (compaction, `/clear`). Needs the status line.
- **Quiet the phone while you're at the computer** (on by default): for 2 minutes after you use Smackr on the
  computer or type a prompt in a terminal, ntfy and Web Push skip "waiting", "done" and context alerts. Loops and API
  errors still go out; away mode overrides; what was held back goes out when you leave, if it still matters.
  New `POST /api/presence` (computer only, no data).
- **Resume any session:** *⧉ Resume command* copies `claude --resume <id>` for the computer's shell (PowerShell on
  Windows); *▶ Resume here* continues it as a session launched from Smackr (`claude -p --resume`, task via stdin, the
  usual modes). New `POST /api/resume`; the id must be a UUID, the folder must exist, the launch limit applies.
- Spec: `docs/specs/010-supervising-many-agents.md`.

## 3.3.0 — Question wizard, answered the official way; Claude Code catch-up

- **Only the current Claude Code is supported (2.1.340 or newer).** At startup Smackr runs `claude --version`; with an
  older Claude Code it does **not** write its hooks and says "run `claude update`" (console, a red bar in the app,
  ⚙ diagnostics; the ⚙ *Write hooks* button checks again). If `claude` is not on PATH, the version is not checked.
  `--basic` (the reduced hook set for old versions) is removed.
- **API errors are visible** (`StopFailure`): the agent's status becomes "⚠ API error" (red), the conversation shows
  the error (details redacted), and a notification goes out on every channel (ntfy shows the details only with
  "details" on).
- **Permission mode chip** next to the session title: 📝 plan, ✎ accepts edits, 🤖 auto, 🔕 don't ask, and a red
  "⚠ no permission checks" for `bypassPermissions`.
- **Auto mode blocks are visible** (`PermissionDenied`): "🛑 Auto mode blocked: <tool> — <reason>" in the
  conversation; the call counts as failed (towards "consecutive errors"); a notification when you are away.
- New hook events in `settings.json`: `StopFailure`, `PermissionDenied` (an existing install is upgraded at start).
- Tests run against a fake `claude --version` (`FAKE_CLAUDE_VERSION`), never the real Claude Code.

- **Claude's questions (`AskUserQuestion`) open as a wizard**, like in the terminal, on the computer and the phone:
  one step per question (the header is the tab, ✓ when answered), options with descriptions, **Other…** for your own
  words, multi-select where Claude allows it, then a **Review** step with *Edit* and **Submit answers**.
  A single one-choice question is sent right after the tap, with a 3-second *Undo*.
- Option **previews** are shown next to the options: markdown as text, HTML only inside a sandboxed `<iframe>`
  (no scripts, no same origin, no forms).
- Keyboard: `1`–`4`, `5`/`o` (Other), `Space`, `Enter`, `←`/`→`, `Esc`. Answers in progress are kept per question in
  `sessionStorage` (switching views or reloading keeps them). If the question is answered elsewhere or expires, the
  wizard closes with a short note.
- **Claude gets a normal answer** instead of a denied tool call: the hook returns `allow` with `updatedInput`
  (`questions` unchanged + `answers` keyed by the exact question text, values the exact labels, multi-select as an
  array with your own text last). **Requires Claude Code 2.1.85 or newer**; with an older one, answer in the terminal.
- *Reply in your own words instead…* sends a free reply. Checked on Claude Code 2.1.340: `updatedInput.response` set from
  a hook is ignored ("The user did not answer the questions."), so the reply goes to Claude as the denial reason.
- API: `POST /api/decide` for questions takes `picks` (`[{ q, options: [indexes], other }]`) and validates them
  (400 with a reason); `behavior: "reply"` with `text`. The old `answers: [{ q, a }]` still works for this release.
  `GET /api/feed` returns the waiting questions in full (`asks`). Invalid decisions now answer 400, not 409.
- The conversation records one line, e.g. `Answer · Format → Summary · Sections → Introduction, FAQ` (redacted).
- The mini window shows "❓ Claude asks: …" with an **Answer** button that opens the session.
- Questions larger than 64 KB, and questions without their content (`SMACKR_MINIMAL`), are left to the terminal.
- Fixed: in the main window, Skip, plan approval, "Finish for now" and other dock buttons threw
  `Cannot access 't' before initialization` (a local variable shadowed the translator). A test now rejects any
  local `t` in a file that imports the translator.

## 3.2.0 — Tailscale setup guide
- **📱 Devices** shows a step-by-step guide until the phone can reach Smackr: install Tailscale on the computer, sign in, allow HTTPS once (with a direct link), install the app on the phone (a QR code to tailscale.com/download) and sign in **with the account Smackr shows** — then pair.
- Finished steps are ticked; on the computer Smackr re-checks Tailscale every few seconds and as soon as it is ready the guide disappears — no restart needed. "Check again" does it on demand.
- The pairing steps show which Tailscale account the phone must use, with a "No app yet?" link to the download QR.
- New API: `POST /api/tailscale/check` (computer only). `/api/devices` reports the Tailscale state and account.
- Tests use a fake `tailscale` CLI (`test/fixtures/fake-tailscale`).
- **Windows:** the state is also saved ~1 s after every change, so closing the console window or ending Smackr in Task Manager (no signal on Windows) no longer loses recent sessions.
- Tests fixed for the first real Windows run: worktree paths compared as real paths (git prints `C:/…`), temp folders removed only after child processes have exited (no `EPERM`), no colour codes from `FORCE_COLOR` in captured output.

## 3.1.0 — English by default, Croatian as an option

- **English is the default language** of the interface, notifications, CLI output and logs.
- **Croatian (Hrvatski)** is still available: ⚙ → Language. The choice applies per device (each phone or browser can have its own) and to the notifications Smackr sends. `SMACKR_LANG` sets the server language.
- Messages Smackr sends to Claude (answers, denials, the next task, loop guard and budget reasons) are always English.
- Translations: source strings are English in the code (`t('…')`), dictionaries in `src/ui/i18n/<lang>.json` shared by the server and the browser; a test checks that every string has a translation with the same placeholders.
- Push notifications carry their button labels, so the service worker shows them in the chosen language.
- All documentation, code comments, tests and GitHub templates are in English; screenshots retaken in English.
- New API: `GET/POST /api/lang`. The test event's session is now `smackr-test-event`, its folder `~/test-project`.

## 3.0.0 — Claude Radar becomes **Smackr**

- New name: **Smackr** — *smack talk with your Claude Code agents*. The name no longer contains Anthropic's brand.
- `Smackr.exe`, `smackr.js`, the `smackr` command, the `~/.smackr` data folder, `SMACKR_*` variables, the `ivukovic/smackr` repository.
- **Nothing lost on upgrade:** the old `~/.claude-radar` folder is taken over automatically (sessions, paired devices, rules, settings), old hooks and the status line (`--claude-radar`) are recognised and replaced, the old autostart is moved, and `CLAUDE_RADAR_*` variables still work (the new ones take precedence).
- The status line is refreshed even when only the program path changes.

## 2.15.0 — readable code and quality checks

- State (`core/state/`) split by event kind: `events/session`, `events/tools`, `events/control`, `events/subagents`, plus `store`, `view`, `persist`, `debug`. `handle()` is now just a dispatcher.
- The UI moved to **ES modules** with explicit `import`/`export` (instead of 15 scripts with global variables).
- **ESLint** (Node and UI), **type checking** from JSDoc (`tsc --checkJs`, 0 errors) and **Prettier** — `npm run check`, and CI has a new "lint, types, format" step.
- Shared types in `src/types.js` (`HookEvent`, `Session`, `Agent`, `PendingDecision`, `DecideOptions`).
- More readable QR block table; small fixes found by the type check (option types, regexes).

## 2.14.0 — code organised properly

- Source split by area: `core/` (state, loops, todos, usage, git), `control/` (decisions, rules, queue, launching, `gate`), `hook/`, `server/` (access, router, routes by area), `net/` (devices, QR, Tailscale), `notify/`, `win/`.
- Server: a small router with routes by area (`server/routes/*`), access in `server/auth.js`, immediate decisions for the hook in `control/gate.js`.
- UI: styles and scripts moved out of the HTML into `ui/css/*` and `ui/js/*` (15 files by view).
- **Stricter CSP**: no inline scripts — the browser runs only scripts from Radar's own origin (`script-src 'self'`).
- The build packs subfolders and resolves relative `require` paths; UI files are discovered automatically.
- New: `docs/ARCHITECTURE.md`.

## 2.13.0 — secure device connection (Tailscale + QR pairing)

- **📱 Devices**: on the computer, "＋ Pair a new device" shows a QR code and an `XXXX-XXXX` code (valid 5 min, one-time). Scan it with the phone (iPhone, Android, iPad, Mac, another computer — any browser) and the device is paired.
- From the first paired device on, Radar lets in **only paired devices** from the network — and only with a Tailscale identity. Unpaired devices see only the pairing page. The computer Radar runs on always has access.
- Device list: platform, last seen, Tailscale user, address; rename and **revoke** (loses access, open connections and web push notifications immediately).
- "Require pairing" can be turned off only on the computer; a new device can be added by the computer or an already paired device.
- Security: a 256-bit device key in an HttpOnly/Secure cookie, Radar keeps only its SHA-256 hash; guessing the code is blocked after 20 misses (by the device's real address, never the computer).
- A built-in QR encoder (no dependencies), verified by decoding.

## 2.12.0 — a new Claude session from Radar (and from the phone)

- **＋ New session** (sidebar, ＋ button on the phone): pick a known project, enter a task and a mode, and Radar runs `claude -p` on your computer.
  - **Ask me**: reading is free; edits, commands and web access need approval in Radar (or an "Always allow" rule).
  - **May edit**: files freely, asks for commands.
  - **Plan only**: Claude investigates and proposes a plan that you approve or send back with a comment.
  - Optionally in a **new git worktree** (`<project>.radar/<task>`, branch `radar/<task>`), so your branch stays untouched.
- When Claude finishes, it waits for your next task; when the process exits, "💬 Continue the conversation" resumes it (`--resume`). Multiple-choice questions and the task queue work here too.
- **⏹ Stop** kills the process (Windows: the whole process tree).
- Security: off until you turn it on; only projects Radar already knows; the task goes through stdin, never on the command line; at most 4 at a time; output is saved to `~/.claude-radar/runs-<session>.log`.

## 2.11.0 — plans, Claude's todo list, CLAUDE.md

- **📝 Plan approval**: when Claude proposes a plan in plan mode, Radar shows it readably (on the phone too). "✓ Approve plan" or "↩ Send back with comment", and the comment goes straight to Claude to revise the plan. Secrets in the plan are hidden.
- Denying any permission can carry a comment for Claude (API `message`).
- **☑ Claude's todo list** in the session header: progress (e.g. 3/7), a bar and the current step; a click opens the whole list. TodoWrite and TaskCreate/TaskUpdate are supported.
- **🧠 CLAUDE.md** viewer per session: global, project, `.claude/`, local and from the subfolder Claude works in. Read-only, secrets hidden.

## 2.10.0 — protection while you are away, and a task queue

- **⚠ Risky commands** (`rm -r…`, `git push --force`, `curl … | sh`, `DROP TABLE`, `mkfs`, `dd`…): a red card and a RISKY label in the conversation, "Waiting for you", notifications and on the phone. They get no "Always allow", and no rule approves them.
- **🛡 Loop guard**: when Claude calls the same tool with the same input a third time, Radar blocks that call and tells Claude to change approach. If it keeps repeating (6th time), Radar stops it.
- **💸 Budget**: Radar stops Claude when the 5-hour limit crosses a threshold (80/90/95%, once per window) or when a session uses a set number of tokens (each new prompt gives another budget).
- **📋 Task queue** per session: add tasks in advance, and when Claude finishes it takes the next one right away (no waiting, no away mode needed). Reorder and delete. After ⏹ or a budget stop the queue does not start. If Claude is waiting for the next task, an added task is sent right away.

## 2.9.0 — control from Radar

- **Answer Claude's questions** (AskUserQuestion) from Radar and the phone: options as buttons, multiple answers, your own answer, "Skip". Claude gets the answer and continues without asking in the terminal.
- **Away mode**: when Claude finishes, it waits for your next task from Radar (Claude's last message is shown above the field). "Finish for now" lets it stop.
- **⏹ Stop** a session with one (double) tap; Claude stops at the next step. Also cancels a waiting request.
- **⟳ Always allow**: rules per project or global (Bash command prefix, Edit/Write folder, WebFetch domain). Approves right away, no waiting. Chained and redirected commands never pass, risky ones cannot be saved, `..` in a path does not escape the folder.
- The PreToolUse and Stop hooks have a long timeout (they wait only when this is turned on; otherwise they exit at once).
- Notifications with Allow/Deny are shown only for permissions, not for questions.

## 2.8.1

- **Elegant dark theme**: almost black background, midnight purple only as an accent, muted status colours, no glow and no light lavender tones (conversations, overview, mini window, PWA).

## 2.8.0

- **Git per session**: branch, worktree, ↑↓ against the remote, number of changed files, +/− lines and commits made in the session. A click opens the **diff view** (coloured, per file, new files, secrets masked), readable on the phone too.
- **Output in Usage**: per project, commits in the last 7 days (your git identity), +/− lines and tokens per commit.
- **Tool analytics**: per project the most used tools, error rate (≥15% highlighted) and average duration over the last 7 days.
- **📌 Mini window, always on top** (Chrome/Edge: Document Picture-in-Picture): agents, questions with Allow/Deny, the 5-hour limit. Other browsers open it as a small window.
- **/goal and /loop**: 🎯 and 🔁 markers with the goal in the header and the session list.
- Git is read-only, and the path comes only from known sessions (never from a request).

## 2.7.0

- **✓ Allow / ✗ Deny from Radar**: in the conversation, in "Waiting for you", in the big bar on the phone, in the Windows notification, in the ntfy notification (via Tailscale) and in the Web Push notification. Turned on in "Waiting for you", with a waiting time (1–28 min). While Radar waits for a decision, Claude does not ask in the terminal; if you do not answer in time, it asks normally.
- **Web Push in the Radar app (PWA)**: notifications go straight to the installed app, no ntfy needed, with Allow/Deny buttons. Encryption per RFC 8291 (verified against the official test vector) and VAPID (RFC 8292), no dependencies.
- **Claude's replies in the conversation** (from local transcripts, secrets masked) and **% of context** per session (a warning before compaction), model in the header.
- One-time secret links for decisions from notifications. A decision can be made only once.

## 2.6.0

- **📊 Usage and limits** (a new view, and a tab in the bottom bar on the phone):
  - The real percentage of the 5-hour and weekly limits and the reset time, straight from Claude Code (status line `rate_limits`).
  - **A forecast of when you will hit the limit**: 5 h from the current rate (last ~45 min), the week from the average since the week started. Also shows whether you will make it to the reset, and at what %.
  - **Tokens left** in the 5-hour window (estimate: used / percentage used), rate in tokens per minute.
  - **Projects → agents**: tokens in 5 h / today / 7 days, rate, main agent and subagents, model, how many are working now.
  - A chart of the last 24 h by project.
- Status line: Radar connects by itself. If you already have your own status line, it is still shown (Radar wraps it). `uninstall` restores it.
- Usage is read locally and incrementally from `~/.claude/projects/**/*.jsonl` (including subagent transcripts), without duplicates.

## 2.5.0

- Dark purple theme in all views (conversations, overview, PWA, phone bar).

## 2.4.0

- **Slack-like look** (new start page): projects are channels (`# shop`), sessions below them, and at the top "⏳ Waiting for you" (like mentions) and "⚡ Active now".
- A conversation per session: your prompts, messages from Claude and subagents with avatars, tools (✓/✗, duration), questions with a "Reply in Claude" button, loops and "done".
- Unread (bold), badges for waiting and loops, search, mobile menu (☰).
- The table overview with filters and the settings stay at `/pregled`.
- A more modern look: glassy headers, gradients, animations for new messages, pulsing working agents, cards for questions.
- The phone as a real app: a bottom bar (Waiting · Active · Chats · Settings) with badges, a big "Reply" bar when Claude is waiting for you, file names instead of long paths, support for the notch and home indicator.

## 2.3.0

- **A notification pops up as soon as Claude needs an answer**: a real pop-up on the computer (a Windows toast with a "Reply in Claude" button that stays until you close it; macOS and Linux too), even when Radar is not open in a browser.
- Phone push is **immediate** by default, with the highest priority. A delay (30 s / 2 min) can be chosen in ⚙.
- The browser notification for "waiting for you" stays until you close it.

## 2.2.0

- A **"Reply in Claude"** button next to every waiting agent, in Radar and in the push notification. It opens the Claude app / claude.ai/code, where you answer questions and grant permissions via Remote Control.

## 2.1.0

- Code split into modules (`src/`); the build bundles everything into one file (`dist/claude-radar.js`).
- 63 automated tests: state and subagents (against a real flow of hook events), loops, secret masking, writing hooks, HTTP security (CSRF, DNS rebinding, Tailscale identity, token, rate limit), push, E2E through the real hook.
- CI on Windows, macOS and Linux (Node 20 and 22). Building and E2E-checking `ClaudeRadar.exe`, optional signing, a release on a tag.
- Diagnostics: the shape of the last 300 events is recorded (no content), downloadable from ⚙, a log with rotation.
- Hooks carry a `--claude-radar` marker, so they are reliably recognised and replaced (also from older versions).
- Honours `CLAUDE_CONFIG_DIR`. Atomic saving of the state and `settings.json`. At most 10 settings backups are kept.
- Masking: fewer false positives (`mkdir -p`, "token refresh" stay readable), `--token x` flags and JSON keys added.
- The hook does not send the transcript path. An invalid or unknown event breaks nothing.

## 2.0.0

- One file, no installation, settings in the UI (⚙), push via ntfy, Tailscale PWA, `build-exe`.
