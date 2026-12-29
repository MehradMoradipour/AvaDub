# AvaDub Architecture

AvaDub is a **Chrome/Brave Manifest V3** extension designed to keep audio I/O smooth by isolating all heavy local AI compute across **two dedicated Web Workers** (`asrWorker` and `mtWorker`) while supporting optional per-stage BYOK cloud APIs.

```mermaid
flowchart LR
  Quick["quick.html / quick.ts\n(Toolbar popup: languages, output,\nStart/Stop, volumes, status)"] <--> SW
  Popup["popup.html / popup.ts\n(Settings page: General, Sound, Models,\nAPI Keys, Word List, Activity, Help)"] <--> SW["service-worker.ts\n(Tab Capture, State Sync,\nSettings Persistence)"]
  SW <--> Offscreen["offscreen.html / offscreen.ts\n(AudioContext, Silero VAD v5, Voice per Speaker,\n45s Look-Ahead Scheduler, 429 Breaker,\nPlayback Queue, Piper Phonemizer)"]
  Offscreen <--> AsrW["asrWorker (ai-worker.ts)\n(Whisper WebGPU/WASM)"]
  Offscreen <--> MtW["mtWorker (ai-worker.ts)\n(Mozilla translator, WebLLM Gemma 4,\nNLLB-200, tiny-ava voices, Ezafe ALBERT ONNX,\nPiper VITS)"]
  Offscreen <--> Cloud["BYOK Cloud Adapters\n(Gemini Batch/TTS,\nOpenAI, ElevenLabs)"]
  SW <--> Content["content.js (content.ts)\n(Shadow DOM RTL Subtitles,\nOn-Video Controls, Video Sync)"]
  YtBridge["yt-bridge.js (MAIN world)\n(Passive /api/timedtext Capture)"] --> Content
```

## Module Ownership Map

| Directory / File | Responsibility |
| :--- | :--- |
| `src/popup/quick.*` | Toolbar popup on one screen: languages, output mode, Start/Stop, dub and original volume, number of speakers, one plain status line (`src/shared/status-text.ts`) |
| `src/popup/popup.*` | Settings page in its own tab, with a sidebar of 7 panes: General, Sound & Voice, Models, API Keys, Word List, Activity, Help & About. It draws the setup list from `src/shared/models/presets.ts` |
| `src/pages/settings/panes.ts`, `model-choice.ts`, `preset-list.ts`, `downloads.ts`, `activity.ts` | Parts of the settings page: which pane is open, the model or service for each step, the ready setups, missing and stored models, and the current work with usage and log |
| `src/pages/settings/auto-card.ts`, `own-models.ts`, `developer.ts`, `page.ts` | Parts of the settings page: the Auto test and its result, models added with a link, the translation log with the model comparison, and the helpers that all panes share |
| `src/pages/common/live.ts`, `banners.ts` | On both pages: the last lines and what the app does now, and the messages about the first download and new versions |
| `src/popup/ui.*`, `store.ts`, `typography.ts` | Shared by both pages: colors for light and dark mode, controls, and the settings and state they show. In the HTML, `data-t` names the text of an element and `data-setting` the setting of a control |
| `src/background/service-worker.ts` | Wakes up for each event, restores the state first (the browser stops this script often) and refuses what a website may not ask |
| `src/background/messages.ts`, `state.ts`, `settings.ts` | What each message does; the state the pages show and the badge; the saved settings and the change of older ones |
| `src/background/dub-session.ts`, `engine-page.ts`, `video-tab.ts`, `save-logs.ts` | Start and stop with `tabCapture` and its recovery; the hidden page of the engine; messages, sound and captions of the video tab (`yt-bridge.js`); the lines for the export and the saved logs |
| `src/offscreen/offscreen.ts`, `engine.ts` | The dub engine in a hidden page. `offscreen.ts` only receives the messages of the extension itself. `engine.ts` creates the parts below and holds what all of them share: the settings, the tab and the number of the running dub |
| `src/offscreen/session.ts`, `capture/tab-sound.ts` | Start and end of a dub, captions or listening, changed settings. `AudioContext`, `AudioWorklet`, Silero VAD v5, low original sound during the dub |
| `src/offscreen/dub/` | With captions: `prepare-lines.ts` (45 s look-ahead, 5× batch Gemini MT, one clip per voice and line), `play-lines.ts` (every line on time, smart pause), `lookahead-scheduler.ts` (which line is next, what is ready). Without captions: `live-dub.ts`. For both: `translate.ts`, `speak.ts`, `phonemes.ts` (sounds for the Piper voices), `source-language.ts`, `watched-video.ts` (position and speed of the video) |
| `src/offscreen/models/` | `worker-channel.ts` (connection to a worker), `load-models.ts` (load, download, cancel), `model-memory.ts` (hardware, stored models, release after 5 minutes, crash of a model), `online-limits.ts` (429 pause of Gemini, local voice at its daily limit) |
| `src/offscreen/voices/` | `voice-director.ts` decides who speaks and which voice this person gets in the dub. `voice-choice.ts` gets these voices and the speaker model ready |
| `src/offscreen/tools/` | The Auto setup (`auto-test.ts`, `auto-setup.ts`, `graphics-speed.ts`), the comparison of translation models, the voice sample and the example |
| `src/offscreen/report.ts`, `logs.ts` | State, live numbers and log for the pages. Session log and translation log |
| `src/workers/speaker-worker.ts` | Voice prints from the CAM++ speaker model, in a worker of its own |
| `src/workers/ai-worker.ts` | Isolated off-thread inference for Whisper, the Mozilla translator, WebLLM language models, NLLB-200, the tiny-ava voices, Neural Ezafe ALBERT ONNX, and Piper VITS ONNX |
| `native/translator/` | Small Rust wrapper around `fxtranslate`. `build.sh` compiles it to `public/wasm/translator.wasm`, which is committed, so a normal build needs no Rust |
| `src/engines/` | Pluggable engines: `local-asr.ts`, `local-translator.ts`, `firefox-translator.ts`, `local-tts.ts`, `ava-voice.ts` (the small Persian voices), `local-ezafe.ts`, `local-speaker.ts`, `gemini-engine.ts`, `cloud-providers.ts`, `mimic-voice.ts` (voices in the Mimic 3 format), `patient-fetch.ts` (asks a busy model host again), `model-cache.ts`, `model-link.ts` (checks the link of a model that the user adds), `opfs.ts` (kept model files) |
| `src/audio/` | Pure audio DSP: `silero-vad.ts`, `vad-chunker.ts` (16 kHz resampler + hysteresis + auto-fit rate), `voice-gender.ts` (autocorrelation F0 Male/Female detector), `speaker-features.ts` + `speaker-tracker.ts` (tell people apart by their voice prints), `audio-history.ts` (last 10 s of video sound), `playback-queue.ts` |
| `src/content/` & `public/yt-bridge.js` | The part on the video page: `content.ts` receives the messages, `subtitle-box.ts` and `subtitle-style.ts` show the subtitles and buttons (Shadow DOM, RTL/LTR, can be moved), `video.ts` reports position and speed of the `<video>` and pauses it, `youtube.ts` gets the captions through the `/api/timedtext` `json3` bridge and notices the next video |
| `src/shared/` | Shared types & 16 languages (`types.ts`), model lists (`tiers.ts`), setups (`presets.ts`), Mozilla's language pairs (`firefox-models.ts`), translation log (`translation-log.ts`), Iranian vs Dari G2P/colloquializer (`persian.ts`, `persian-g2p.ts`), dialect-locked prompts (`prompts.ts`), FA/EN i18n (`i18n.ts`), SRT/VTT exporter, transcript parser, diagnostic ring logger |
| `scripts/` | Download of the built-in translation model (`fetch-translation-model.mjs`), MV3 bundle & CSP verifier (`verify-dist.mjs`), `.zip` packager (`zip-dist.mjs`), PNG icon generator |

## Start of a Session
1. Translation and voice models load first. On YouTube the app waits up to 6 seconds for the captions of the video.
2. With captions, the look-ahead scheduler prepares the lines and speech recognition is not loaded.
3. Without captions, or on other websites, the speech recognition model loads and the app listens to the tab audio.
4. A line that fails twice is skipped, so one bad line cannot stop the dub.

## A Voice for Each Person
1. Lines are prepared up to 45 s before they play, when nobody knows yet who will say them. So a line gets one clip for each likely voice, not one voice in advance.
2. When the line plays, `voice-director.ts` listens to its first 1.2 s, makes a voice print and plays the clip of the person it recognizes. The dub therefore starts a little later than the line. While only one person speaks, it starts at once.
3. After 2 s of the line, the person is remembered. The pitch decides between the male and the female voices.
4. `speakerCount` limits how many people it may find. `OFFSCREEN_MERGE_SPEAKERS` joins two entries of the same person. Both belong to one video: the next video starts with `auto`.
5. Without the speaker model (30 MB), only the pitch decides. Without captions, the finished piece of speech is used instead of its first second.

## Persian Speech
1. `src/shared/persian/spoken-persian.ts` turns written Persian into everyday Persian. One table of verbs gives the spoken forms and their sounds.
2. Parisa, Mana and the man (`src/engines/local/ava-voice.ts`): the text goes to the worker, a small reading model gives one group of sounds for each word, and `correctPersianSounds` replaces the ones it is known to misread. English words come from a word list. The sounds are kept, so another voice can speak the same line without reading it again.
3. Piper voices: Ezafe model, vowel signs (`persian-g2p.ts`), then espeak in the offscreen document.

## Smart Pause With Captions
The video waits when the next line is not ready, or when the dub would run more than 1.2 s into the next line. If the person presses play while it waits, it does not wait again for 15 s of video.

## Choice of the Models
- A change of the models, the languages or the source during a dub never stops the sound: the new model loads first, lines prepared before stay until their new version is ready.
- **Auto** loads the small models first and measures how many seconds of work one second of speech needs. Up to 0.7 it keeps them. Above that it shows only subtitles.
- With a graphics card and enough free memory it then measures how fast the card reads its memory and offers Gemma. The large download starts only after the user agrees.
- While a dub runs, Auto checks the free memory at the start and at every new video. If it is low, the small translator takes over.
- If the graphics card fails while translating, the small translator goes on with the same line.
- Models leave the memory 5 minutes after the last use.

## Translation Log (Developer Mode)
`src/shared/logs/translation-log.ts` holds the lines of one video with the translation of each model and its time. It is written only in developer mode, to `Downloads/AvaDub/`, because it contains the text of the video. `AVADUB_COMPARE_MODELS` runs up to 40 lines of the last log through other models.

## Session Log
`src/shared/logs/session-log.ts` records one entry per session: app version, hardware, chosen models, model load time, time per step (median and 95th percentile), seconds buffered ahead, and the number of spoken, skipped and late lines. The last 50 sessions stay in `chrome.storage.local` on the user's computer. They hold no video title, address, text or API key, and nothing is sent anywhere. The pane `Help & About` saves them as a JSON file.

## What the Video Page May Know
The overlay runs in the process of a website, so it gets as little as possible.
- `src/shared/page-settings.ts` picks the eight settings that the overlay shows. The API keys are not among them.
- The same file names the settings that the buttons on the video may change, and their values. The background worker leaves out the rest.
- The background worker answers the messages of the settings page and the engine only if they come from the origin of the extension.
- `chrome.storage.local` holds the keys. The background worker closes it to content scripts at every start.

## Local Storage Layout (Inside Browser Sandbox)
- **English → Persian translator (Mozilla):** part of the extension, `dist/models/en-fa/`. Git ignores the files; `npm run dev` and `npm run build` download them once and check their SHA-256
- **Other Mozilla language pairs:** Browser Cache API (`avadub-firefox-models`)
- **Whisper & NLLB-200 weights (ONNX):** Browser Cache API (`transformers-cache`)
- **WebLLM sharded WebGPU weights (Gemma):** Browser Cache API (`webllm/model`, `webllm/config`, `webllm/wasm`)
- **tiny-ava voices, their reading model and word list, Piper voices (ONNX + JSON):** Browser OPFS (`avadub-piper/`)
- **Speaker model CAM++ (ONNX):** Browser OPFS (`avadub-speaker/`)
- **Silero VAD v5 & Persian Ezafe ALBERT ONNX:** Browser OPFS (`avadub-vad/`, `avadub-g2p/`)
- **API Keys (BYOK):** `chrome.storage.local` (never transmitted except directly to the selected provider API)
- **Bundled WASM Binaries (zero CDN):** `dist/wasm/transformers/`, `dist/wasm/ort/`, `dist/wasm/piper_phonemize.*`, `dist/wasm/translator.wasm`
