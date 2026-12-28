# AvaDub (آواداب)

Free, open-source, **100% browser-native & local-first** real-time video translation, Persian subtitles, and voice dubbing extension for Chrome and Brave — with optional per-stage Bring-Your-Own-Key (BYOK) cloud APIs.

> Zero external desktop apps required. All runtime dependencies and WASM binaries live strictly inside this repository—no external CDN scripts, no mandatory accounts, and zero middleman servers.

---

## Key Features

- **16 Input Video Languages → Separated Persian Dialects & English:**
  - **Video Input:** Auto Detect, English, German, French, Spanish, Arabic, Turkish, Russian, Chinese, Japanese, Korean, Italian, Portuguese, Hindi, Persian (Iran), and Persian (Dari).
  - **Target Output:** **Iranian Persian (`fa-IR` / Tehran colloquial)**, **Afghan Dari (`fa-AF` / Kabul spoken)**, and **English**.
- **Two Translation Sources (Explicit Toggle):**
  - **SRT Transcript Look-Ahead (0s Lag):** Reads YouTube's full-sentence captions passively (`yt-bridge.js`), pre-buffers upcoming dubbed audio ahead of the playhead, syncs cleanly on pause/seek/speed changes, and batches Gemini translations (5 lines per request) for 5× lower API usage.
  - **Live Audio (Real-Time):** Uses **Silero Neural VAD v5** (639 KB ONNX) + **Whisper** across any video site (YouTube, courses, streams, podcasts).
- **3 Output Modes:** **Subtitles Only**, **Dub + Subtitles**, or **Dub Only** — plus a draggable Shadow DOM subtitle bar with font-size controls and 1-click `.srt` export.
- **Mix-and-Match Per-Stage Engines (Local + BYOK Cloud):**
  - Independently choose **Local**, **Microsoft Azure Neural Iranian (`Dilara` Female / `Farid` Male — 500K chars/month free)**, **Google Gemini** (`2.5 Flash-Lite`, `2.5 Flash`, `2.0 Flash-Lite`, `2.0 Flash`, `2.5 Pro`), **OpenAI** (`Whisper-1`, `GPT-4o Mini`, `TTS`), or **ElevenLabs** (`Multilingual v2` + custom Iranian Voice ID) for Speech (ASR), Translator (MT), and Voice (TTS).
  - All API keys stay strictly in `chrome.storage.local`. Includes a **Live API Usage & Quota Meter** and **429 Circuit Breaker** (auto-falls back to local Iranian voice if Google's 10/day free TTS cap is hit).
- **4 Smart 1-Click Setup Presets:**
  | Preset | Engines | Best For |
  | :--- | :--- | :--- |
  | **Hybrid Free ★** | Local Whisper Base + **Gemini 2.5 Flash-Lite** (batched) + **Local Mana Iranian TTS** | Best free quality & unlimited dubbing (avoids 10/day free Gemini TTS cap) |
  | **100% Offline** | Auto-picks best local WebGPU/CPU tier (zero API keys) | 100% private in-browser dubbing with zero rate limits |
  | **Gemini Full (Paid)** | Gemini ASR + Gemini MT + Gemini TTS | Zero downloads, studio Iranian/Dari voice (paid billing recommended) |
  | **ElevenLabs Studio** | Smart MT (Gemini/OpenAI/Local) + ElevenLabs Voice | Studio-grade dubbing without Gemini TTS limits |
- **Scalable 100% Local Model Ladder:**
  | Local Tier | Speech (ASR) | Translator (MT) | Persian Voice (TTS) |
  | :--- | :--- | :--- | :--- |
  | **Fast CPU** | `Whisper Tiny (q8)` | `NLLB-200 600M (q8)` | **Mana Iranian (`fa_IR-mana-medium`)** |
  | **Balanced** | `Whisper Base` | `NLLB-200 600M (q8)` | **Mana Iranian (`fa_IR-mana-medium`)** |
  | **Fluent GPU ★** | `Whisper Small (WebGPU)` | **`Gemma 2 2B` (WebLLM Sharded WebGPU)** | **Mana Iranian (`fa_IR-mana-medium`)** |
  | **Pro GPU** | `Whisper Large v3 Turbo` | **`Gemma 2 2B` (WebLLM Sharded WebGPU)** | **Mana Iranian (`fa_IR-mana-medium`)** |
- **Iranian Persian Pronunciation & Auto Speaker Gender:**
  - Real **40 MB Neural Persian Ezafe ONNX** (`abreza/persian-ezafe-albert`) + dialect-aware Iranian/Dari phonology & colloquializer.
  - Optional **Auto-Switch Male/Female Voice** (`voice-gender.ts` real-time F0 pitch detector, `<1 ms`, `0 MB`) automatically matching speaker gender across Local Piper (`Mana` ↔ `Ganji`), **Azure (`Dilara` ↔ `Farid`)**, Gemini (`Aoede` ↔ `Puck`), OpenAI (`Nova` ↔ `Onyx`), and ElevenLabs (`Rachel` ↔ `Adam`).
- **Cross-OS & Mobile Ready:** Tested automatically via GitHub Actions on **macOS, Windows, and Linux**, with mobile YouTube (`m.youtube.com`) caption support, touch-friendly Pointer Events subtitle dragging, and responsive FA (RTL) / EN (LTR) UI.

---

## Quick Start (Load in Chrome or Brave)

### Option A: Download Pre-Built Zip from GitHub Actions
1. Open the **Actions** tab on GitHub, select the latest green run, and download `avadub-chrome-extension`.
2. Unzip it to a folder.
3. Open `chrome://extensions` or `brave://extensions`, enable **Developer mode**, click **Load unpacked**, and select the unzipped folder.

### Option B: Build Locally
```bash
npm ci
npm test
npm run package
```
Then load the generated `dist/` folder via **Load unpacked**.

---

## Public Roadmap
- **Phase 1 (Complete):** Local-first browser-native engine (dual Web Workers, Silero VAD v5, Whisper WebGPU/WASM, WebLLM Gemma 2 2B/9B & NLLB-200, Neural Persian Ezafe ONNX, Mana/Ganji Iranian voices, YouTube 45s Look-Ahead, auto-pause sync, responsive FA/EN UI).
- **Phase 2 (In Progress):**
  - ✅ Per-stage BYOK Cloud APIs (Google Gemini, OpenAI, ElevenLabs), 5× batched MT, live API quota meter & 429 fallback, Iranian vs Dari separation, 16 input languages, auto speaker gender switching.
  - 🔜 Two-way microphone meeting mode, true WebSocket streaming (`Gemini Live` / `OpenAI Realtime`), custom user glossary & pronunciation dictionary.
- **Phase 3 (Future / Optional):** Optional native companion bridge (Ollama / Faster-Whisper / voice cloning), expanded target dubbing languages, and Chrome Web Store launch.

See [CONTRIBUTING.md](./CONTRIBUTING.md) and [ARCHITECTURE.md](./ARCHITECTURE.md) to collaborate.

## License

MIT
