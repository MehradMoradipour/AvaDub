# Contributing to AvaDub

Thank you for helping build **AvaDub**—a free, open-source, 100% browser-native real-time audio translation & dubbing extension!

---

## Core Engineering Rules

1. **100% Browser-Native First:** Do not require users to install external desktop apps or servers for core features. (Optional companion bridges are tracked separately on the future roadmap.)
2. **Self-Contained Dependencies:** All runtime packages and WASM binaries must live inside this repository (`package.json` → `node_modules/` → `dist/wasm/`). Never load executable JS or WASM from external CDNs (Chrome/Brave MV3 CSP blocks them).
3. **Minimal, Clean Code (`ponytail` standard):** Write only what the task requires. No speculative abstractions or framework bloat, while keeping error handling, validation, security, and accessibility solid.
4. **Bilingual Parity:** Any UI string added to `src/shared/i18n.ts` must exist in both **Persian (`fa`, RTL)** and **English (`en`, LTR)**. (Our Vitest suite enforces exact key parity.)

### Where the Code Lives
One folder for each part of the extension: `background/` (start, stop, settings), `offscreen/` (the dub engine), `workers/` and `engines/` (the AI models), `content/` (the video page), `pages/` (popup and settings page), `audio/` and `shared/`. [ARCHITECTURE.md](ARCHITECTURE.md) says what each file does. Give a new subject its own file instead of making a large one larger.

---

## Local Development Setup

Use Node.js 22.12 or later on the 22.x line, or Node.js 24 or 26. The CI build uses Node.js 22.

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

1. **Four Branches, No More:**
   - `main`: finished versions only. Releases are built from it.
   - `develop`: the newest shared version. The team works directly in it, without small work branches.
   - `backup/v<version>-<short-label>`: a copy of `main` from before the last release (for example, `backup/v0.3.0-stable`).
   - `gh-pages`: the website.
2. **Before You Change Code:** fetch `develop` and look for new work of the others. Two people should not change the same large file at the same time. From a fork, open a small pull request against `develop`.
3. **One Subject per Commit:** move code or change what it does, never both in one commit. Undo with `git revert`, not with a force-push.
4. **Before You Push:** GitHub tests only `main`, so run the checks yourself:
   ```bash
   npm run typecheck && npm test && npm run build
   ```
   After a change to the engine or the pages, also run `npm run test:e2e`.
5. **Release:** when all tests pass and a real video works in Chrome or Brave, back up `main`, bring `develop` into `main` and raise the version there:
   ```bash
   git checkout main && git pull
   git branch backup/v0.3.0-stable
   git push -u origin backup/v0.3.0-stable
   ```
6. **Automated GitHub Releases (Gated by 3-OS CI):**
   - GitHub Actions (`.github/workflows/ci-release.yml`) runs typecheck, automated tests, and packaging on **Linux, macOS, and Windows**.
   - Only **after all 3 OS jobs pass**, pushing a `v*` tag (or bumping `package.json` + `public/manifest.json` on `main` to a new version) automatically publishes `avadub-chrome-v<version>.zip` + `SHA256SUMS.txt` to [GitHub Releases](https://github.com/MehradMoradipour/AvaDub/releases), where existing users' extensions automatically detect the update.
7. **GitHub Pages Landing Site (`gh-pages` branch):**
   - The public showcase site at https://mehradmoradipour.github.io/AvaDub/ lives on the standalone `gh-pages` branch.
   - Its download button automatically fetches the latest release tag & ZIP from GitHub API, and contributors must refresh the feature highlights and roadmap on `gh-pages` after major releases (**at least every 2–3 versions**).
