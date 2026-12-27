# AvaDub Architecture

AvaDub is a **Chrome/Brave Manifest V3** extension designed to keep audio I/O smooth by isolating all heavy local AI compute inside a dedicated Web Worker.

```mermaid
flowchart LR
  Popup["popup.html / popup.ts\n(FA/EN UI, Live, Models, Logs)"] <--> SW["service-worker.ts\n(Tab Capture & State Sync)"]
  SW <--> Offscreen["offscreen.html / offscreen.ts\n(AudioContext, AudioWorklet, VAD,\nPlayback Queue, Piper Phonemizer)"]
  Offscreen <--> Worker["ai-worker.ts (Web Worker)\n(Whisper ASR, Gemma/Qwen/NLLB MT,\nPiper ONNX Synthesis)"]
  SW <--> Content["content.js (overlay.ts)\n(Shadow DOM RTL Subtitles,\nStatus Pill, Video Auto-Pause)"]
```

## Module Ownership Map

| Directory / File | Responsibility |
| :--- | :--- |
| `src/popup/` | 3-tab UI (`Live`, `Models`, `Logs`), FA/EN RTL switching, model downloads/deletion, GitHub bug reporting |
| `src/background/service-worker.ts` | MV3 lifecycle, `tabCapture` stream acquisition/recovery, storage persistence, message routing |
| `src/offscreen/offscreen.ts` | Persistent `AudioContext`, `AudioWorklet` capture, VAD speech chunking, audio ducking, dub playback queue, video auto-pause sync |
| `src/offscreen/ai-worker.ts` | Off-thread AI inference via `@huggingface/transformers` (WebGPU/WASM) and `onnxruntime-web/wasm` |
| `src/engines/` | Pluggable local engine modules: `local-asr.ts`, `local-translator.ts`, `local-tts.ts`, `model-cache.ts` |
| `src/audio/` | Pure audio processing: `vad-chunker.ts` (16 kHz resampler + pre-roll VAD), `playback-queue.ts` |
| `src/content/` | Isolated Shadow DOM RTL/LTR floating subtitle overlay, live status pill, `<video>` auto-pause control, optional YouTube CC helper |
| `src/shared/` | Shared types, scalable tiers/model catalogs (`tiers.ts`), Persian normalizer (`persian.ts`), FA/EN i18n (`i18n.ts`), provider interfaces (`providers.ts`), diagnostic ring logger (`logger.ts`) |
| `scripts/` | MV3 bundle & CSP verifier (`verify-dist.mjs`), `.zip` packager (`zip-dist.mjs`), PNG icon generator |

## Local Storage Layout (Inside Browser Sandbox)
- **ASR & Translation weights (ONNX):** Browser Cache API (`transformers-cache`)
- **Piper Persian/English Voices (ONNX + JSON):** Browser OPFS (`avadub-piper/`)
- **Runtime WASM Binaries (bundled in extension):** `dist/wasm/transformers/`, `dist/wasm/ort/`, `dist/wasm/piper_phonemize.*`
