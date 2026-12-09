# Contributing

Thanks for your interest! Bug reports, suggestions and pull requests are welcome.

## Before you start

- **Bug:** open an [issue](https://github.com/ivukovic/smackr/issues/new/choose) and attach the diagnostics (Smackr → ⚙ → Download diagnostics — only the shape of events, no content), the version (`smackr version`), your OS and Claude Code version.
- **Bigger change:** open an issue first so we can agree on the approach.
- **Security problem:** not in public — see [SECURITY.md](SECURITY.md).

## Development

You need Node.js 22 (20 works too) and git.

```bash
git clone https://github.com/ivukovic/smackr.git
cd smackr
npm install          # ESLint, TypeScript, Prettier (development only)
npm start            # Smackr from src/ (the hooks point at src/main.js)
npm run check        # lint + types + format + all tests
```

To develop without touching your real settings:

```bash
SMACKR_DATA_DIR=/tmp/smackr CLAUDE_CONFIG_DIR=/tmp/smackr/claude SMACKR_PORT=4790 npm start -- --no-tailscale
```

Code structure and data flow: [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

## Rules

- **No runtime dependencies.** Smackr must stay a single file that users run without `npm install`. Development tools go into `devDependencies`.
- **Tests:** every new feature or fix comes with a test (`node:test`). For flows through the hook use the E2E style of `test/control.test.js` (real server + real hook).
- **Security:** a new endpoint goes through `server/auth.js` and the router; nothing from a request becomes a path or a command without a check; no inline scripts in HTML.
- **Types:** JSDoc for public functions; `npm run typecheck` must pass.
- **Style:** `npm run format` (Prettier) before committing.
- **Language:** code, comments, docs and tests are in English. User-facing text is written in English and wrapped in `t('…')` (`src/i18n.js` on the server, `src/ui/js/i18n.js` in the browser); add the Croatian translation to `src/ui/i18n/hr.json` — `test/i18n.test.js` fails if a string has no translation. Messages sent to Claude stay English and are not translated.
- `dist/` is not committed — `npm run build` generates it.

## Pull requests

1. Fork and create a branch with a descriptive name (`fix/hook-timeout`, `feat/tray-icon`).
2. `npm run check` must pass.
3. A short description of what and why; for UI changes, screenshots (computer and phone).
4. An entry in `CHANGELOG.md` under the new version.
