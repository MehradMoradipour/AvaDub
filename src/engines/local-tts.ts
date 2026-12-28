import * as ort from 'onnxruntime-web/wasm';
import { preparePersianForTts } from '../shared/persian';
import type {
  ProgressCallback,
  TTSAudioOutput,
  TTSEngine,
} from '../shared/providers';
import {
  isPersianLanguage,
  type TargetLanguageCode,
} from '../shared/types';
import { PIPER_OPFS_DIR } from './model-cache';

const HF_RHASSPY_PIPER_BASE =
  'https://huggingface.co/rhasspy/piper-voices/resolve/main';
const HF_MANA_PIPER_BASE =
  'https://huggingface.co/MahtaFetrat/Mana-Persian-Piper/resolve/main';

export const PIPER_VOICE_URLS: Record<string, string> = {
  'fa_IR-mana-medium': `${HF_MANA_PIPER_BASE}/fa_IR-mana-medium.onnx`,
  'fa_IR-magnoliasis-medium': `${HF_RHASSPY_PIPER_BASE}/fa/fa_IR/magnoliasis/medium/fa_IR-magnoliasis-medium.onnx`,
  'fa_IR-mantatts-par': 'https://huggingface.co/kiarashQ/fa-ir-tts-piper-ar-mantatts-v1/resolve/main/fa_IR-mantatts-par.onnx',
  'fa-haaniye_low': 'https://huggingface.co/csukuangfj/vits-piper-fa-haaniye_low/resolve/main/fa-haaniye_low.onnx',
  'fa_en-rezahedayatfar-ibrahimwalk-medium':
    'https://huggingface.co/mah92/Reza-And-Ibrahim-FA_EN-Piper-TTS-Model/resolve/main/fa_en-rezahedayatfar-ibrahimwalk-medium.onnx',
  'fa_IR-ganji-medium': `${HF_RHASSPY_PIPER_BASE}/fa/fa_IR/ganji/medium/fa_IR-ganji-medium.onnx`,
  'fa_IR-ganji_adabi-medium': `${HF_RHASSPY_PIPER_BASE}/fa/fa_IR/ganji_adabi/medium/fa_IR-ganji_adabi-medium.onnx`,
  'fa_IR-reza_ibrahim-medium': `${HF_RHASSPY_PIPER_BASE}/fa/fa_IR/reza_ibrahim/medium/fa_IR-reza_ibrahim-medium.onnx`,
  'fa_IR-amir-medium': `${HF_RHASSPY_PIPER_BASE}/fa/fa_IR/amir/medium/fa_IR-amir-medium.onnx`,
  'fa_IR-gyro-medium': `${HF_RHASSPY_PIPER_BASE}/fa/fa_IR/gyro/medium/fa_IR-gyro-medium.onnx`,
  'en_US-hfc_female-medium': `${HF_RHASSPY_PIPER_BASE}/en/en_US/hfc_female/medium/en_US-hfc_female-medium.onnx`,
  'en_US-lessac-medium': `${HF_RHASSPY_PIPER_BASE}/en/en_US/lessac/medium/en_US-lessac-medium.onnx`,
};

export const DEFAULT_PIPER_VOICES: Record<TargetLanguageCode, string> = {
  fa: 'fa_IR-mana-medium',
  prs: 'fa_IR-mana-medium',
  en: 'en_US-hfc_female-medium',
};

export interface PiperVoiceConfig {
  audio: { sample_rate: number };
  espeak: { voice: string };
  inference: {
    noise_scale: number;
    length_scale: number;
    noise_w: number;
  };
  speaker_id_map?: Record<string, number>;
}

let customOrtBaseUrl: string | null = null;

export function setOrtWasmBaseUrl(baseUrl: string): void {
  customOrtBaseUrl = baseUrl;
}

/**
 * Encodes mono Float32 PCM samples into a 16-bit PCM WAV ArrayBuffer.
 */
export function pcmToWavBuffer(samples: Float32Array, sampleRate: number): ArrayBuffer {
  const numChannels = 1;
  const headerBytes = 44;
  const buffer = new ArrayBuffer(headerBytes + samples.length * 2);
  const view = new DataView(buffer);

  const writeAscii = (offset: number, str: string) => {
    for (let i = 0; i < str.length; i++) {
      view.setUint8(offset + i, str.charCodeAt(i));
    }
  };

  writeAscii(0, 'RIFF');
  view.setUint32(4, buffer.byteLength - 8, true);
  writeAscii(8, 'WAVE');
  writeAscii(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, numChannels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * numChannels * 2, true);
  view.setUint16(32, numChannels * 2, true);
  view.setUint16(34, 16, true);
  writeAscii(36, 'data');
  view.setUint32(40, samples.length * 2, true);

  let offset = headerBytes;
  for (let i = 0; i < samples.length; i++) {
    const clamped = Math.max(-1, Math.min(1, samples[i]));
    view.setInt16(offset, clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff, true);
    offset += 2;
  }

  return buffer;
}

async function readOpfsFile(filename: string): Promise<ArrayBuffer | null> {
  try {
    const root = await navigator.storage.getDirectory();
    const dir = await root.getDirectoryHandle(PIPER_OPFS_DIR, { create: true });
    const handle = await dir.getFileHandle(filename);
    const file = await handle.getFile();
    return await file.arrayBuffer();
  } catch {
    return null;
  }
}

async function writeOpfsFile(filename: string, data: ArrayBuffer): Promise<void> {
  try {
    const root = await navigator.storage.getDirectory();
    const dir = await root.getDirectoryHandle(PIPER_OPFS_DIR, { create: true });
    const handle = await dir.getFileHandle(filename, { create: true });
    const writable = await handle.createWritable();
    await writable.write(data);
    await writable.close();
  } catch {
    // OPFS may be unavailable in restricted contexts
  }
}

async function fetchWithProgress(
  url: string,
  onProgress?: (loaded: number, total: number) => void
): Promise<ArrayBuffer> {
  const res = await fetch(url);
  if (!res.ok) {
    throw new Error(`Failed to fetch ${url} (${res.status})`);
  }
  const total = Number(res.headers.get('Content-Length') ?? 0);
  const reader = res.body?.getReader();
  if (!reader) {
    return await res.arrayBuffer();
  }

  const chunks: Uint8Array[] = [];
  let loaded = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    loaded += value.byteLength;
    onProgress?.(loaded, total);
  }

  const merged = new Uint8Array(loaded);
  let pos = 0;
  for (const chunk of chunks) {
    merged.set(chunk, pos);
    pos += chunk.byteLength;
  }
  return merged.buffer;
}

export class LocalTTS implements TTSEngine {
  readonly id = 'local-piper-or-webspeech';
  readonly isLocal = true;

  private activeBackend: 'piper-onnx' | 'web-speech' = 'piper-onnx';
  private loadedVoiceId: string | null = null;
  private session: ort.InferenceSession | null = null;
  private voiceConfig: PiperVoiceConfig | null = null;

  getEspeakVoice(): string {
    return this.voiceConfig?.espeak?.voice || 'fa';
  }

  isUsingWebSpeech(): boolean {
    return this.activeBackend === 'web-speech';
  }

  async init(
    modelId: string,
    targetLang: TargetLanguageCode,
    onProgress?: ProgressCallback
  ): Promise<void> {
    if (modelId === 'browser-speech-synthesis') {
      this.activeBackend = 'web-speech';
      this.loadedVoiceId = 'browser-speech-synthesis';
      onProgress?.({
        stage: 'tts',
        modelId: 'browser-speech-synthesis',
        status: 'ready',
        progress: 100,
      });
      return;
    }

    this.activeBackend = 'piper-onnx';
    const resolvedVoice =
      modelId && PIPER_VOICE_URLS[modelId]
        ? modelId
        : DEFAULT_PIPER_VOICES[targetLang];

    if (this.session && this.voiceConfig && this.loadedVoiceId === resolvedVoice) {
      onProgress?.({
        stage: 'tts',
        modelId: resolvedVoice,
        status: 'ready',
        progress: 100,
      });
      return;
    }

    const modelUrl = PIPER_VOICE_URLS[resolvedVoice];
    const modelFile = `${resolvedVoice}.onnx`;
    const configFile = `${resolvedVoice}.onnx.json`;

    onProgress?.({
      stage: 'tts',
      modelId: resolvedVoice,
      status: 'downloading',
      progress: 0,
    });

    try {
      if (customOrtBaseUrl) {
        ort.env.wasm.wasmPaths = `${customOrtBaseUrl}ort/`;
      } else if (
        typeof chrome !== 'undefined' &&
        chrome.runtime &&
        typeof chrome.runtime.getURL === 'function'
      ) {
        ort.env.wasm.wasmPaths = chrome.runtime.getURL('wasm/ort/');
      }
      // Single-threaded WASM avoids pthread stalls in extensions without COOP/COEP
      ort.env.wasm.numThreads = 1;
      ort.env.logLevel = 'error';

      let configBytes = await readOpfsFile(configFile);
      if (!configBytes) {
        configBytes = await fetchWithProgress(`${modelUrl}.json`);
        await writeOpfsFile(configFile, configBytes);
      }
      const parsedConfig = JSON.parse(
        new TextDecoder().decode(configBytes)
      ) as PiperVoiceConfig;

      let modelBytes = await readOpfsFile(modelFile);
      if (!modelBytes) {
        modelBytes = await fetchWithProgress(
          modelUrl,
          (loaded, total) => {
            const pct = total > 0 ? Math.round(Math.min(99, (loaded * 100) / total)) : 0;
            onProgress?.({
              stage: 'tts',
              modelId: resolvedVoice,
              status: 'downloading',
              progress: pct,
              loadedBytes: loaded,
              totalBytes: total || undefined,
              file: modelFile,
            });
          }
        );
        await writeOpfsFile(modelFile, modelBytes);
      }

      if (this.session) {
        await this.session.release();
        this.session = null;
      }

      this.session = await ort.InferenceSession.create(modelBytes, {
        executionProviders: ['wasm'],
      });
      this.voiceConfig = parsedConfig;
      this.loadedVoiceId = resolvedVoice;

      onProgress?.({
        stage: 'tts',
        modelId: resolvedVoice,
        status: 'ready',
        progress: 100,
      });
    } catch (err) {
      this.activeBackend = 'web-speech';
      this.session = null;
      this.voiceConfig = null;
      const msg = err instanceof Error ? err.message : String(err);
      onProgress?.({
        stage: 'tts',
        modelId: resolvedVoice,
        status: 'error',
        progress: 0,
        error: msg,
      });
      throw new Error(`TTS (${resolvedVoice}): ${msg}`);
    }
  }

  /**
   * Runs Piper ONNX inference from pre-computed phoneme IDs using native
   * length_scale tempo control (zero pitch shift!). Runs cleanly inside ai-worker.ts.
   */
  async synthesizeFromPhonemes(
    phonemeIds: number[],
    rate = 1.0
  ): Promise<ArrayBuffer> {
    if (!this.session || !this.voiceConfig || phonemeIds.length === 0) {
      return new ArrayBuffer(0);
    }

    const clampedRate = Math.max(0.75, Math.min(1.5, rate));
    const scaledLength = this.voiceConfig.inference.length_scale / clampedRate;
    const bigIds = BigInt64Array.from(phonemeIds.map((id) => BigInt(id)));

    const feeds: Record<string, ort.Tensor> = {
      input: new ort.Tensor('int64', bigIds, [1, phonemeIds.length]),
      input_lengths: new ort.Tensor(
        'int64',
        BigInt64Array.from([BigInt(phonemeIds.length)]),
        [1]
      ),
      scales: new ort.Tensor('float32', [
        this.voiceConfig.inference.noise_scale,
        scaledLength,
        this.voiceConfig.inference.noise_w,
      ]),
    };

    if (
      this.voiceConfig.speaker_id_map &&
      Object.keys(this.voiceConfig.speaker_id_map).length > 0
    ) {
      feeds.sid = new ort.Tensor('int64', BigInt64Array.from([0n]), [1]);
    }

    const output = await this.session.run(feeds);
    const audioData = output.output.data as Float32Array;
    return pcmToWavBuffer(audioData, this.voiceConfig.audio.sample_rate);
  }

  async synthesize(
    text: string,
    targetLang: TargetLanguageCode,
    options?: { rate?: number; volume?: number }
  ): Promise<TTSAudioOutput> {
    const cleanText = isPersianLanguage(targetLang)
      ? preparePersianForTts(text, targetLang === 'prs' ? 'prs' : 'fa')
      : text.trim();
    if (!cleanText) return {};

    await this.speakWithWebSpeech(cleanText, targetLang, options);
    return { spokenDirectly: true };
  }

  private speakWithWebSpeech(
    text: string,
    targetLang: TargetLanguageCode,
    options?: { rate?: number; volume?: number }
  ): Promise<void> {
    if (typeof speechSynthesis === 'undefined') {
      return Promise.resolve();
    }

    return new Promise<void>((resolve) => {
      const utterance = new SpeechSynthesisUtterance(text);
      utterance.lang =
        targetLang === 'fa' ? 'fa-IR' : targetLang === 'prs' ? 'fa-AF' : 'en-US';
      utterance.rate = Math.max(0.75, Math.min(1.5, options?.rate ?? 1.0));
      utterance.volume = Math.max(0, Math.min(1, options?.volume ?? 1.0));

      const voices = speechSynthesis.getVoices();
      const voicePrefix = targetLang === 'prs' ? 'fa' : targetLang.toLowerCase();
      const match =
        voices.find((v) => v.lang.toLowerCase() === utterance.lang.toLowerCase()) ||
        voices.find((v) => v.lang.toLowerCase().startsWith(voicePrefix));
      if (match) {
        utterance.voice = match;
      }

      utterance.onend = () => resolve();
      utterance.onerror = () => resolve();
      speechSynthesis.speak(utterance);
    });
  }

  stop(): void {
    if (typeof speechSynthesis !== 'undefined') {
      speechSynthesis.cancel();
    }
  }

  async dispose(): Promise<void> {
    this.stop();
    if (this.session) {
      await this.session.release();
      this.session = null;
    }
    this.voiceConfig = null;
    this.loadedVoiceId = null;
  }
}
