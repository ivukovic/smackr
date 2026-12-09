# Releasing a new version

1. Bump the version in **two** places (the build checks that they match):
   - `package.json` → `"version"`
   - `src/config.js` → `const VERSION`
2. Update `CHANGELOG.md`.
3. Run `npm run check` locally.
4. Commit and tag:

   ```bash
   git commit -am "Version X.Y.Z"
   git tag vX.Y.Z
   git push && git push --tags
   ```

5. On a `v*` tag, CI (`.github/workflows/ci.yml`) runs the tests on Windows/macOS/Linux → builds `Smackr.exe` and `smackr.js` → checks the exe → publishes a **GitHub Release** with `Smackr.exe`, `smackr.js` and `SHA256SUMS.txt`.

## Signing the exe (optional)

Without a signature, Windows SmartScreen asks "Run anyway" on the first start. To sign, add these in **Settings → Secrets and variables → Actions**:

| Secret | |
|---|---|
| `WIN_CERT_PFX` | code-signing certificate (.pfx), base64-encoded |
| `WIN_CERT_PASSWORD` | certificate password |

Base64 on Windows: `[Convert]::ToBase64String([IO.File]::ReadAllBytes("cert.pfx")) | Set-Clipboard`

## Setting up the GitHub repository for the first time

1. On GitHub, create a repository called `smackr` (without a README — there already is one).
2. Locally, in the project folder:

   ```bash
   git init -b main
   git add .
   git commit -m "Smackr X.Y.Z"
   git remote add origin https://github.com/ivukovic/smackr.git
   git push -u origin main
   ```

3. **Settings → Actions → General:** allow Actions (and "Read and write permissions" so releases can be published).
4. **Settings → Code security:** turn on *Private vulnerability reporting* (for [SECURITY.md](../SECURITY.md)) and Dependabot alerts.
5. First release: `git tag vX.Y.Z && git push --tags` (the version from `package.json`).
