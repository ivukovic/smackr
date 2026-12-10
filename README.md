# Smackr

[![CI](https://github.com/ivukovic/smackr/actions/workflows/ci.yml/badge.svg)](https://github.com/ivukovic/smackr/actions/workflows/ci.yml)
![Node](https://img.shields.io/badge/node-%E2%89%A520-5b3fa0)
![Dependencies](https://img.shields.io/badge/dependencies-0-3fb489)
![License](https://img.shields.io/badge/license-MIT-informational)

> [!WARNING]
> **Smackr is in early beta.** Expect bugs, rough edges and breaking changes between versions. Several parts have not yet been
> tested on real systems (the Windows `Smackr.exe`, phone pairing over Tailscale, Web Push). Use it at your own risk and
> please [report issues](https://github.com/ivukovic/smackr/issues).

> *Smack talk with your Claude Code agents — from anywhere.*

**A live view of your Claude Code agents, and a way to answer them — on your computer and on your phone.**

Working in several projects with several Claude Code sessions and subagents? Smackr shows you in one place **who is working, who is waiting for you and who is stuck in a loop** — and lets you answer, approve, stop or start Claude from your phone.

- One file (`smackr.js`) or one program (`Smackr.exe`) — **no dependencies**, everything runs **locally**.
- It writes its hooks into Claude Code by itself (with a backup) and leaves your other settings alone.
- Phone access through **Tailscale** + **QR-code pairing** — only you can see Smackr; it is never exposed to the public internet.
- English by default; the interface and notifications are also available in **Croatian** (⚙ → Language).

> Smackr is not an official Anthropic product and is not affiliated with Slack. It is built on the official [Claude Code hooks](https://code.claude.com/docs/en/hooks).

![Claude proposes a plan, and you approve it or send it back with a comment](docs/images/plan.png)

---

## Contents

- [What it does](#what-it-does)
- [Prerequisites](#prerequisites)
- [Installation](#installation)
- [First run](#first-run)
- [Phone and other devices](#phone-and-other-devices)
- [Controlling Claude from Smackr](#controlling-claude-from-smackr)
- [Notifications](#notifications)
- [Usage and limits](#usage-and-limits)
- [Language](#language)
- [Commands, options and variables](#commands-options-and-variables)
- [Security and privacy](#security-and-privacy)
- [Uninstalling](#uninstalling)
- [Troubleshooting](#troubleshooting)
- [Development](#development)
- [License](#license)

---

## What it does

### Overview

- **Projects → sessions → agents** (and subagents), like channels in Slack. Every session has a conversation: your prompts, Claude's messages, the tools it uses, questions and decisions.
- **Statuses:** 🟢 working · 🟡 waiting for you · 🔵 idle · 🟠 no signal · 🔴 ↻ loop · 🔴 ⚠ API error (the turn ended on a rate limit, sign-in or server error).
- **Supervising many agents:** how long each agent has waited (longest first), a red ⚠ when two sessions work in the same checkout, a context alert at 80 % (⚙), and the phone stays quiet while you're at the computer.
- **Resume any session:** copy `claude --resume <id>` for a terminal, or continue it from Smackr (also from the phone).
- **Permission mode** next to the session title: 📝 plan, ✎ accepts edits, 🤖 auto, 🔕 don't ask, and a red ⚠ when Claude runs without permission checks. In auto mode, every step the classifier blocks shows up in the conversation (🛑) and, when you are away, on the phone.
- **Loops:** the same tool call 3× within the last 12, ping-pong A-B-A-B, or 3 errors in a row.
- **Git:** branch, worktree, changes (+/−), commits in the session, diff in one click. Smackr only reads git.
- **☑ Claude's todo list** (how much is done, what it is doing now) and the **🧠 CLAUDE.md** files Claude reads in that project.
- **Table overview** (`/pregled`) with filters by status, time, tool, agent type and errors.
- **📌 Mini window**, always on top (Chrome/Edge) — handy next to your IDE.

| Session conversation | Everything waiting for you |
|---|---|
| ![A session conversation with a subagent](docs/images/conversation.png) | ![Waiting for you: a plan and a permission, with the control settings](docs/images/waiting.png) |

### Control (from your phone too)

- **✓ Allow / ✗ Deny** permissions, with a comment for Claude.
- **⟳ Always allow** — rules (e.g. `mvn test`, edits in `src/`, one domain) for one project or all projects.
- **Answer Claude's multiple-choice questions** in a step-by-step wizard like the terminal's: one question per step, an "Other…" answer, a review step, then all answers at once — Claude gets them as a normal answer.
- **📝 Approve a plan** or send it back with a comment.
- **Away mode:** when Claude finishes, it waits for your next task from the phone.
- **📋 Task queue:** line up several tasks in advance; Claude works through them one after another.
- **＋ New session:** start Claude on your computer from your phone, optionally in a separate git worktree.
- **⏹ Stop** a session with one (double) tap.
- **Protection while you are away:** ⚠ risky commands are flagged, 🛡 loop guard, 💸 budget (stop at 80/90/95% of the 5-hour limit or after N tokens).

| Phone: permission | Phone: new session |
|---|---|
| ![A permission request on the phone](docs/images/phone-permission.png) | ![Starting a new Claude session from the phone](docs/images/phone-new-session.png) |

### Usage

- **5-hour and weekly limits** (the real percentage from Claude Code) and **a forecast of when you will hit the limit**.
- Tokens per project, agent and hour; output (commits, lines) and tool statistics.

---

## Prerequisites

| What | Needed? | Notes |
|---|---|---|
| **Claude Code** | yes | The CLI, signed in. Smackr uses its hooks and status line. Smackr supports **only the current Claude Code (2.1.340 or newer)**: with an older one it does not write its hooks and asks you to run `claude update`. |
| **Windows 10/11, macOS or Linux** | yes | On Windows, `Smackr.exe` is the easiest. |
| **Node.js 20+** | only without the `.exe` | `node --version`. Also runs on 18.17+, but is tested on 20 and 22. |
| **Pro or Max subscription** | for limits | Claude Code reports the 5-hour and weekly limit percentages only with a subscription. Everything else works without one. |
| **Tailscale** | for the phone | Free for personal use. On the computer and on every device, same account. |
| **git** | recommended | For git details next to a session, and for running Claude in a separate worktree. |
| **Chrome or Edge** | for the mini window | Everything else works in any modern browser. |
| **ntfy** (app) | optional | An alternative to Web Push for phone notifications. |

---

## Installation

### A) Windows — `Smackr.exe` (no Node.js)

1. Download `Smackr.exe` from [Releases](https://github.com/ivukovic/smackr/releases) and put it in a permanent folder, e.g. `C:\Tools\Smackr\`.
2. Double-click it. If Windows says "Windows protected your PC" (the exe is not signed): **More info → Run anyway**.
3. A browser opens at `http://localhost:4777`.

> The hooks written into Claude Code point at the exe's path — if you move it later, just run it again and it updates the path.

### B) Any system — one file (Node.js)

```bash
# download smackr.js from Releases, then:
node smackr.js
```

### C) From source

```bash
git clone https://github.com/ivukovic/smackr.git
cd smackr
npm run build              # builds dist/smackr.js (installs nothing)
node dist/smackr.js
```

Want a `smackr` command in your terminal? Run `npm link` in the project folder.

Your own `.exe` (Windows, needs Node 20+ and internet access for `postject`):

```bash
npm run build-exe          # → dist/Smackr.exe
```

---

## First run

> **Coming from Claude Radar (≤ 2.15)?** Just start Smackr: it takes over the data in `~/.claude-radar` (sessions, paired devices, rules), replaces the old hooks and status line, and moves the autostart. The old `CLAUDE_RADAR_*` variables still work.

1. **Start Smackr** (see above). On startup it:
   - writes its hooks into `~/.claude/settings.json` (backup in `~/.smackr/`),
   - connects to the status line (your existing status line is still shown),
   - turns on `tailscale serve` for the phone if Tailscale is installed,
   - opens `http://localhost:4777`.
2. **Fully close and reopen Claude Code** (all terminals/sessions) — hooks are loaded at startup.
3. Send Claude anything. The session shows up in Smackr within a second.
4. To start Smackr automatically: ⚙ → **Start Smackr automatically when you sign in** (or `smackr autostart`).

If nothing shows up, Smackr displays a check by itself (are the hooks written, has Claude Code called them, did the event arrive) — see [Troubleshooting](#troubleshooting).

---

## Phone and other devices

Smackr is never public on the internet. Devices reach it through your private Tailscale network (encrypted, WireGuard), and only **paired** devices are let in.

1. On the computer open Smackr → **📱 Devices**. Until the phone can reach Smackr, it shows a step-by-step guide and ticks off each step as you go:
   install **Tailscale** on the computer, sign in, allow HTTPS once, then scan the QR code with the phone to install the Tailscale app and sign in **with the same account** (Smackr shows which one).
2. Smackr sets up Tailscale Serve by itself (`https://<computer>.<tailnet>.ts.net/`) — no restart needed, the guide disappears when it is ready.
3. Click **＋ Pair a new device**.
4. Scan the QR code with the phone (or open Smackr on the device and enter the `XXXX-XXXX` code) and tap **Pair**.
5. On the phone: **Add to Home Screen** / **Install app** — Smackr runs as an app (PWA).

![Pairing a device with a QR code](docs/images/devices.png)

- The code is valid for **5 minutes** and works **once**.
- From the first paired device on, **only paired devices** may reach Smackr over the network. Everyone else sees only the pairing page.
- **Revoke** a lost phone in the same list — it loses access and notifications immediately.
- **iPhone:** if Smackr is on your home screen, open it there and enter the code (home-screen apps have their own cookies, so pairing in Safari does not carry over).
- Only specific Tailscale users: `SMACKR_TS_USERS=you@mail.com`.
- Without Tailscale, on your home network: `smackr --lan` (token access; less secure — Tailscale is recommended).

---

## Controlling Claude from Smackr

Everything is turned on in **⏳ Waiting for you** (off by default).

| Option | What it does |
|---|---|
| **Answer from Smackr** | Permissions, Claude's multiple-choice questions and plans wait for your answer in Smackr (up to the time you choose). If you do not answer, Claude asks in the terminal as usual. |
| **Away from the computer** | When Claude finishes, it waits for your next task from Smackr instead of stopping. |
| **Launching Claude from Smackr** | ＋ New session: Smackr runs `claude -p` in a project it already knows. Modes: *Ask me* (everything except reading needs approval), *May edit* (files freely, asks for commands), *Plan only*. Optionally in a new git worktree (`<project>.smackr/<task>`, branch `smackr/<task>`). |
| **Protection while you are away** | 🛡 loop guard (the 3rd identical call is blocked with a message to Claude, the 6th stops it) and 💸 budget. |

**Claude's questions** open as a wizard above the conversation — on the computer and the phone:

![Claude's questions on the phone: one step per question, then Review](docs/images/question-wizard.png)

- One step per question (its header is the tab), options with their descriptions, **Other…** for your own words, several choices where Claude allows them, and option previews when Claude sends them.
- **Review** shows every answer with *Edit*; **Submit answers** sends them all at once. A single question with one choice is sent right after you tap it (with a 3-second *Undo*).
- Keyboard: `1`–`4` pick, `5`/`o` Other, `Space` toggles, `Enter` next/submit, `←`/`→` steps, `Esc` one step back.
- *Skip — let Claude decide* and *Reply in your own words instead…* are always there. Your answers in progress survive switching views and reloading.
- Claude receives the answers the official way, exactly as if you had picked them in the terminal.

**"Always allow" rules** (the ⟳ Always button next to a permission): a Bash command prefix, edits in a folder, a domain for WebFetch — for one project or all of them. Commands containing `&&`, `||`, `;`, `|`, `>`, `` ` `` or `$(…)` **never** pass a rule, and risky commands (`rm -r…`, `git push --force`, `curl … | sh`, `DROP TABLE`…) cannot be allowed permanently.

> While Smackr waits for your answer, Claude **does not ask in the terminal** — that is how Claude Code hooks work. If you mostly sit at the computer, keep the waiting time short or turn the option off.

For free-form chat in the middle of a task use the official **Claude Code Remote Control** (`/config` → *Enable Remote Control*), and the **Reply in Claude ↗** button in Smackr.

---

## Notifications

| Channel | How |
|---|---|
| **Web Push** (recommended) | Open Smackr on the phone (as an app) → 🔔 **Turn on notifications on this device**. On Android and the computer they come with Allow/Deny buttons. On iPhone they work when Smackr is on the home screen (a tap opens Smackr). |
| **Windows notifications** | On by default; with Allow/Deny buttons when answering from Smackr is on. |
| **ntfy** | ⚙ → Push to the phone → subscribe to the shown topic in the ntfy app. By default only the project name is sent, no prompts or commands. |

---

## Usage and limits

![Usage and limits](docs/images/usage.png)

- **5-hour and weekly limits:** the real percentage and reset time from Claude Code (Pro/Max; appears after the first message in a session).
- **When you will hit the limit:** a forecast from the current rate (for 5 h the last ~45 min, for the week the average since the week started).
- **Tokens** per project, agent and hour, from the local transcripts in `~/.claude/projects`. Anthropic does not publish exact capacities, so "tokens left" is an estimate and the numbers are a lower bound.

---

## Language

Smackr is in **English** by default. To switch to **Croatian (Hrvatski)**: ⚙ → **Language**.

- The choice applies to the interface **on that device** (each phone or browser can have its own) and to the **notifications** Smackr sends (Windows, Web Push, ntfy).
- Messages Smackr sends to Claude (answers, denials, the next task) are always in English.
- Translations live in `src/ui/i18n/<lang>.json` (English → translation). Adding a language: copy `hr.json`, translate the values and add the language to `LANGS` in `src/i18n.js` and `src/ui/js/i18n.js`. A test checks that every string in the code has a translation.

---

## Commands, options and variables

| Command | |
|---|---|
| `smackr` | start (hooks, status line, Tailscale, browser) |
| `smackr autostart` / `autostart off` | start at login (Windows Startup, macOS LaunchAgent, Linux XDG) |
| `smackr doctor` | check the setup and say what to fix (exit code 1 on a problem) |
| `smackr --demo` | try Smackr with sample sessions in a throwaway folder (port 4799) — touches nothing of yours |
| `smackr uninstall` | remove the hooks and status line (restores your old one) |
| `smackr build-exe` | build `Smackr.exe` |
| `smackr version` / `help` | |

(Without the exe: `node smackr.js <command>`.)

| Option | |
|---|---|
| `--no-open` | do not open the browser |
| `--no-tailscale` | do not set up Tailscale Serve |
| `--no-hooks` | leave the hooks alone |
| `--no-statusline` | do not connect to the status line |
| `--lan` | access from the home network with a token |

| Environment variable | Default | |
|---|---|---|
| `SMACKR_PORT` | `4777` | port |
| `SMACKR_DATA_DIR` | `~/.smackr` | where Smackr keeps its data |
| `CLAUDE_CONFIG_DIR` | `~/.claude` | Claude Code settings |
| `SMACKR_LANG` | `en` | server language (notifications); overrides the setting in ⚙ |
| `SMACKR_TS_USERS` | — | allowed Tailscale users, comma-separated |
| `SMACKR_TOKEN` | random | token for `--lan` |
| `SMACKR_MINIMAL` | — | `1` = the hook sends only statuses, tool names and an input hash |
| `SMACKR_CLAUDE` | from `PATH` | path to `claude` for launching sessions |
| `SMACKR_STALE_MS` | `180000` | after how many ms without a signal an agent shows "no signal" |
| `SMACKR_LOOP_REPEAT` | `3` | how many repeats count as a loop |

**Data on disk** (`~/.smackr/`): `state.json` (sessions), `stats.json`, `approve.json`, `rules.json`, `queue.json`, `launch.json`, `runs.json` and `runs-*.log`, `devices.json` (key hashes only), `push-subs.json`, `vapid.json`, `notify.json`, `prefs.json` (language), `smackr.log`, `hook-errors.log`, and backups of `settings.json`. Permissions 600/700 where the OS supports it.

---

## Security and privacy

- The server listens on `127.0.0.1` only. From outside: only through Tailscale (verified identity) **and** a paired device, or with `--lan` and a token.
- Hook events are accepted only from the same computer (loopback, `Host: localhost`, JSON, no `Origin`).
- CSP without inline scripts (`script-src 'self'`), CSRF and DNS-rebinding protection, `frame-ancestors 'none'`, rate limiting.
- The hook **never sends tool output** or the transcript path; secrets (tokens, keys, passwords, `user:pass@`, private keys) are masked — a heuristic, not a guarantee.
- The device key (256 bits) lives in an `HttpOnly`/`Secure` cookie; Smackr keeps only its SHA-256 hash.
- Launching Claude from Smackr: off until you turn it on, known projects only, the task goes through stdin (never on the command line).

Details and reporting vulnerabilities: [SECURITY.md](SECURITY.md).

---

## Uninstalling

```bash
smackr autostart off
smackr uninstall         # removes the hooks and status line, restores your previous status line
```

Then delete `Smackr.exe` / `smackr.js` and, if you like, the `~/.smackr` folder. On the phone, remove Smackr from the home screen; turn Tailscale Serve off with `tailscale serve reset`.

---

## Troubleshooting

| Problem | Fix |
|---|---|
| No sessions at all | Fully close and reopen Claude Code. Smackr shows a hook check. |
| "Port 4777 is in use" | Probably an old Smackr is still running — close it (Task Manager → `node.exe` / `Smackr.exe`) or set `SMACKR_PORT`. |
| The phone cannot open Smackr | Is Tailscale on, on both devices, with the same account? Is the device paired (📱 Devices)? |
| "Claude Code … is too old" | Smackr supports only the current Claude Code. Run `claude update`, then restart Smackr (or ⚙ → *Write hooks*). |
| No limit percentage | Needs Pro/Max and at least one message in a session; check that the status line is connected (⚙). |
| "claude not found" when starting a session | Set `SMACKR_CLAUDE` to the path of `claude.exe` / `claude.cmd`. |
| Claude Code runs in WSL | Run Smackr in WSL too (the settings are different there). |

**Diagnostics:** ⚙ → **Download diagnostics** (only the shape of events, no content) and attach it to an [issue](https://github.com/ivukovic/smackr/issues). Logs: `~/.smackr/smackr.log`, `~/.smackr/hook-errors.log`.

---

## Development

```bash
npm install          # development tools only (ESLint, TypeScript, Prettier)
npm start            # run from src/
npm test             # build + 147 tests (unit, and E2E through the real hook and server)
npm run check        # lint + type check + format + tests (same as CI)
npm run build        # dist/smackr.js
```

- Architecture and modules: [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)
- How to contribute: [CONTRIBUTING.md](CONTRIBUTING.md)
- Releasing a new version: [docs/RELEASING.md](docs/RELEASING.md)
- Changes: [CHANGELOG.md](CHANGELOG.md)

CI tests on Windows, macOS and Linux (Node 20 and 22), checks lint/types/format, builds and checks `Smackr.exe`, and publishes a release on a `v*` tag.

## License

[MIT](LICENSE) © 2026 Igor Vuković
