import * as ort from 'onnxruntime-web/wasm';
import { normalizePersianText } from '../shared/persian';
import type {
  ProgressCallback,
  TTSAudioOutput,
  TTSEngine,
} from '../shared/providers';
import { getTierSpec } from '../shared/tiers';
import type { HardwareTierId, LanguageCode } from '../shared/types';

const HF_PIPER_BASE =
  'https://huggingface.co/diffusionstudio/piper-voices/resolve/main';

export const PIPER_VOICE_PATHS: Record<string, string> = {
  'fa_IR-amir-medium': 'fa/fa_IR/amir/medium/fa_IR-amir-medium.onnx',
  'fa_IR-gyro-medium': 'fa/fa_IR/gyro/medium/fa_IR-gyro-medium.onnx',
  'en_US-hfc_female-medium': 'en/en_US/hfc_female/medium/en_US-hfc_female-medium.onnx',
  'en_US-lessac-medium': 'en/en_US/lessac/medium/en_US-lessac-medium.onnx',
};

export const DEFAULT_PIPER_VOICES: Record<Exclude<LanguageCode, 'auto'>, string> = {
  fa: 'fa_IR-amir-medium',
  en: 'en_US-hfc_female-medium',
};

interface PiperVoiceConfig {
  audio: { sample_rate: number };
  espeak: { voice: string };
  inference: {
    noise_scale: number;
    length_scale: number;
    noise_w: number;
  };
  speaker_id_map?: Record<string, number>;
}

type CreatePiperPhonemizeFn = (moduleArg: {
  print: (line: string) => void;
  printErr: (line: string) => void;
  locateFile: (file: string) => string;
}) => Promise<{ callMain: (args: string[]) => void }>;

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
  view.setUint16(20, 1, true); // PCM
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
    const dir = await root.getDirectoryHandle('avadub-piper', { create: true });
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
    const dir = await root.getDirectoryHandle('avadub-piper', { create: true });
    const handle = await dir.getFileHandle(filename, { create: true });
    const writable = await handle.createWritable();
    await writable.write(data);
    await writable.close();
  } catch {
    // OPFS may be unavailable in restricted contexts; keep running in memory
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

  async init(
    tier: HardwareTierId,
    targetLang: Exclude<LanguageCode, 'auto'>,
    voiceId: string,
    onProgress?: ProgressCallback
  ): Promise<void> {
    const spec = getTierSpec(tier).tts;
    this.activeBackend = spec.backend;

    if (this.activeBackend === 'web-speech') {
      this.loadedVoiceId = `webspeech:${targetLang}`;
      onProgress?.({
        stage: 'tts',
        modelId: 'browser-speech-synthesis',
        status: 'ready',
        progress: 100,
      });
      return;
    }

    const resolvedVoice =
      voiceId && PIPER_VOICE_PATHS[voiceId]
        ? voiceId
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

    const relPath = PIPER_VOICE_PATHS[resolvedVoice];
    const modelFile = `${resolvedVoice}.onnx`;
    const configFile = `${resolvedVoice}.onnx.json`;

    onProgress?.({
      stage: 'tts',
      modelId: resolvedVoice,
      status: 'downloading',
      progress: 0,
    });

    try {
      // Point ONNX Runtime strictly to locally bundled extension WASM files (MV3 CSP safe)
      if (
        typeof chrome !== 'undefined' &&
        chrome.runtime &&
        typeof chrome.runtime.getURL === 'function'
      ) {
        ort.env.wasm.wasmPaths = chrome.runtime.getURL('wasm/ort/');
      }
      ort.env.wasm.numThreads = Math.min(4, navigator.hardwareConcurrency || 2);

      let configBytes = await readOpfsFile(configFile);
      if (!configBytes) {
        configBytes = await fetchWithProgress(`${HF_PIPER_BASE}/${relPath}.json`);
        await writeOpfsFile(configFile, configBytes);
      }
      const configText = new TextDecoder().decode(configBytes);
      const parsedConfig = JSON.parse(configText) as PiperVoiceConfig;

      let modelBytes = await readOpfsFile(modelFile);
      if (!modelBytes) {
        modelBytes = await fetchWithProgress(
          `${HF_PIPER_BASE}/${relPath}`,
          (loaded, total) => {
            const pct = total > 0 ? Math.round(Math.min(99, (loaded * 100) / total)) : 0;
            onProgress?.({
              stage: 'tts',
              modelId: resolvedVoice,
              status: 'downloading',
              progress: pct,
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
      // Seamless fallback to OS Web Speech if model download or ONNX fails
      this.activeBackend = 'web-speech';
      this.session = null;
      this.voiceConfig = null;
      onProgress?.({
        stage: 'tts',
        modelId: resolvedVoice,
        status: 'error',
        progress: 0,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }

  async synthesize(
    text: string,
    targetLang: Exclude<LanguageCode, 'auto'>,
    options?: { rate?: number; volume?: number }
  ): Promise<TTSAudioOutput> {
    const cleanText = targetLang === 'fa' ? normalizePersianText(text) : text.trim();
    if (!cleanText) return {};

    if (this.activeBackend === 'piper-onnx' && this.session && this.voiceConfig) {
      try {
        const phonemeIds = await this.phonemize(cleanText, this.voiceConfig.espeak.voice);
        if (phonemeIds.length > 0) {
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
              this.voiceConfig.inference.length_scale,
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
          const wavBuffer = pcmToWavBuffer(audioData, this.voiceConfig.audio.sample_rate);
          return { blob: new Blob([wavBuffer], { type: 'audio/wav' }) };
        }
      } catch {
        // Fall back cleanly to browser voice
      }
    }

    await this.speakWithWebSpeech(cleanText, targetLang, options);
    return { spokenDirectly: true };
  }

  private async phonemize(text: string, espeakVoice: string): Promise<number[]> {
    const factory = (
      globalThis as unknown as { createPiperPhonemize?: CreatePiperPhonemizeFn }
    ).createPiperPhonemize;
    if (typeof factory !== 'function') {
      throw new Error('Local piper_phonemize runtime is not loaded');
    }

    const baseUrl =
      typeof chrome !== 'undefined' &&
      chrome.runtime &&
      typeof chrome.runtime.getURL === 'function'
        ? chrome.runtime.getURL('wasm/')
        : 'wasm/';

    return new Promise<number[]>((resolve, reject) => {
      const collected: number[] = [];
      let settled = false;

      void factory({
        print: (line: string) => {
          try {
            const parsed = JSON.parse(line) as { phoneme_ids?: number[] };
            if (Array.isArray(parsed.phoneme_ids)) {
              collected.push(...parsed.phoneme_ids);
            }
          } catch {
            // Ignore non-JSON log lines
          }
        },
        printErr: (line: string) => {
          if (!settled && line.trim()) {
            settled = true;
            reject(new Error(line));
          }
        },
        locateFile: (file: string) => `${baseUrl}${file}`,
      })
        .then((mod) => {
          mod.callMain([
            '-l',
            espeakVoice,
            '--input',
            JSON.stringify([{ text }]),
            '--espeak_data',
            '/espeak-ng-data',
          ]);
          if (!settled) {
            settled = true;
            resolve(collected);
          }
        })
        .catch((err) => {
          if (!settled) {
            settled = true;
            reject(err);
          }
        });
    });
  }

  private speakWithWebSpeech(
    text: string,
    targetLang: Exclude<LanguageCode, 'auto'>,
    options?: { rate?: number; volume?: number }
  ): Promise<void> {
    if (typeof speechSynthesis === 'undefined') {
      return Promise.resolve();
    }

    return new Promise<void>((resolve) => {
      const utterance = new SpeechSynthesisUtterance(text);
      utterance.lang = targetLang === 'fa' ? 'fa-IR' : 'en-US';
      utterance.rate = Math.max(0.75, Math.min(1.6, options?.rate ?? 1.05));
      utterance.volume = Math.max(0, Math.min(1, options?.volume ?? 1.0));

      const voices = speechSynthesis.getVoices();
      const match = voices.find((v) =>
        v.lang.toLowerCase().startsWith(targetLang.toLowerCase())
      );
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

  static async clearStoredVoices(): Promise<void> {
    try {
      const root = await navigator.storage.getDirectory();
      await root.removeEntry('avadub-piper', { recursive: true });
    } catch {
      // Directory may not exist yet
    }
  }
}
