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
npm run typecheck   # TypeScript strict check (tsc --noEmit)
npm test            # Run Vitest unit & DOM suite
npm run build       # Production MV3 build + dist/ verification
npm run package     # Build + generate release/avadub-chrome-v*.zip
```

### Loading Unpacked in Chrome or Brave
1. Run `npm run build`.
2. Open `chrome://extensions` or `brave://extensions` and enable **Developer mode**.
3. Click **Load unpacked** and select the `dist/` directory.
4. After edits, run `npm run build` and click **Reload (↻)** on the extension card.

---

## Branch & Pull Request Workflow

1. Create a focused branch off `main`:
   - `feat/<short-name>` (new feature)
   - `fix/<short-name>` (bug fix)
   - `docs/<short-name>` (documentation)
2. Keep PRs small and focused on one clear goal.
3. Make sure all local checks pass before opening a PR:
   ```bash
   npm run typecheck && npm test && npm run build
   ```
4. GitHub Actions (`.github/workflows/ci-release.yml`) will automatically run typecheck, unit tests, and MV3 bundle verification on every PR.
