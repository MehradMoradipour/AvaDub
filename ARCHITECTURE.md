# AvaDub Architecture

AvaDub is a **Chrome/Brave Manifest V3** extension designed to keep audio I/O smooth by isolating all heavy local AI compute across **two dedicated Web Workers** (`asrWorker` and `mtWorker`) while supporting optional per-stage BYOK cloud APIs.

```mermaid
flowchart LR
  Quick["quick.html (pages/popup/)\n(Toolbar popup: languages, output,\nStart/Stop, volumes, status)"] <--> SW
  Popup["popup.html (pages/settings/)\n(Settings page: General, Sound, Models,\nAPI Keys, Word List, Activity, Help)"] <--> SW["service-worker.ts\n(Tab Capture, State Sync,\nSettings Persistence)"]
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
| `src/pages/popup/` | Toolbar popup on one screen (`quick.*`): languages, output mode, Start/Stop, dub and original volume, number of speakers, one plain status line (`src/shared/status-text.ts`) |
| `src/pages/settings/` | Settings page in its own tab (`settings.*`), with a sidebar of 7 panes: General, Sound & Voice, Models, API Keys, Word List, Activity, Help & About. One file for each part: which pane is open (`panes.ts`), the model or service for each step (`model-choice.ts`), the ready setups (`preset-list.ts`), missing and stored models (`downloads.ts`), the Auto test and its result (`auto-card.ts`), models added with a link (`own-models.ts`), the current work with usage and log (`activity.ts`), the translation log with the model comparison (`developer.ts`) |
| `src/pages/common/` | Shared by both pages: colors for light and dark mode and controls (`ui.*`), settings and state (`store.ts`), helpers (`page.ts`), the last lines and what the app does now (`live.ts`), the messages about the first download and new versions (`banners.ts`). In the HTML, `data-t` names the text of an element and `data-setting` the setting of a control |
| `src/background/service-worker.ts` | Wakes up for each event, restores the state first (the browser stops this script often) and refuses what a website may not ask |
| `src/background/messages.ts`, `state.ts`, `settings.ts` | What each message does; the state the pages show and the badge; the saved settings and the change of older ones |
| `src/background/dub-session.ts`, `engine-page.ts`, `video-tab.ts`, `save-logs.ts` | Start and stop with `tabCapture` and its recovery; the hidden page of the engine; messages, sound and captions of the video tab (`yt-bridge.js`); the lines for the export and the saved logs |
| `src/offscreen/offscreen.ts`, `engine.ts` | The dub engine in a hidden page. `offscreen.ts` only receives the messages of the extension itself. `engine.ts` creates the parts below and holds what all of them share: the settings, the tab and the number of the running dub |
| `src/offscreen/session.ts`, `capture/tab-sound.ts` | Start and end of a dub, captions or listening, changed settings. `AudioContext`, `AudioWorklet`, Silero VAD v5, low original sound during the dub |
| `src/offscreen/dub/` | With captions: `prepare-lines.ts` (45 s look-ahead, 5× batch Gemini MT, one clip per voice and line), `play-lines.ts` (every line on time, smart pause), `lookahead-scheduler.ts` (which line is next, what is ready). Without captions: `live-dub.ts`. For both: `translate.ts`, `speak.ts`, `phonemes.ts` (sounds for the Piper voices), `source-language.ts`, `watched-video.ts` (position and speed of the video) |
| `src/offscreen/models/` | `worker-channel.ts` (connection to a worker), `load-models.ts` (load, download, cancel), `model-memory.ts` (hardware, stored models, release after 5 minutes, crash of a model), `online-limits.ts` (Gemini cooldown and fallback to an already installed voice at the daily limit) |
| `src/offscreen/voices/` | `voice-director.ts` decides who speaks and which voice this person gets in the dub. `voice-choice.ts` gets these voices and the speaker model ready |
| `src/offscreen/tools/` | The Auto setup (`auto-test.ts`, `auto-setup.ts`, `graphics-speed.ts`), the comparison of translation models, the voice sample and the example |
| `src/offscreen/report.ts`, `logs.ts` | State, live numbers and log for the pages. Session log and translation log |
| `src/workers/` | The AI models run here, beside the engine. `ai-worker.ts`: Whisper, the Mozilla translator, WebLLM language models, NLLB-200, the tiny-ava voices, Neural Ezafe ALBERT ONNX and Piper VITS ONNX. `speaker-worker.ts`: voice prints from the CAM++ speaker model |
| `native/translator/` | Small Rust wrapper around `fxtranslate`. `build.sh` compiles it to `public/wasm/translator.wasm`, which is committed, so a normal build needs no Rust |
| `src/engines/local/` | One file for each kind of local model: `local-asr.ts`, `local-translator.ts`, `firefox-translator.ts`, `local-tts.ts`, `ava-voice.ts` (the small Persian voices), `mimic-voice.ts` (voices in the Mimic 3 format), `local-ezafe.ts`, `local-speaker.ts` |
| `src/engines/online/` | `gemini-engine.ts` and `cloud-providers.ts` (OpenAI, Azure, ElevenLabs) |
| `src/engines/files/` | Model files: `patient-fetch.ts` (asks a busy model host again), `model-cache.ts`, `opfs.ts` (kept model files), `model-link.ts` (checks the link of a model that the user adds) |
| `src/audio/` | Pure audio DSP: `silero-vad.ts`, `vad-chunker.ts` (16 kHz resampler + hysteresis + auto-fit rate), `voice-gender.ts` (autocorrelation F0 Male/Female detector), `speaker-features.ts` + `speaker-tracker.ts` (tell people apart by their voice prints), `audio-history.ts` (last 10 s of video sound), `playback-queue.ts` |
| `src/content/` & `public/yt-bridge.js` | The part on the video page: `content.ts` receives the messages, `subtitle-box.ts` and `subtitle-style.ts` show the subtitles and buttons (Shadow DOM, RTL/LTR, can be moved), `video.ts` reports position and speed of the `<video>` and pauses it, `youtube.ts` gets the captions through the `/api/timedtext` `json3` bridge and notices the next video |
| `src/shared/models/` | One list for each kind of model (`listening-models.ts`, `translation-models.ts`, `voice-models.ts`, `online-models.ts`), `find-model.ts` (looks a model up, also the added ones), setups (`presets.ts`), what a model needs (`model-needs.ts`), Mozilla's language pairs (`firefox-models.ts`) |
| `src/shared/persian/` | Text for the voices: Iranian vs Dari reading rules (`persian.ts`, `persian-g2p.ts`), the sounds of frequent words (`word-sounds.ts`), spoken Persian (`spoken-persian.ts`) |
| `src/shared/captions/`, `logs/` | Reading captions, SRT/VTT exporter. Diagnostic ring logger, session log, translation log |
| `src/shared/` | `settings.ts` (all settings and their defaults), `messages.ts` (every message between the parts), `types.ts` (state and results), `languages.ts` (16 languages), dialect-locked prompts (`prompts.ts`), FA/EN texts (`i18n.ts`), word list of the user (`glossary.ts`), small helpers |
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
- `src/background/video-tab.ts` injects the overlay on demand. Only the passive YouTube bridge starts with a matching page, because the player can load captions before a dub starts. The content script accepts one matching response per request, checks the origin, video, language and payload, and ignores replies after a stop. A page can see the nonce. It correlates replies and cannot authenticate the caption text.
- `src/background/video-messages.ts` checks the message type and payload from the top frame. After restoring the session, the service worker checks that the sender still owns the dub before allowing a settings change, stop, subtitle export or video event.
- `src/shared/page-settings.ts` picks the eight settings that the overlay shows. The API keys are not among them.
- The same file names the settings that the buttons on the video may change, and their values. The background worker leaves out the rest.
- The background worker answers the messages of the settings page and the engine only if they come from the origin of the extension.
- `chrome.storage.local` holds the keys. The background worker closes it to content scripts at every start.

## Release checks and diagnostics
The popup and settings share a 30-minute release cache. In Help & About, a user can grant the optional `notifications` permission. With that preference and permission, `src/background/update-notifications.ts` checks GitHub Releases afresh on profile startup. A successful notification or a dismissed update banner records the version locally. Clicking the notification opens Help. The extension never downloads a ZIP on startup. The GitHub issue button opens only the template. Copy Log is separate so users can review diagnostic text locally.

## Recovery during a dub
`worker-channel.ts` shares initialization across callers. A crash, unreadable response or timeout rejects pending work and terminates that worker. The next initialization creates a fresh worker. The limits are two minutes for inference and fifteen minutes for other tasks such as model downloads. Online requests have a 30-second limit including the response body. Caption preparation skips empty translations and backs off after a transient failure. A rejected key or model pauses preparation until the configuration changes. Queued and playing caption audio follow the video speed relative to the speed at which each clip was rendered.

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
