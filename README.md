# AvaDub (آواداب)

Free, open-source, **100% browser-native & local-first** real-time audio translation, Persian subtitles, and voice dubbing extension for Chrome and Brave.

> Zero external apps required. All runtime dependencies and WASM binaries live strictly inside this repository—no external CDN scripts, no mandatory accounts, and no audio sent to third-party servers in Local Mode.

---

## Features

- **3 Local Output Modes:** **Persian Subtitles Only** (fastest), **Dub + Subtitles**, or **Audio Dub Only**—audio-first via Whisper across any video tab (YouTube, courses, streams, podcasts).
- **Off-Thread AI Web Worker:** Heavy Whisper, WebGPU LLM / NLLB, and Piper ONNX inference runs inside a dedicated Web Worker (`ai-worker.js`) so tab audio stays smooth without stuttering or freezing.
- **Full Scalable Browser-Native Model Ladder** (from low-end CPU laptops to high-end WebGPU PCs/Macs, plus individual model pickers):
  | Preset | Speech-to-Text (ASR) | In-Browser Translator (MT) | Persian Voice (TTS) |
  | :--- | :--- | :--- | :--- |
  | **Light (CPU)** | `Whisper Tiny (q8)` | `NLLB-200 Distilled 600M (q8)` | Browser / OS Voice (0 MB) |
  | **Balanced (Default)** | `Whisper Base` | **`Gemma 3 1B Instruct` (WebGPU `q4f16`)** | **Piper Mana Persian (`fa_IR-mana-medium`)** |
  | **High (GPU / Apple Silicon)** | `Whisper Small` | **`Qwen 2.5 1.5B Instruct` (WebGPU `q4f16`)** | **Piper Mana / Ganji / Reza Ibrahim** |
  | **Max (High-End GPU)** | `Whisper Large v3 Turbo` | **`Qwen 2.5 3B Instruct` (WebGPU `q4f16`)** | **Piper Mana / Ganji / Reza Ibrahim** |
- **Auto-Pause & Smart Video Sync:** Automatically pauses `<video>` while local models load/warm up and resumes when ready, plus optional smart-sync pause during dubbed speech to prevent overlap.
- **Transparent Model & Storage Manager:** Shows exact cached status, disk usage (MB), storage location (`Cache API: transformers-cache` & `OPFS: avadub-piper`), per-model delete, and clear-all.
- **Bilingual UI (Persian RTL / English LTR)** + **Built-in Dev Logs & 1-Click GitHub Bug Reporter**.

---

## Quick Start (Load in Chrome or Brave)

### Option A: Download Pre-Built Zip from GitHub Actions / Releases
1. Open the **Actions** tab (or **Releases**) on GitHub and download `avadub-chrome-*.zip`.
2. Unzip it to a folder.
3. Open `chrome://extensions` or `brave://extensions`, enable **Developer mode**, click **Load unpacked**, and select the unzipped folder.

### Option B: Build Locally
```bash
npm ci
npm test
npm run build
```
Then load the generated `dist/` folder via **Load unpacked**.

---

## Public Roadmap
- **Phase 1 (Current):** Local-first browser-native engine (scalable WebGPU/WASM ASR, WebGPU LLM & NLLB translators, Persian neural voices, auto-pause sync, diagnostics).
- **Phase 2 (Next):** Optional BYOK Cloud APIs (**Google Gemini Live Translate**, **ElevenLabs Streaming TTS**, **OpenAI-compatible endpoints**) + two-way microphone mode for live calls.
- **Phase 3 (Future / Optional):** Optional native companion server (Ollama / Faster-Whisper) for power users who want larger local models beyond browser memory limits.

See [CONTRIBUTING.md](./CONTRIBUTING.md) and [ARCHITECTURE.md](./ARCHITECTURE.md) to collaborate.

## License

MIT
