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
  - Three small voices, Parisa, Mana and a man, share one **48 MB** model (tiny-ava v2). It reads whole sentences, and AvaDub corrects how it says spoken forms such as می‌خوام and رفتم.
  - Translations become everyday Persian before the voice speaks: می‌شوند is می‌شن, خوب است is خوبه, خواهم کرد is می‌کنم.
  - The older Piper voices use a real **40 MB Neural Persian Ezafe ONNX** (`abreza/persian-ezafe-albert`) + dialect-aware short-vowel G2P vocalizer, Tehran colloquial verb conversion, spoken number expansion, and English tech-term transliteration.
- **A Voice for Each Person (Optional):**
  - Recognizes up to 3 people in a video by their voices with a 30 MB local model (CAM++) and gives each one a male or female voice of their own. If it finds too many people, set the number to 1, 2 or 3 in the popup, or join two entries of the same person.
  - Works with Local Piper, **Microsoft Azure**, Gemini, OpenAI and ElevenLabs voices. Azure has one male and one female voice here, so two men or two women share a voice.

### Two Translation Sources & 3 Output Modes
- **SRT Transcript Look-Ahead (0s Lag):** Passively reads YouTube full-sentence captions (`yt-bridge.js`, desktop & mobile `m.youtube.com`), pre-buffers upcoming Persian dub audio ahead of the playhead, auto-pauses briefly for the opening buffer, syncs on pause/seek/speed changes, and batches Gemini translations (5 lines per request) for 5× lower API usage.
- **Live Audio Mode (Any Website):** Uses **Silero Neural VAD v5** (639 KB ONNX) + real-time Speech Recognition on any video site (YouTube, courses, streams, podcasts).
- **3 Output Modes:** **Subtitles Only**, **Dub + Subtitles**, or **Dub Only** — plus a draggable Shadow DOM subtitle overlay (mouse & mobile touch), live font-size (`A-` / `A+`), quick mute, original-text toggle, and 1-click `.srt` export.

### Local AI Models (100% In-Browser, WebGPU & WASM)
- **Short list, tested for Persian:** the settings show the models that did well in our tests. The rest are marked as experimental.
- **Translation (MT):**
  - **Mozilla English → Persian** (`15 MB`, part of the extension): runs on any processor, no download, about 20 ms per sentence in our test. Other spoken languages go through English with one small extra model (`15–38 MB`).
  - **Gemma 4 E2B** (`2.8 GB`, WebLLM): more natural spoken Persian. Needs a good graphics card.
  - **NLLB-200 Distilled 600M** (`895 MB`): accurate on the processor, but slow (a few seconds per sentence).
  - Experimental (**Show Experimental Models** in the settings): Gemma 2 and 3, Qwen 2.5, 3 and 3.5, for graphics cards of every size.
- **Speech recognition (ASR):** `Whisper` (`Base`, `Small`, `Large v3 Turbo`) and `Moonshine Base` for English. Experimental: `Whisper Tiny` and `Medium`, `Distil-Whisper`, `Moonshine` for Arabic, Japanese, Korean and Chinese. It is loaded only for videos without captions.
- **Voice (TTS):** 3 Persian voices in one small model (tiny-ava v2), 10 more Persian and 6 English voices (Piper ONNX), plus the voice of the system.
- **Add your own model:** paste a Hugging Face link in the settings. No other app is needed. AvaDub checks the files first and says why a model cannot run in a browser. It takes Piper voices, Whisper and Moonshine as ONNX, NLLB-style translators as ONNX, and language models in MLC format.
- **Clear downloads:** choosing a model never starts a hidden download. The settings show the size of each model on disk, with buttons to delete, cancel and retry.
- **Translation log for testing models (developer mode):** writes one JSON file per video with the original line, the translation, the model and the time, into `Downloads/AvaDub`. The same lines can be run through other models to compare them. Nothing leaves the computer.

### Mix-and-Match Per-Stage BYOK Cloud APIs & Smart Presets
Independently combine **Local** and **Cloud API** engines for Speech (ASR), Translator (MT), and Voice (TTS):
- **Microsoft Azure AI Speech Neural TTS:** Native Iranian voices **`fa-IR-DilaraNeural`** (Female) & **`fa-IR-FaridNeural`** (Male) with **500,000 free characters/month** on Azure Free F0 tier.
- **Google Gemini:** Selectable `3.5 Flash-Lite`, `3.8 Flash` and two `3.8 TTS` voice models (`2.5 Flash-Lite`, `Flash` and `Pro` for accounts that used them before), with a **Live API Usage & Quota Meter** and **429 Circuit Breaker**. At the daily TTS limit, AvaDub uses the default local voice only if it is already installed. Otherwise, choose a local voice in Models to continue dubbing.
- **OpenAI:** `Whisper-1`, `GPT-4o Mini`, and `TTS-1`.
- **ElevenLabs:** `Multilingual v2` built-in voices + **Custom Iranian Voice ID** input.

| Setup | Engines | Best For |
| :--- | :--- | :--- |
| **Auto ★** | Tests this computer (memory, graphics card, a short speed test) and takes the best local models that keep up with the video. Drops to the small translator when memory gets low | Everyone |
| **Light** | Mozilla translator + Parisa voice, all on the processor | Any laptop |
| **Better Translation** | Gemma 4 E2B + Parisa voice | Computers with a good graphics card |
| **Subtitles Only** | Mozilla translator, no voice | Very old laptops |
| **Level: Ultra Light** | Whisper Tiny + Mozilla translator + Parisa voice | Old laptops with little memory |
| **Level: Balanced** | Whisper Base + NLLB-200 + Parisa voice | 8 GB of memory, no graphics card |
| **Level: High Quality** | Whisper Small + Gemma 2 2B + Parisa voice | Graphics card and 8 GB of memory |
| **Level: Maximum Quality** | Whisper Large v3 Turbo + Gemma 4 E2B + Parisa voice | Fast graphics card and 16 GB of memory |
| **Advanced: with an API key** | Gemini for the translation, Gemini for everything, or the ElevenLabs voice | People who already have a key |

### Performance, UX & Cross-OS Polish
- **Simple Toolbar Popup:** One screen with languages, output mode, a large Start/Stop button and two volume sliders (`FA` RTL & `EN` LTR).
- **Full-Tab Settings Dashboard:** Click **Settings** in the popup (or Chrome Extension Options) to open a settings page with a sidebar: general options, sound and voice, models, API keys, word list, activity and help. It follows the light or dark mode of the computer.
- **Local Session Report:** AvaDub keeps up to 50 sessions on your computer. **Help & About → Save Session Report** exports timing, device details, language settings, public model names and error categories. The export replaces private model names with `custom` and omits error messages, including those from older sessions. Review the file before sharing.
- **Fast & Lightweight Architecture:** Dual isolated Web Workers (`asr-worker` + `mt-worker` with clean heap reset on LLM switch), cached `18.3 MB` Piper phonemizer WASM/data (`~7 ms` warm per sentence), **0 background timers on idle browser tabs**, **0 idle popup polling** (push-driven state), and **VAD bypass during SRT dubbing**.
- **Cross-OS & Mobile Ready:** Tested automatically via GitHub Actions on **macOS, Windows, and Linux**, with mobile YouTube (`m.youtube.com`) and touch Pointer Events support.

---

## Quick Start (Load in Chrome or Brave)

### Option A: Download Latest Release Zip (Recommended)
1. Open **[GitHub Releases](https://github.com/MehradMoradipour/AvaDub/releases/latest)** and download `avadub-chrome-v*.zip` (automatically built & published only after all Linux, macOS, and Windows tests pass).
2. Unzip it to a folder on your computer.
3. Open `chrome://extensions` or `brave://extensions`, enable **Developer mode**, click **Load unpacked**, and select the unzipped folder.
4. Opening the popup or settings checks GitHub Releases and caches the result for 30 minutes. Under **Settings → Help & About**, you can allow a fresh check at browser startup and one silent notification per new release. Clicking it opens settings. For an unpacked installation, download the ZIP, extract it into the extension folder and click **Reload** in the browser's extensions page. Commits on `develop` do not trigger updates.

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
- **Remove a key** by clearing its field in **Settings → API Keys** and leaving the field to save. Reopen Settings to confirm the field is empty.
- **Support reports** open a blank GitHub issue. **Copy Log** copies a technical summary with event categories and measurements. The detailed log stays in the extension. **Clear Log** clears that log only. Session history and developer-mode translation files are separate. Translation files can contain video titles and dialogue.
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
- **Bundled Third-Party Software & WASM Runtimes:** Built extension packages (`dist/`) include third-party open-source components under their respective licenses — including `@huggingface/transformers` (`Apache-2.0`), `@mlc-ai/web-llm` (`Apache-2.0`), `onnxruntime-web` (`MIT`), `@diffusionstudio/piper-wasm` (`MIT`), `fxtranslate` (`MPL-2.0`, compiled inside `wasm/translator.wasm`), and **`eSpeak NG`** (`GNU GPL-3.0-or-later`, compiled inside `wasm/piper_phonemize.wasm` & `.data`).
- **AI Models:** Built packages include one small model, Mozilla's English → Persian translator (`MPL-2.0`). All other models are optional: the user downloads them directly from Hugging Face or Mozilla under each model's own license (e.g., MIT for Whisper/Moonshine EN/Silero VAD, the Gemma terms, CC-BY-NC-4.0 for NLLB-200, CC-BY-4.0 for tiny-ava, and per-voice Piper licenses). Voices powered by [tiny-ava](https://huggingface.co/mehdi-hf/tiny-ava) (Mehdi Allahyari / OncillaAI).
- **Full Attributions:** See **[THIRD_PARTY_LICENSES.md](./THIRD_PARTY_LICENSES.md)** (also included inside every release `.zip`).
- **Trademarks & Media Copyright:** AvaDub is an independent open-source project and is not affiliated with Google, YouTube, Brave, Microsoft, OpenAI, ElevenLabs, Meta, Alibaba Cloud, Hugging Face, Useful Sensors, or Rhasspy. All trademarks belong to their respective owners. Users are responsible for respecting applicable media copyrights and website/API Terms of Service.
