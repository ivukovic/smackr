# Security

Smackr can approve Claude's permission requests and start Claude Code on your computer, so security is part of the design, not an add-on.

## Reporting a vulnerability

Please **do not** report vulnerabilities in a public issue. Use [GitHub → Security → Report a vulnerability](https://github.com/ivukovic/smackr/security/advisories/new) (a private report). You will get an answer within a few days; after the fix, a new version is released with credit, if you want it.

Only the latest released version is supported.

## Threat model

| Threat | Protection |
|---|---|
| Someone on the internet | The server listens on `127.0.0.1` only. From outside it is reachable only through Tailscale Serve (a private network with a verified identity) or with `--lan` and a token. |
| Someone on your Tailscale / a lost device | From the first paired device on, only **paired devices** have access (a 256-bit key in an `HttpOnly`/`Secure` cookie; only its SHA-256 is stored on disk). Revoking cuts access, open connections and notifications immediately. Pairing code: 5 min, one-time, 20 misses → blocked for 10 min. |
| A malicious page in your browser | CSRF protection (`Origin`), `Host` header check (DNS rebinding), CSP without inline scripts (`script-src 'self'`), `frame-ancestors 'none'`, `SameSite=Lax` cookies. |
| Fake hook events | `/event`, `/status` and `/api/decision` accept requests only from the same computer: loopback address, `Host: localhost`, `application/json`, no `Origin`. |
| Approving dangerous commands | "Always allow" rules never approve commands containing `&&`, `\|\|`, `;`, `\|`, `>`, `` ` ``, `$(…)`; risky commands (`rm -r`, `git push --force`, `curl \| sh`, `DROP TABLE`…) cannot be saved as a rule and are flagged in the interface. |
| Command injection when starting Claude | Off by default; only projects Smackr already knows; the task goes to `claude -p` through **stdin**, and the arguments are fixed (UUID, mode). |
| Leaking secrets | The hook sends neither tool output nor the transcript path; text goes through secret masking (`src/core/redact.js`). `SMACKR_MINIMAL=1` sends only statuses and tool names. |
| Links in notifications | `/d/<token>/allow\|deny`: a random token per request, valid once and only while the request is waiting. |

## What Smackr does not protect against

- A computer that is already compromised (a local user can read `~/.smackr`).
- Secret masking is a heuristic — do not rely on it for highly sensitive data; use `SMACKR_MINIMAL=1`.
- If you turn on "Answer from Smackr" or rules, you are still responsible for the commands you approve.
