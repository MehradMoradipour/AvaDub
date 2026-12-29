# Third-Party Licenses, Model Attributions & Copyright Notices

AvaDub's original source code (`src/`, `public/`, `scripts/`, `tests/`) is licensed under the **MIT License** (see [LICENSE](./LICENSE)).

This document lists the licenses and copyright attributions for:
1. **Bundled Runtime Libraries & WASM Binaries** and one small translation model, shipped inside built extension releases (`dist/`).
2. **Optional On-Demand Local AI Models** downloaded directly by the user from Hugging Face or Mozilla into local browser storage (`Cache API` / `OPFS`) — **not redistributed inside this repository or extension zip**.
3. **Optional Cloud APIs & Trademarks**.

---

## 1. Bundled Runtime Dependencies (Shipped in `dist/`)

| Component | Author / Copyright | License | Source / Notes |
| :--- | :--- | :--- | :--- |
| **`@huggingface/transformers`** (`^4.4.0`) | Hugging Face, Inc. | **Apache-2.0** | https://github.com/huggingface/transformers.js — uses the ONNX Runtime Web WebGPU build (`wasm/transformers/`). |
| **`@mlc-ai/web-llm`** (`^0.2.89`) | MLC AI / WebLLM Contributors | **Apache-2.0** | https://github.com/mlc-ai/web-llm — sharded WebGPU LLM runtime. |
| **`onnxruntime-web`** (`^1.21.0`) | Microsoft Corporation | **MIT** | https://github.com/microsoft/onnxruntime — WASM runtime (`wasm/ort/`) used for Piper TTS, Silero VAD, and Neural Ezafe. |
| **`@diffusionstudio/piper-wasm`** (`^1.0.0`) | Konstantin Paulus / Rhasspy Piper Contributors | **MIT** (wrapper) | https://github.com/diffusion-studio/piper-wasm & https://github.com/rhasspy/piper |
| **`fxtranslate`** (`0.5.1`, compiled inside `wasm/translator.wasm`) | fxtranslate contributors | **MPL-2.0** | https://crates.io/crates/fxtranslate — unmodified. AvaDub's own wrapper is in `native/translator/`. |
| **Mozilla English → Persian translation model** (`models/en-fa/`) | Mozilla | **MPL-2.0** | https://github.com/mozilla/firefox-translations-models — unmodified files from Mozilla's model storage, downloaded by `scripts/fetch-translation-model.mjs`. |
| **`eSpeak NG`** (compiled inside `wasm/piper_phonemize.wasm` & `wasm/piper_phonemize.data`) | eSpeak NG Contributors | **GNU GPL-3.0-or-later** | https://github.com/espeak-ng/espeak-ng — **Copyleft Notice:** Distributed builds containing `wasm/piper_phonemize.wasm` and `wasm/piper_phonemize.data` include `eSpeak NG` under GPL-3.0. Corresponding upstream source is publicly available at the linked repositories. |

### Build & Test Tooling (`devDependencies`, Not Shipped in `dist/`)

- **`vite`** (`MIT`), **`vitest`** (`MIT`), **`typescript`** (`Apache-2.0`), **`jsdom`** (`MIT`), **`@types/chrome`** (`MIT`), **`@types/node`** (`MIT`).

---

## 2. Optional On-Demand Local AI Models (Downloaded by User at Runtime)

Apart from the small translation model above, AvaDub does **not** bundle or redistribute AI model weights. When a user explicitly downloads a local model, the browser fetches it directly from the upstream repository into local browser storage. Users are responsible for complying with the license of any model they choose to download:

### Speech Recognition (ASR)
| Model Family | Upstream Repository | License |
| :--- | :--- | :--- |
| **OpenAI Whisper** (`tiny`, `base`, `small`, `medium`, `large-v3-turbo`) | `onnx-community/whisper-*`, `Xenova/whisper-medium` (from `openai/whisper`) | **MIT** |
| **Distil-Whisper** (`distil-small.en`) | `onnx-community/distil-small.en` (Hugging Face) | **MIT** |
| **Moonshine** (`tiny-ONNX`, `base-ONNX` EN) | `onnx-community/moonshine-*-ONNX` (Useful Sensors) | **MIT** |
| **Moonshine Multilingual** (`tiny-{ar,ko}-ONNX`, `base-{ja,zh}-ONNX`) | `onnx-community/moonshine-*-ONNX` (Useful Sensors) | **Moonshine Community License** (see upstream model card for commercial restrictions) |

### Machine Translation (MT)
| Model Family | Upstream Origin / MLC Builds | License |
| :--- | :--- | :--- |
| **Mozilla Firefox Translations** (13 languages into English) | https://github.com/mozilla/firefox-translations-models | **MPL-2.0** |
| **Google Gemma 4** (`gemma-4-E2B-it`) | Google LLC (`mlc-ai/*`) | **Apache-2.0** |
| **Google Gemma 2** (`gemma-2-2b-it`, `gemma-2-9b-it`) | Google LLC (`mlc-ai/*`) | **Gemma Terms of Use** (https://ai.google.dev/gemma/terms) |
| **Meta NLLB-200 Distilled 600M** | `Xenova/nllb-200-distilled-600M` (Meta AI) | **CC-BY-NC-4.0** (Non-Commercial — see upstream model card) |

### Models Added by the User
A model that the user adds with a link comes under the license of its own repository. AvaDub does not check that license.

### Voice Activity Detection, Persian G2P & Neural Voices (TTS)
| Model / Voice | Upstream Repository | License |
| :--- | :--- | :--- |
| **Silero VAD v5** | `onnx-community/silero-vad` (Silero Team) | **MIT** |
| **3D-Speaker CAM++** (`speech_campplus_sv_en_voxceleb_16k`) | `csukuangfj/speaker-embedding-models` (from `modelscope/3D-Speaker`, Alibaba) | **Apache-2.0** |
| **Persian Ezafe ALBERT** | `abreza/persian-ezafe-albert` | See upstream Hugging Face repository license |
| **tiny-ava v2** (Parisa, Mana, Persian Man) | `mehdi-hf/tiny-ava` | **CC-BY-4.0**. Powered by tiny-ava (Mehdi Allahyari / OncillaAI), https://huggingface.co/mehdi-hf/tiny-ava |
| **persian-g2p-tiny** (reads Persian for tiny-ava) | `mehdi-hf/persian-g2p-tiny`, ONNX files from the Space `mehdi-hf/tiny-ava-demo` | **MIT** |
| **English word list for tiny-ava** | Space `mehdi-hf/tiny-ava-demo` (`assets/lexicon_en.tsv`) | The Space is **CC-BY-4.0** and names no other source for the list |
| **Rhasspy Piper Voices** (`magnoliasis`, `ganji`, `ganji_adabi`, `reza_ibrahim`, `amir`, `gyro`, `hfc_female`, `lessac`, `kristin`, `joe`, `norman`, `john`) | `rhasspy/piper-voices` | Per-voice open license (MIT / CC-BY / CC0 — see each voice's `MODEL_CARD` in `rhasspy/piper-voices`) |
| **Community Persian Piper Voices** (`fa_IR-mantatts-par`, `fa-haaniye_low`, `fa_en-rezahedayatfar-ibrahimwalk-medium`) | `kiarashQ/fa-ir-tts-piper-ar-mantatts-v1`, `csukuangfj/vits-piper-fa-haaniye_low`, `mah92/Reza-And-Ibrahim-FA_EN-Piper-TTS-Model` | Subject to each upstream Hugging Face repository's license & model card |

---

## 3. Trademarks, Cloud APIs & Content Copyright Notice

- **Trademarks:** AvaDub is an independent open-source project and is **not affiliated with, endorsed by, or sponsored by** Google LLC (Chrome, YouTube, Gemini, Gemma), Brave Software, Microsoft Corporation (Azure), OpenAI, ElevenLabs, Meta Platforms, Hugging Face, Useful Sensors, or Rhasspy. All product names, logos, and brands are property of their respective owners.
- **Bring-Your-Own-Key (BYOK) Cloud APIs:** Cloud API integrations are optional and disabled by default. When enabled, API calls go directly from the user's browser to the provider using the user's own API key under that provider's Terms of Service.
- **Media & Subtitle Copyright:** AvaDub processes tab audio and on-page captions locally on the user's device solely for real-time accessibility and personal translation. AvaDub does not scrape, store on external servers, or redistribute copyrighted media or subtitle tracks. Users are responsible for complying with applicable copyright laws and website Terms of Service.
