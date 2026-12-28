# Contributing to AvaDub

Thank you for helping build **AvaDub**—a free, open-source, 100% browser-native real-time audio translation & dubbing extension!

---

## Core Engineering Rules

1. **100% Browser-Native First:** Do not require users to install external desktop apps or servers for core features. (Optional companion bridges are tracked separately on the future roadmap.)
2. **Self-Contained Dependencies:** All runtime packages and WASM binaries must live inside this repository (`package.json` → `node_modules/` → `dist/wasm/`). Never load executable JS or WASM from external CDNs (Chrome/Brave MV3 CSP blocks them).
3. **Minimal, Clean Code (`ponytail` standard):** Write only what the task requires. No speculative abstractions or framework bloat, while keeping error handling, validation, security, and accessibility solid.
4. **Bilingual Parity:** Any UI string added to `src/shared/i18n.ts` must exist in both **Persian (`fa`, RTL)** and **English (`en`, LTR)**. (Our Vitest suite enforces exact key parity.)

---

## Local Development Setup

```bash
git clone https://github.com/MehradMoradipour/AvaDub.git
cd AvaDub
npm ci
```

### Everyday Commands
```bash
npm run typecheck             # TypeScript strict check (tsc --noEmit)
npm test                      # Unit and integration tests (Vitest)
npm run test:e2e              # Built extension in a real Chromium, with real models
npm run build                 # Production MV3 build + dist/ & version verification
npm run package               # Build + generate release/avadub-chrome-v*.zip
npm run version:bump -- 0.3.0 # Single-source version bump (syncs package.json + public/manifest.json)
```

What each type of test covers, and what no test covers: [docs/TESTING.md](docs/TESTING.md).

### Loading Unpacked in Chrome or Brave
1. Run `npm run build`.
2. Open `chrome://extensions` or `brave://extensions` and enable **Developer mode**.
3. Click **Load unpacked** and select the `dist/` directory.
4. After edits, run `npm run build` and click **Reload (↻)** on the extension card.

---

## Branch, Version Backup & Release Workflow

1. **Mandatory Version Backup Branch Policy:**
   - Every working version **must be preserved in its own backup branch** before bumping the version (`package.json` + `public/manifest.json`) or starting a major refactor.
   - Branch naming convention: `backup/v<version>-<short-label>` (for example, `backup/v0.2.0-pre-polish` or `backup/v0.2.0-stable`).
   - Create & push it from the last verified green `main` commit before bumping:
     ```bash
     git checkout main && git pull
     git branch backup/v0.2.0-stable
     git push -u origin backup/v0.2.0-stable
     ```
   - Even though Git history allows reverting commits, dedicated `backup/v*` branches let all contributors inspect, compare, or switch back to any working version in seconds.
2. **Feature / Fix Branches:** Create a focused branch off `main`:
   - `feat/<short-name>` (new feature)
   - `fix/<short-name>` (bug fix)
   - `docs/<short-name>` (documentation)
3. Keep PRs small and focused on one clear goal.
4. Make sure all local checks pass before opening a PR:
   ```bash
   npm run typecheck && npm test && npm run build
   ```
5. **Automated GitHub Releases (Gated by 3-OS CI):**
   - GitHub Actions (`.github/workflows/ci-release.yml`) runs typecheck, automated tests, and packaging on **Linux, macOS, and Windows**.
   - Only **after all 3 OS jobs pass**, pushing a `v*` tag (or bumping `package.json` + `public/manifest.json` on `main` to a new version) automatically publishes `avadub-chrome-v<version>.zip` + `SHA256SUMS.txt` to [GitHub Releases](https://github.com/MehradMoradipour/AvaDub/releases), where existing users' extensions automatically detect the update.
6. **GitHub Pages Landing Site (`gh-pages` branch):**
   - The public showcase site at https://mehradmoradipour.github.io/AvaDub/ lives on the standalone `gh-pages` branch.
   - Its download button automatically fetches the latest release tag & ZIP from GitHub API, and contributors must refresh the feature highlights and roadmap on `gh-pages` after major releases (**at least every 2–3 versions**).
