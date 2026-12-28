<p align="center">
  <strong>English</strong> | <a href="./README.fa.md">فارسی (Persian)</a> | <a href="https://mehradmoradipour.github.io/AvaDub/"><strong>🌐 Website (GitHub Pages)</strong></a> | <a href="https://github.com/MehradMoradipour/AvaDub/releases/latest"><strong>⬇️ Latest Release</strong></a>
</p>

# AvaDub (آواداب)

**Free, open-source, 100% browser-native & local-first** real-time video translation, Persian subtitles, and AI voice dubbing extension for Chrome and Brave — with optional per-stage Bring-Your-Own-Key (BYOK) cloud APIs.

> Zero external desktop apps required. All runtime dependencies and WASM binaries live inside this repository — no external CDN scripts, no mandatory accounts, and zero middleman servers.

---

## Key Features

### Languages & Dialect Accuracy
- **16 Video Input Languages → Separated Persian Dialects & English:**
  - **Input:** Auto Detect, English, German, French, Spanish, Arabic, Turkish, Russian, Chinese, Japanese, Korean, Italian, Portuguese, Hindi, Persian (Iran), and Persian (Dari).
  - **Target Output:** **Iranian Persian (`fa-IR` / natural Tehran colloquial)**, **Afghan Dari (`fa-AF` / Kabul spoken)**, and **English**.
- **Iranian Persian Pronunciation Stack:**
  - Real **40 MB Neural Persian Ezafe ONNX** (`abreza/persian-ezafe-albert`) + dialect-aware short-vowel G2P vocalizer, Tehran colloquial verb conversion, spoken number expansion, and English tech-term transliteration.
- **A Voice for Each Person (Optional):**
  - Recognizes up to 3 people in a video by their voices with a 30 MB local model (CAM++) and gives each one a male or female voice of their own. If it finds too many people, set the number to 1, 2 or 3 in the popup, or join two entries of the same person.
  - Works with Local Piper, **Microsoft Azure**, Gemini, OpenAI and ElevenLabs voices. Azure has one male and one female voice here, so two men or two women share a voice.

### Two Translation Sources & 3 Output Modes
- **SRT Transcript Look-Ahead (0s Lag):** Passively reads YouTube full-sentence captions (`yt-bridge.js`, desktop & mobile `m.youtube.com`), pre-buffers upcoming Persian dub audio ahead of the playhead, auto-pauses briefly for the opening buffer, syncs on pause/seek/speed changes, and batches Gemini translations (5 lines per request) for 5× lower API usage.
- **Live Audio Mode (Any Website):** Uses **Silero Neural VAD v5** (639 KB ONNX) + real-time Speech Recognition on any video site (YouTube, courses, streams, podcasts).
- **3 Output Modes:** **Subtitles Only**, **Dub + Subtitles**, or **Dub Only** — plus a draggable Shadow DOM subtitle overlay (mouse & mobile touch), live font-size (`A-` / `A+`), quick mute, original-text toggle, and 1-click `.srt` export.

### Full Local AI Model Catalog (100% In-Browser WebGPU & WASM)
- **12 Local Speech-to-Text (ASR) Models:**
  - **Moonshine** (`Tiny` / `Base` English, plus `Tiny` Arabic, Japanese, Korean, Chinese — non-Whisper ONNX)
  - **Distil-Whisper** (`Small EN`)
  - **OpenAI Whisper** (`Tiny`, `Base`, `Small`, `Medium`, `Large v3 Turbo`)
- **20 Local Translator (MT) Options:**
  - **18 Sharded WebGPU LLMs via WebLLM:** `Qwen 3.5` (`0.8B`, `2B`, `4B`), `Qwen 3` (`0.6B`, `1.7B`, `4B`, `8B`), `Qwen 2.5 Instruct` (`0.5B`, `1.5B`, `3B`, `7B`), `Gemma 4 E2B`, `Gemma 3 1B`, `Gemma 2` (`2B`, `9B`), `Llama 3.2` (`1B`, `3B`), and `SmolLM3 3B` (with `/no_think` low-latency tuning).
  - **CPU/GPU Fallback:** `NLLB-200 Distilled 600M` + Chrome Built-in Translator (`0 MB`).
- **12 Local Neural Voices (Piper ONNX) + System Voice:**
  - **10 Persian / Bilingual Voices:** `Mana ★`, `Magnoliasis ★`, `ManaTTS Par`, `Haaniye`, `Reza + Ibrahim (FA+EN)`, `Ganji`, `Ganji Adabi`, `Reza Ibrahim`, `Amir`, `Gyro`.
  - **English Voices:** `HFC Female`, `Lessac`.
- **Transparent Local Storage & Download Controls:**
  - Selecting a model never starts silent background downloads. Shows exact cached size per model (`Cache API` & `OPFS`), per-model **Delete**, **Cancel / Stop Download**, and **Retry** controls.

### Mix-and-Match Per-Stage BYOK Cloud APIs & Smart Presets
Independently combine **Local** and **Cloud API** engines for Speech (ASR), Translator (MT), and Voice (TTS):
- **Microsoft Azure AI Speech Neural TTS:** Native Iranian voices **`fa-IR-DilaraNeural`** (Female) & **`fa-IR-FaridNeural`** (Male) with **500,000 free characters/month** on Azure Free F0 tier.
- **Google Gemini:** Selectable `2.5 Flash-Lite` (highest free quota), `2.5 Flash`, `2.0 Flash-Lite`, `2.0 Flash`, `2.5 Pro`, and `Gemini TTS`, with a **Live API Usage & Quota Meter** and **429 Circuit Breaker** (automatically falls back to Local Mana Iranian voice if Google's 10/day free TTS cap is hit).
- **OpenAI:** `Whisper-1`, `GPT-4o Mini`, and `TTS-1`.
- **ElevenLabs:** `Multilingual v2` built-in voices + **Custom Iranian Voice ID** input.

| 1-Click Setup Preset | Engines | Best For |
| :--- | :--- | :--- |
| **Hybrid Free ★** | Local Whisper Base + **Gemini 2.5 Flash-Lite** (5× batched) + **Local Mana Iranian TTS** | Best free quality & unlimited dubbing (avoids 10/day free Gemini TTS cap) |
| **100% Offline** | Auto-picks best local WebGPU/CPU tier (zero API keys) | 100% private in-browser dubbing with zero rate limits |
| **Gemini Full (Paid)** | Gemini ASR + Gemini MT + Gemini TTS | Zero downloads, studio Iranian/Dari voice (paid billing recommended) |
| **ElevenLabs Studio** | Smart MT (Gemini/OpenAI/Local) + ElevenLabs Voice | Studio-grade dubbing with custom Iranian voices |

### Performance, UX & Cross-OS Polish
- **Simple Toolbar Popup:** One screen with languages, output mode, a large Start/Stop button and two volume sliders (`FA` RTL & `EN` LTR).
- **Full-Tab Settings Dashboard:** Click **Settings** in the popup (or Chrome Extension Options) to open a settings page with a sidebar: general options, sound and voice, models, API keys, word list, activity and help. It follows the light or dark mode of the computer.
- **Local Session Report:** Each session records timings, model names and errors on your computer only. Save them as a JSON file under **Help & About** in the settings.
- **Fast & Lightweight Architecture:** Dual isolated Web Workers (`asr-worker` + `mt-worker` with clean heap reset on LLM switch), cached `18.3 MB` Piper phonemizer WASM/data (`~7 ms` warm per sentence), **0 background timers on idle browser tabs**, **0 idle popup polling** (push-driven state), and **VAD bypass during SRT dubbing**.
- **Cross-OS & Mobile Ready:** Tested automatically via GitHub Actions on **macOS, Windows, and Linux**, with mobile YouTube (`m.youtube.com`) and touch Pointer Events support.

---

## Quick Start (Load in Chrome or Brave)

### Option A: Download Latest Release Zip (Recommended)
1. Open **[GitHub Releases](https://github.com/MehradMoradipour/AvaDub/releases/latest)** and download `avadub-chrome-v*.zip` (automatically built & published only after all Linux, macOS, and Windows tests pass).
2. Unzip it to a folder on your computer.
3. Open `chrome://extensions` or `brave://extensions`, enable **Developer mode**, click **Load unpacked**, and select the unzipped folder.
4. AvaDub automatically checks GitHub Releases (cached every 6 hours) and displays a 1-click download alert inside the extension whenever a newer version is released.

### Option B: Build Locally
```bash
npm ci
npm test
npm run package
```
Then load the generated `dist/` folder via **Load unpacked**.

---

## Privacy & Security
- **Local-first by design:** In local mode, zero audio or subtitles ever leave your browser.
- **Direct BYOK only:** Optional API keys are stored strictly in `chrome.storage.local` and sent directly from your browser to the provider you chose (no proxy or telemetry server).
- **No external CDN scripts:** Complies strictly with Chrome Manifest V3 CSP (`script-src 'self' 'wasm-unsafe-eval'`).

---

## Versioned Roadmap (From `v0.3.0` to `v1.0.0`)

- **`v0.3.0` (Current Stable — Released):** Added **UI Typography Settings** (custom font family + Compact/Normal/Large sizing synced with the floating subtitle overlay), **Simple Real-Time Hardware & API Usage Monitor** (WebGPU/CPU, cores, live RAM heap, ASR/MT/TTS latency, live API quota), **Custom User Glossary & Pronunciation Dictionary** (`Term = Pronunciation` guiding both translation prompts and TTS), and **Multi-Speaker Local Voice Profiles** (custom Male/Female voice picks for Auto-Gender switching).
- **`v0.3.1` — Next-Gen Local Persian TTS:**
  - In-browser **Pocket-TTS Farsi v2 ONNX** (multi-session neural G2P + Flow Matching + Mimi decoder, zero espeak-ng dependency).
- **`v0.4.0` — True Real-Time Streaming & Two-Way Conversations:**
  - True bidirectional WebSocket streaming (`Gemini Live API` & `OpenAI Realtime`).
  - Two-way live meeting mode (Microphone + Tab Audio).
- **`v0.5.0` — Rust/WASM Core & Cross-OS Hardware Tuning:**
  - Rust WebAssembly audio DSP, WSOLA pitch-preserving time-stretch, and native Iranian G2P.
  - Per-OS hardware optimization & real-time resource scheduler (macOS, Windows, Linux, Mobile).
- **`v0.6.0` — Optional Native Rust Companion & Expanded Languages:**
  - Optional zero-Python Rust local companion engine (Metal / CUDA / Vulkan — Ollama / Faster-Whisper / voice cloning).
  - Expanded target dubbing languages (Arabic, Turkish, Spanish, German, French, and more).
- **`v1.0.0` — Custom Iranian Persian AI Models & Chrome Web Store:**
  - Fine-tuned Iranian Persian ASR, colloquial MT, and studio-quality voice-cloning TTS.
  - Chrome Web Store launch with silent automatic updates.

See [CONTRIBUTING.md](./CONTRIBUTING.md) and [ARCHITECTURE.md](./ARCHITECTURE.md) to collaborate.

---

## License, Third-Party Attributions & Copyright

- **AvaDub Source Code:** Licensed under the **[MIT License](./LICENSE)** (`Copyright (c) 2026 AvaDub Contributors`).
- **Bundled Third-Party Software & WASM Runtimes:** Built extension packages (`dist/`) include third-party open-source components under their respective licenses — including `@huggingface/transformers` (`Apache-2.0`), `@mlc-ai/web-llm` (`Apache-2.0`), `onnxruntime-web` (`MIT`), `@diffusionstudio/piper-wasm` (`MIT`), and **`eSpeak NG`** (`GNU GPL-3.0-or-later`, compiled inside `wasm/piper_phonemize.wasm` & `.data`).
- **Optional On-Demand AI Models:** AvaDub does **not** bundle or redistribute AI model weights. Models are downloaded directly by the user from Hugging Face under each upstream model's own license (e.g., MIT for Whisper/Moonshine EN/Silero VAD, Apache-2.0 for Qwen 3/3.5/SmolLM3, Gemma Terms of Use, Llama 3.2 Community License, CC-BY-NC-4.0 for NLLB-200, and per-voice Piper licenses).
- **Full Attributions:** See **[THIRD_PARTY_LICENSES.md](./THIRD_PARTY_LICENSES.md)** (also included inside every release `.zip`).
- **Trademarks & Media Copyright:** AvaDub is an independent open-source project and is not affiliated with Google, YouTube, Brave, Microsoft, OpenAI, ElevenLabs, Meta, Alibaba Cloud, Hugging Face, Useful Sensors, or Rhasspy. All trademarks belong to their respective owners. Users are responsible for respecting applicable media copyrights and website/API Terms of Service.
