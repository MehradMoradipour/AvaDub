# AvaDub Architecture

AvaDub is a **Chrome/Brave Manifest V3** extension designed to keep audio I/O smooth by isolating all heavy local AI compute across **two dedicated Web Workers** (`asrWorker` and `mtWorker`) while supporting optional per-stage BYOK cloud APIs.

```mermaid
flowchart LR
  Quick["quick.html / quick.ts\n(Toolbar popup: languages, output,\nStart/Stop, volumes, status)"] <--> SW
  Popup["popup.html / popup.ts\n(Settings page: General, Sound, Models,\nAPI Keys, Word List, Activity, Help)"] <--> SW["service-worker.ts\n(Tab Capture, State Sync,\nSettings Persistence)"]
  SW <--> Offscreen["offscreen.html / offscreen.ts\n(AudioContext, Silero VAD v5, F0 Gender,\n45s Look-Ahead Scheduler, 429 Breaker,\nPlayback Queue, Piper Phonemizer)"]
  Offscreen <--> AsrW["asrWorker (ai-worker.ts)\n(Whisper WebGPU/WASM)"]
  Offscreen <--> MtW["mtWorker (ai-worker.ts)\n(WebLLM Gemma 2 / NLLB-200,\nEzafe ALBERT ONNX, Piper VITS)"]
  Offscreen <--> Cloud["BYOK Cloud Adapters\n(Gemini 2.5 Batch/TTS,\nOpenAI, ElevenLabs)"]
  SW <--> Content["content.js (overlay.ts)\n(Shadow DOM RTL Subtitles,\nOn-Video Controls, Video Sync)"]
  YtBridge["yt-bridge.js (MAIN world)\n(Passive /api/timedtext Capture)"] --> Content
```

## Module Ownership Map

| Directory / File | Responsibility |
| :--- | :--- |
| `src/popup/quick.*` | Toolbar popup on one screen: languages, output mode, Start/Stop, dub and original volume, one plain status line (`src/shared/status-text.ts`) |
| `src/popup/popup.*` | Settings page in its own tab, with a sidebar of 7 panes: General, Sound & Voice, Models, API Keys, Word List, Activity, Help & About. It draws the setup list from `src/shared/presets.ts` |
| `src/popup/ui.*`, `store.ts`, `typography.ts` | Shared by both pages: colors for light and dark mode, controls, and the settings and state they show. In the HTML, `data-t` names the text of an element and `data-setting` the setting of a control |
| `src/background/service-worker.ts` | MV3 lifecycle, state restore after the browser stopped the worker (every event waits for it), `tabCapture` stream acquisition/recovery, MAIN-world `yt-bridge.js` injection on open tabs, state & settings persistence |
| `src/offscreen/offscreen.ts` | Persistent `AudioContext`, `AudioWorklet`, Silero VAD v5, 45s YouTube SRT look-ahead + 5× batch Gemini MT, 429 circuit breaker + local fallback, auto speaker gender voice switching, cinema audio ducking |
| `src/offscreen/lookahead-scheduler.ts` | Pre-render buffer, playhead sync, rewind RAM cache, seek/pause/rate handling |
| `src/offscreen/ai-worker.ts` | Isolated off-thread inference for Whisper, WebLLM Gemma 2, NLLB-200, Neural Ezafe ALBERT ONNX, and Piper VITS ONNX |
| `src/engines/` | Pluggable engines: `local-asr.ts`, `local-translator.ts`, `local-tts.ts`, `local-ezafe.ts`, `gemini-engine.ts`, `cloud-providers.ts`, `model-cache.ts` |
| `src/audio/` | Pure audio DSP: `silero-vad.ts`, `vad-chunker.ts` (16 kHz resampler + hysteresis + auto-fit rate), `voice-gender.ts` (autocorrelation F0 Male/Female detector), `playback-queue.ts` |
| `src/content/` & `public/yt-bridge.js` | Isolated Shadow DOM RTL/LTR floating subtitle overlay, on-video mini bar, `<video>` sync, passive YouTube `/api/timedtext` `json3` bridge |
| `src/shared/` | Shared types & 16 languages (`types.ts`), tiers & Gemini catalogs (`tiers.ts`), Iranian vs Dari G2P/colloquializer (`persian.ts`, `persian-g2p.ts`), dialect-locked prompts (`prompts.ts`), FA/EN i18n (`i18n.ts`), SRT/VTT exporter, transcript parser, diagnostic ring logger |
| `scripts/` | MV3 bundle & CSP verifier (`verify-dist.mjs`), `.zip` packager (`zip-dist.mjs`), PNG icon generator |

## Start of a Session
1. Translation and voice models load first. On YouTube the app waits up to 6 seconds for the captions of the video.
2. With captions, the look-ahead scheduler prepares the lines and speech recognition is not loaded.
3. Without captions, or on other websites, the speech recognition model loads and the app listens to the tab audio.
4. A line that fails twice is skipped, so one bad line cannot stop the dub.

## Session Log
`src/shared/session-log.ts` records one entry per session: app version, hardware, chosen models, model load time, time per step (median and 95th percentile), seconds buffered ahead, and the number of spoken, skipped and late lines. The last 50 sessions stay in `chrome.storage.local` on the user's computer. They hold no video title, address, text or API key, and nothing is sent anywhere. The pane `Help & About` saves them as a JSON file.

## Local Storage Layout (Inside Browser Sandbox)
- **Whisper & NLLB-200 weights (ONNX):** Browser Cache API (`transformers-cache`)
- **WebLLM Gemma 2 sharded WebGPU weights:** Browser Cache API (`webllm/model`, `webllm/config`, `webllm/wasm`)
- **Piper Voices (ONNX + JSON):** Browser OPFS (`avadub-piper/`)
- **Silero VAD v5 & Persian Ezafe ALBERT ONNX:** Browser OPFS (`avadub-vad/`, `avadub-g2p/`)
- **API Keys (BYOK):** `chrome.storage.local` (never transmitted except directly to the selected provider API)
- **Bundled WASM Binaries (zero CDN):** `dist/wasm/transformers/`, `dist/wasm/ort/`, `dist/wasm/piper_phonemize.*`
