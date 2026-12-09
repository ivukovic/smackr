# Smackr — roadmap

The filtered list of what Smackr will get, what waits, and what it will not do. Details live in the specs
(`docs/specs/`); this page is the decision.

**Filter used for every idea:**
1. Fits "only me" — private (Tailscale + paired devices), nothing leaves Igor's devices.
2. Hook-based — `claude` stays unchanged; no wrapper, no own chat client (Remote Control covers chat).
3. Current Claude Code only; zero runtime dependencies; works on Windows first.
4. Real value in daily use with several agents — not a demo feature.
5. No unknowns: anything that depends on an unverified Claude Code behaviour is **Conditional** until checked.

## ✅ Definitely in

### 3.3.0 — answers and Claude Code catch-up ✓ done

| Item | Why | Spec |
|---|---|---|
| Question wizard — official AskUserQuestion answers (`updatedInput`), step by step, review, submit all | Claude gets real answers instead of a denied call; same flow as the terminal | 001 |
| Minimum Claude Code version + "run `claude update`" warning; remove `--basic` and old-version code | One supported version, less code | 000 |
| `StopFailure` → "⚠ API error" status and notification | Today an API error looks like idle | 000 #2 |
| Permission mode chip (`plan`, `acceptEdits`, `auto`, `dontAsk`, red for `bypassPermissions`) | You see at a glance how much an agent may do alone | 000 #3 |
| `PermissionDenied` (auto mode) in the feed + notification | Blocked work is otherwise invisible | 000 #4 |

### 3.4.0 — supervising many agents ✓ done

| Item | Why | Spec |
|---|---|---|
| "Waiting 4 min" on every waiting agent, longest first | Answer the one that has waited longest | 010 A2 |
| Conflict warning — two working sessions on the same checkout | Prevents agents overwriting each other | 010 A3 |
| Context alert (default 80%) | Know before Claude compacts and loses detail | 010 A4 |
| Quiet the phone while I'm at the computer | No double buzzing | 010 A5 |
| Resume any session (copy `claude --resume <id>`, or resume as launched session) | Pick up ended work in one tap | 010 B4 |

### 3.5.0 — hardening and tooling ✓ done

| Item | Why | Spec |
|---|---|---|
| Security tests replaying OpenCode's attack classes (cross-origin POST, DNS rebinding, CORS, path traversal, Windows `.cmd` launch) | Prove Smackr does not repeat CVE-2026-22812 and friends | CLAUDE.md backlog #3 |
| Outgoing webhooks (filters, templates, minimal content, https only) | One generic way to reach Slack / Home Assistant / anything | 010 B2 |
| `smackr doctor` and `smackr --demo` | Self-check for problems; safe demo and screenshots | 010 C1 |
| Language switch in the main sidebar | Today it is only in ⚙ on `/pregled` | CLAUDE.md backlog #5 |

## 🔍 Conditional — in only if the check passes

| Item | Check first | Spec |
|---|---|---|
| Remote Control hand-off from ＋ New session (full chat in the Claude app) | Which start command works on Windows without a visible terminal (trust prompt) | 010 A1 |
| Claude's reply live in the conversation (`MessageDisplay`) | Event frequency and cost; must not slow the terminal | 000 #5 |
| Answer MCP forms from the phone (`Elicitation`) | Input field list; only simple field types | 000 #8 |
| `defer` for launched sessions (answer later, survives sleep/restart) | Behaviour with Smackr's launched `-p` sessions | 000 #9 |

## ⏳ Later — after real use shows the need

| Item | Waits for | Spec |
|---|---|---|
| Daily brief ("what happened since yesterday") | Enough history from daily use | 010 B1 |
| Finish a worktree session (review → push & PR → remove) | Igor actually launching into worktrees regularly | 010 B3 |
| "⟳ Always" also writes the rule into Claude Code (`updatedPermissions`) | Rules in daily use; keep Smackr's safety filters | 000 #6 |
| Todo progress from `TaskCreated` / `TaskCompleted` | Verifying their fields | 000 #7 |
| Smackr as a read-only MCP server | A real case where one agent needs the others' status | 010 B5 |
| Scheduled tasks | Launching used regularly | 010 C2 |
| Telegram with answer buttons | Web Push + webhooks turning out not to be enough | — |
| Model and effort chips, `CwdChanged`/worktree events, `PostToolBatch`, HTTP hooks | Small polish / performance; pick up when convenient | 000 P3 |
| Windows tray icon | Autostart feedback from daily use | — |

## ❌ Not doing

| Idea | Reason |
|---|---|
| Relay server / cloud sync (Happy, Omnara) | Privacy decision: Tailscale + pairing only |
| Public tunnels (Cloudflare quick tunnel, ngrok) as access | Public exposure; Tailscale stays |
| Wrapper around `claude` | Hook-based by design |
| Own full chat client / Agent SDK server | Remote Control already gives the full chat |
| Native app wrapper (Capacitor) | The PWA is enough for now |
| Voice input in Smackr | Phone keyboards already dictate; browser speech sends audio to third parties |
| Local LLM that auto-approves | Approvals stay human or explicit rules |
| Multiplayer sessions | "Only me" |
| Browser file explorer, git commit, web terminal | Big attack surface, little gain |
| Task board with dependencies across sessions | Too big for the value right now |
| Cost in USD, GIF highlight reels | Not useful on a subscription / not worth it |
| Support for older Claude Code versions | Decision 2026-12-09 |

## Done

| Version | Highlights |
|---|---|
| 3.5.0 | Security review as tests (JSON-only POST, no lockout from this computer), outgoing webhooks, `smackr doctor` / `--demo`, language switch in the sidebar |
| 3.4.0 | Waiting times, conflict warning, context alert, quiet phone at the computer, resume any session |
| 3.3.0 | Question wizard with official answers; free reply as a deny reason (checked: `updatedInput.response` is ignored from hooks); only the current Claude Code (2.1.340+), `--basic` removed; API errors, permission mode chip, auto mode blocks |
| 3.2.0 | Tailscale setup guide in 📱 Devices; Windows test fixes; state saved ~1 s after changes |
| 3.1.0 | English by default, Croatian option; all docs in English |
| 3.0.0 | Rename Claude Radar → Smackr, with migration |
| 2.x | Hooks, approvals from phone, rules, loop guard, budget, task queue, plan approval, new sessions, QR pairing, Web Push |
