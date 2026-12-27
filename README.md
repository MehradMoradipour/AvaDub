# AvaDub (آواداب)

Free, open-source, **local-first** real-time audio translation & voice dubbing Chrome extension with scalable local AI models (from low-end laptops to high-end GPUs) and first-class **Persian (Farsi)** support.

> 100% free & MIT-licensed. All runtime dependencies and WASM binaries live strictly inside this repository—no external CDN scripts, no mandatory accounts, and no audio sent to third-party servers in Local Mode.

---

## Features (Milestone 1 — Local-First Engine)

- **Real-time Tab Audio Dubbing & Subtitles:** Captures audio from any browser tab (YouTube, courses, streams, podcasts) via Chrome Manifest V3 `tabCapture` + persistent Offscreen Document + `AudioWorklet`.
- **Scalable Local AI Model Tiers** (with automatic WebGPU / RAM / CPU hardware detection):
  | Tier | Target Hardware | Speech-to-Text (ASR) | Translation (MT) | Voice (TTS) | Approx. Browser Cache |
  | :--- | :--- | :--- | :--- | :--- | :--- |
  | **Ultra-Light** | Older PC / CPU-only | `Whisper Tiny (q8)` | Chrome Translator / `NLLB-200 (q4)` | Browser OS Voice (0 MB) | ~180 MB |
  | **Balanced (Default)** | Standard laptop | `Whisper Base` (WebGPU/WASM) | `NLLB-200 Distilled 600M (q8)` | **Piper Neural ONNX** (`fa_IR-amir-medium`) | ~650 MB |
  | **High Quality** | GPU / Apple Silicon | `Whisper Small` (WebGPU) | `NLLB-200 Distilled 600M` (WebGPU) | **Piper Neural ONNX** | ~1.1 GB |
  | **Max Quality** | High-end GPU PC | `Whisper Large v3 Turbo (q4)` | `NLLB-200 Distilled 600M (fp16)` | **Piper Neural ONNX** | ~1.8 GB |
- **First-Class Persian (Farsi) Support:**
  - Bilingual menu UI: **Persian (`FA`, RTL)** and **English (`EN`, LTR)**.
  - Persian Unicode & ZWNJ (`نیم‌فاصله`) normalization for natural pronunciation and crisp RTL subtitles.
  - Floating, draggable Shadow DOM bilingual subtitle overlay (immune to page CSS).
  - Smooth **Audio Ducking**: lowers original video volume while dubbed Persian audio plays.
- **Self-Contained & MV3-Safe:** ONNX Runtime WebGPU/WASM and Piper `espeak-ng` phonemizer WASM are bundled directly inside the extension build (`dist/wasm/`). Model weights download once on demand into browser local storage (Cache API / OPFS).

---

## Roadmap (Milestone 2 — BYOK Cloud & Two-Way Mode)

Pluggable provider interfaces (`ASREngine`, `TranslatorEngine`, `TTSEngine`, `LiveStreamEngine`) are already in `src/shared/providers.ts` for:
- **Google Gemini Live Translate API** (ultra-low-latency speech-to-speech)
- **ElevenLabs Streaming TTS** (studio-grade Persian & multilingual voices)
- **OpenAI Realtime / Compatible APIs**
- **Two-way Microphone + Tab Mode** for live meetings

---

## Quick Start (Load in Chrome)

### Option A: Download Pre-Built Zip from GitHub Actions / Releases
1. Open the **Actions** tab (or **Releases**) on GitHub and download `avadub-chrome-*.zip`.
2. Unzip it to a folder.
3. Open `chrome://extensions` in Chrome, enable **Developer mode**, click **Load unpacked**, and select the unzipped folder.

### Option B: Build Locally (All Dependencies Inside Project Folder)
```bash
npm ci
npm test
npm run build
```
Then load the generated `dist/` folder via `chrome://extensions` → **Load unpacked**.

---

## CI / Automated Testing on GitHub

Every push and pull request runs `.github/workflows/ci-release.yml` automatically on GitHub:
1. `npm ci` (clean install inside the project directory)
2. `npm run typecheck` (`tsc --noEmit`)
3. `npm test` (Vitest unit & DOM tests)
4. `npm run package` (Vite build + MV3 bundle/CSP verification + `.zip` packaging)
5. Uploads the ready-to-load extension `.zip` artifact (and creates a GitHub Release automatically on `v*` tags).

## License

MIT
